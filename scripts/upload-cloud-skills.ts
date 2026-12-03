// Package the repository game-making Skill for the cloud Pilot Agent and publish it to Prism (OPEND-6188).
// The Skill ships byte-for-byte unchanged, openmotion_* tool names included. openmotion-media is not packaged:
// it covers the local asset library and bring-your-own-key generation, while in the cloud Pilot generates game
// assets itself. The server pins the published version per environment through APP_PILOT_SKILLS_VERSION.
// Run from the repository root: node --experimental-strip-types scripts/upload-cloud-skills.ts [--out FILE]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

export const DEFAULT_RESOURCE_ID = '3d5e078c-771c-48b2-870a-addb1b5ada7f';
export const CLOUD_SKILLS = ['openmotion-game'] as const;
export const USAGE = 'Usage: node --experimental-strip-types scripts/upload-cloud-skills.ts [--out FILE] [--resource-id UUID] [--publish]';
export const PUBLISH_UNSETTLED = "Pilot's Skill package format and the Prism publish command are not settled yet";

export type SkillFile = { path: string; sha256: string; size: number };
export type CloudSkill = { name: string; description: string; files: SkillFile[] };
export type SkillManifest = { resourceId: string; skills: CloudSkill[] };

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

// Every regular file below `directory`, sorted by path. Dotfiles are skipped; symlinks are rejected
// because following or dropping them would change what the Agent receives.
async function listFiles(directory: string, prefix: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not packaged: ${relative}`);
    if (entry.isDirectory()) result.push(...await listFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
    else throw new Error(`Unsupported file type: ${relative}`);
  }
  return result.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// The package description handed to Prism. Pilot's expected package format is still open upstream,
// so this is the only function that decides its shape.
export async function buildSkillManifest(skillsRoot: string, resourceId: string, names: readonly string[] = CLOUD_SKILLS): Promise<SkillManifest> {
  const skills: CloudSkill[] = [];
  for (const directory of names) {
    const instructions = await readFile(path.join(skillsRoot, directory, 'SKILL.md'), 'utf8');
    const name = frontMatterValue(instructions, 'name');
    const description = frontMatterValue(instructions, 'description');
    assert.equal(name, directory, `Skill name must match its directory: ${directory}`);
    assert(description, `Skill has no description: ${directory}`);
    const files: SkillFile[] = [];
    for (const relative of await listFiles(path.join(skillsRoot, directory), directory)) {
      const bytes = await readFile(path.join(skillsRoot, relative));
      files.push({ path: relative, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.byteLength });
    }
    skills.push({ name, description, files });
  }
  return { resourceId, skills };
}

export function manifestDigest(manifest: SkillManifest): string {
  return 'sha256:' + createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}

export function summarize(manifest: SkillManifest, digest: string, out: string): string {
  const lines = [`Prism resource: ${manifest.resourceId}`, 'Skills:'];
  let files = 0;
  let bytes = 0;
  for (const skill of manifest.skills) {
    const size = skill.files.reduce((sum, file) => sum + file.size, 0);
    files += skill.files.length;
    bytes += size;
    lines.push(`  ${skill.name}: ${skill.files.length} files, ${size} bytes`);
  }
  lines.push(`Total: ${files} files, ${bytes} bytes`, `Content digest: ${digest}`, `Manifest: ${out}`);
  return lines.join('\n');
}

// Prism CLI 0.13 has the building blocks (`resources files upload`, `resources versions create`,
// `resources apply` save-content / publish-dev, `resources submit` for prod), but the agent-skills
// resource's content schema and Pilot's package format are not agreed, so publishing fails instead of guessing.
function publish(): never {
  throw new Error(`${PUBLISH_UNSETTLED}. Missing: the package format Pilot loads (file list or archive), `
    + 'the content schema of the agent-skills Prism resource, and the agreed upload/version/publish sequence. '
    + 'Run without --publish to build the manifest.');
}

export async function main(argv: string[]): Promise<string> {
  const { values } = parseArgs({ args: argv, strict: true, options: {
    out: { type: 'string' }, 'resource-id': { type: 'string' }, publish: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return USAGE;
  if (values.publish) publish();
  const resourceId = values['resource-id'] ?? DEFAULT_RESOURCE_ID;
  assert.match(resourceId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'Expected --resource-id to be a UUID');
  const manifest = await buildSkillManifest(path.resolve('skills'), resourceId);
  const digest = manifestDigest(manifest);
  const out = path.resolve(values.out ?? path.join(tmpdir(), `opengame-cloud-skills-${digest.slice(7, 19)}.json`));
  await writeFile(out, JSON.stringify(manifest, null, 2) + '\n');
  return summarize(manifest, digest, out) + '\nDry run: nothing was uploaded.';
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
