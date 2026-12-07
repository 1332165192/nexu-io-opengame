// Package the repository game-making Skill for the cloud Pilot Agent and publish it to Prism (OPEND-6188).
// Include the Pilot entry and the shared game references. Pilot generates assets directly into its mounted
// project. The server pins the published version per environment through APP_PILOT_SKILLS_VERSION.
// Without --publish the script only writes the resource content. With --publish --version it creates that Prism
// Version, stores the content and publishes it to dev/default; production publication stays a reviewed Prism step.
// Run from the repository root: node --experimental-strip-types scripts/upload-cloud-skills.ts [--out FILE]
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';

export const DEFAULT_RESOURCE_ID = '01306d95-1eac-45cd-a2f4-35759cd20c0d';
export const CLOUD_SKILLS = ['openmotion-game'] as const;
export const USAGE = 'Usage: node --experimental-strip-types scripts/upload-cloud-skills.ts [--out FILE] [--resource-id UUID] [--publish --version SEMVER]';
/** The resource's single content locale (the OpenGame Prism workspace's default). */
export const SKILL_PACKAGE_LOCALE = 'en-US';

export type SkillFile = { path: string; content: string; sha256: string; size: number };
export type CloudSkill = { name: string; description: string; files: SkillFile[] };
/** The content of the game-skills Prism resource: every Skill file's text, so editors can review and edit it in Prism. */
export type SkillPackage = { skills: CloudSkill[] };

/**
 * The Prism Schema of the game-skills resource. Pilot reads `skills[].files[]` and writes each file at its `path`.
 * `skills` has no minimum because Prism initializes a new Version from the Schema with an empty list.
 */
export const SKILL_PACKAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['skills'],
  properties: {
    skills: {
      type: 'array',
      title: 'Skills',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'description', 'files'],
        properties: {
          name: { type: 'string', title: 'Name', pattern: '^[a-z0-9][a-z0-9-]*$', description: 'Skill directory name; matches the name in SKILL.md.' },
          description: { type: 'string', title: 'Description', minLength: 1, description: 'The description from SKILL.md front matter.' },
          files: {
            type: 'array',
            title: 'Files',
            minItems: 1,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['path', 'content', 'sha256', 'size'],
              properties: {
                path: { type: 'string', title: 'Path', pattern: '^[a-z0-9][a-z0-9-]*/[^\\\\]+$', description: 'Path relative to the Skills root, starting with the Skill name.' },
                content: { type: 'string', title: 'Content', description: 'Exact UTF-8 text of the file.' },
                sha256: { type: 'string', title: 'SHA-256', pattern: '^[0-9a-f]{64}$', description: 'SHA-256 of the UTF-8 bytes of content.' },
                size: { type: 'integer', title: 'Size', minimum: 0, description: 'UTF-8 byte length of content.' },
              },
            },
          },
        },
      },
    },
  },
} as const;

// Read one key from SKILL.md front matter: plain, quoted or block scalar (`>-`, `|`) values.
export function frontMatterValue(content: string, key: string): string {
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
  assert(header !== undefined, 'SKILL.md has no front matter');
  const lines = header.split(/\r?\n/);
  const index = lines.findIndex(line => line.startsWith(key + ':'));
  if (index < 0) return '';
  const value = lines[index].slice(key.length + 1).trim();
  if (/^[>|][-+]?$/.test(value)) {
    const block = [];
    for (const line of lines.slice(index + 1)) {
      if (line.trim() && !/^\s/.test(line)) break;
      block.push(line.trim());
    }
    return block.join(value.startsWith('|') ? '\n' : ' ').trim();
  }
  return value.replace(/^(['"])(.*)\1$/, '$2');
}

// Pilot uses the shared handbook and model sourcing adapter. Device-side Blender and ML
// tools, their instructions and binary examples belong to the standalone distribution.
function isPilotGamePath(relative: string): boolean {
  if (!relative.startsWith('openmotion-game/')) return true;
  const file = relative.slice('openmotion-game/'.length);
  if (file.startsWith('references/')) {
    return file.endsWith('.md') && !['references/game-local-generation.md', 'references/game-local-parts.md'].includes(file);
  }
  return ['SKILL.md', 'PROVENANCE.md', 'LICENSE-HIGGSFIELD', 'references', 'scripts', 'scripts/game_model_tools.py'].includes(file);
}

// Return the selected regular files in stable order, rejecting symlinks in the package.
async function listFiles(directory: string, prefix: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const relative = path.posix.join(prefix, entry.name);
    if (!isPilotGamePath(relative)) continue;
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not packaged: ${relative}`);
    if (entry.isDirectory()) result.push(...await listFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
    else throw new Error(`Unsupported file type: ${relative}`);
  }
  return result.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// The resource content handed to Prism; this is the only function that decides its shape.
export async function buildSkillPackage(skillsRoot: string, names: readonly string[] = CLOUD_SKILLS, entryFiles: Readonly<Record<string, string>> = {}): Promise<SkillPackage> {
  const skills: CloudSkill[] = [];
  for (const directory of names) {
    const entryPath = path.posix.join(directory, 'SKILL.md');
    const entryFile = entryFiles[directory] ?? path.join(skillsRoot, entryPath);
    const instructions = await readFile(entryFile, 'utf8');
    const name = frontMatterValue(instructions, 'name');
    const description = frontMatterValue(instructions, 'description');
    assert.equal(name, directory, `Skill name must match its directory: ${directory}`);
    assert(description, `Skill has no description: ${directory}`);
    const files: SkillFile[] = [];
    for (const relative of await listFiles(path.join(skillsRoot, directory), directory)) {
      const bytes = await readFile(relative === entryPath ? entryFile : path.join(skillsRoot, relative));
      let content: string;
      try {
        content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        throw new Error(`Only UTF-8 text files are packaged: ${relative}`);
      }
      files.push({ path: relative, content, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.byteLength });
    }
    skills.push({ name, description, files });
  }
  return { skills };
}

export function packageDigest(skillPackage: SkillPackage): string {
  return 'sha256:' + createHash('sha256').update(JSON.stringify(skillPackage)).digest('hex');
}

export function summarize(skillPackage: SkillPackage, resourceId: string, digest: string, out: string): string {
  const lines = [`Prism resource: ${resourceId}`, 'Skills:'];
  let files = 0;
  let bytes = 0;
  for (const skill of skillPackage.skills) {
    const size = skill.files.reduce((sum, file) => sum + file.size, 0);
    files += skill.files.length;
    bytes += size;
    lines.push(`  ${skill.name}: ${skill.files.length} files, ${size} bytes`);
  }
  lines.push(`Total: ${files} files, ${bytes} bytes`, `Content digest: ${digest}`, `Content: ${out}`);
  return lines.join('\n');
}

/** Runs one Prism CLI command and returns its parsed JSON output. */
export type PrismRunner = (args: readonly string[]) => Promise<unknown>;

export const runPrism: PrismRunner = args => new Promise((resolve, reject) => {
  execFile('prism', [...args], { maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) {
      let message = stderr.trim() || error.message;
      try { message = (JSON.parse(stderr) as { error?: { message?: string } }).error?.message ?? message; } catch { /* keep raw text */ }
      reject(new Error(`prism ${args.slice(0, 2).join(' ')} failed: ${message}`));
      return;
    }
    try { resolve(JSON.parse(stdout)); } catch { reject(new Error(`prism ${args.slice(0, 2).join(' ')} returned non-JSON output`)); }
  });
});

export type PublishResult = { resourceId: string; version: string; versionId: string; schemaId: string; publicationId: string; generation: number | null };

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Store `skillPackage` as a new Prism Version of the resource and publish it to dev/default. Fails without writing
 * when the resource has no published Schema equal to SKILL_PACKAGE_SCHEMA. Receipts stay in a private temp directory.
 */
export async function publishSkillPackage(
  skillPackage: SkillPackage,
  options: { resourceId: string; version: string; run?: PrismRunner; pollMs?: number; pollAttempts?: number },
): Promise<PublishResult> {
  const { resourceId, version } = options;
  const run = options.run ?? runPrism;
  assert.match(version, /^\d+\.\d+\.\d+$/, 'Expected --version to be MAJOR.MINOR.PATCH');
  const work = await mkdtemp(path.join(tmpdir(), 'opengame-skills-publish-'));
  let step = 0;
  const query = async (body: Record<string, unknown>) => {
    const file = path.join(work, `query-${++step}.json`);
    await writeFile(file, JSON.stringify(body), { mode: 0o600 });
    return record(await run(['resources', 'query', '--file', file]));
  };
  const write = async (args: string[]) => {
    const receipt = path.join(work, `receipt-${++step}.json`);
    return record(record(await run([...args, '--receipt', receipt])).result);
  };
  const apply = async (body: Record<string, unknown>) => {
    const file = path.join(work, `command-${++step}.json`);
    await writeFile(file, JSON.stringify(body), { mode: 0o600 });
    return write(['resources', 'apply', '--file', file]);
  };
  // Prism answers version queries with a list of version rows.
  const versions = async (body: Record<string, unknown>) => ((await query(body)).items ?? []) as unknown[];
  const versionRevision = async (versionId: string) => {
    const found = record((await versions({ kind: 'version', resourceId, id: versionId })).map(record).find(row => row.id === versionId));
    assert(typeof found.edit_revision === 'number', `Prism did not report the revision of version ${versionId}`);
    return found.edit_revision;
  };
  try {
    let schemaId: string | undefined;
    for (const item of ((await query({ kind: 'schemas', resourceId, limit: 100 })).items ?? []) as unknown[]) {
      const candidate = record(item);
      if (candidate.state !== 'published' || typeof candidate.id !== 'string') continue;
      const schema = record((await query({ kind: 'schema', resourceId, id: candidate.id })).schema);
      if (isDeepStrictEqual(schema.schema_json, SKILL_PACKAGE_SCHEMA)) schemaId = candidate.id;
    }
    if (!schemaId) throw new Error(`Resource ${resourceId} has no published Schema equal to SKILL_PACKAGE_SCHEMA; submit it and have it approved in Prism first.`);

    // A run that stopped after creating the Version resumes it; a released Version is never rewritten.
    const existing = (await versions({ kind: 'versions', resourceId, search: version, limit: 100 })).map(record)
      .find(row => row.semantic_version === version);
    if (existing && existing.state !== 'editing') throw new Error(`Version ${version} is already ${String(existing.state)}; publish a new version number.`);
    const versionId = typeof existing?.id === 'string' ? existing.id : 'ver_' + randomUUID().replaceAll('-', '');
    if (!existing) {
      await write(['resources', 'versions', 'create', resourceId, '--version', version, '--version-id', versionId,
        '--note', `Game Skills ${packageDigest(skillPackage).slice(0, 19)}`]);
    }
    await apply({
      operation: 'replace-contents', resourceId, type: 'version', versionId, schemaId,
      expectedRevision: await versionRevision(versionId),
      contents: { [SKILL_PACKAGE_LOCALE]: JSON.stringify(skillPackage) },
    });
    const published = await apply({
      operation: 'publish-dev', resourceId, channel: 'default', versionId, expectedRevision: await versionRevision(versionId),
    });
    const publicationId = published.id;
    assert(typeof publicationId === 'string', 'Prism did not return the dev publication');

    for (let attempt = 0; attempt < (options.pollAttempts ?? 30); attempt += 1) {
      const publication = record((await query({ kind: 'publication', resourceId, id: publicationId })).publication);
      if (publication.delivery_status === 'succeeded') {
        return { resourceId, version, versionId, schemaId, publicationId, generation: typeof publication.generation === 'number' ? publication.generation : null };
      }
      if (publication.delivery_status === 'failed') throw new Error(`Dev publication ${publicationId} failed to deliver; inspect it in Prism before retrying.`);
      await sleep(options.pollMs ?? 2000);
    }
    throw new Error(`Dev publication ${publicationId} has not finished delivering; inspect it in Prism.`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function main(argv: string[]): Promise<string> {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    out: { type: 'string' }, 'resource-id': { type: 'string' }, publish: { type: 'boolean' }, version: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return USAGE;
  assert(!values.publish || values.version, 'Expected --version with --publish');
  const resourceId = values['resource-id'] ?? DEFAULT_RESOURCE_ID;
  assert.match(resourceId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'Expected --resource-id to be a UUID');
  const skillPackage = await buildSkillPackage(path.resolve('skills'), CLOUD_SKILLS, {
    'openmotion-game': path.resolve('gateway/cloud/pilot/game-skill.md'),
  });
  const digest = packageDigest(skillPackage);
  const out = path.resolve(values.out ?? path.join(tmpdir(), `opengame-cloud-skills-${digest.slice(7, 19)}.json`));
  await writeFile(out, JSON.stringify(skillPackage, null, 2) + '\n');
  const summary = summarize(skillPackage, resourceId, digest, out);
  if (!values.publish) return summary + '\nDry run: nothing was uploaded.';
  const result = await publishSkillPackage(skillPackage, { resourceId, version: values.version! });
  return [summary, `Published version ${result.version} (${result.versionId}) to dev/default: publication ${result.publicationId}, generation ${result.generation ?? 'unknown'}.`,
    `Set APP_PILOT_SKILLS_VERSION=${result.version} for environments that read dev content.`].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    console.log(await main(process.argv.slice(2)));
  } catch (error) {
    console.error((error as Error).message);
    console.error(USAGE);
    process.exitCode = 1;
  }
}
