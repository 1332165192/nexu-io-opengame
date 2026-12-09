// Deterministic CI validator and Prism-package preflight for skills-v2/.
// Run from repo root: node --experimental-strip-types scripts/check-skills-v2.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isMain } from '../shared/entry.ts';

export const EXPECTED_SKILLS_V2 = [
  'brand',
  'game',
  'media',
  'poster',
  'ppt',
  'prototype',
  'publish',
  'video',
] as const;

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const PRISM_PATH_RE = /^[a-z0-9][a-z0-9-]*\/[^\\]+$/;
const MAX_L3_DESCRIPTION_CHARS = 450;

const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'legacy openmotion_* tool', regex: /\bopenmotion_[a-z0-9_]+\b/gi },
  { label: 'hardcoded opendesign_* tool', regex: /\bopendesign_[a-z0-9_]+\b/gi },
  { label: 'legacy openmotion:// URI', regex: /openmotion:\/\//gi },
  { label: 'legacy opendesign:// URI', regex: /opendesign:\/\//gi },
  { label: 'Pilot internal tool name', regex: /\b(?:generate_media|read_skill|list_skills)\b/g },
  { label: 'host browser tool name', regex: /\b(?:ego-browser|agent-browser)\b/gi },
  { label: 'host API route leak', regex: /\/motion-api\//gi },
  { label: 'local loopback URL', regex: /\b(?:127\.0\.0\.1|localhost:\d+)\b/gi },
  { label: 'local env/secret leak', regex: /\b(?:(?:APP|MOTION|OPENMOTION|OPENDESIGN)_[A-Z0-9_]+|secrets\.json|forge\.py)\b/g },
  { label: 'legacy skill name', regex: /\bopenmotion-(?:game|design|video|media)\b/gi },
  { label: 'legacy od CLI command', regex: /\bod\s+(?:brand|design|game)\b/g },
  { label: 'local device script leak', regex: /\b(?:game_model_tools\.py|local_3d_generate\.py|forge_workers)\b/g },
  { label: 'raw replaced tool call artifact', regex: /\b(?:project file writing|project inspection|project file reading)\(action=/g },
];

function frontMatterValue(content: string, key: string): string {
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
  assert(header !== undefined, 'SKILL.md is missing YAML front matter');
  const lines = header.split(/\r?\n/);
  const index = lines.findIndex(line => line.startsWith(key + ':'));
  if (index < 0) return '';
  const value = lines[index].slice(key.length + 1).trim();
  if (/^[>|][-+]?$/.test(value)) {
    const block: string[] = [];
    for (const line of lines.slice(index + 1)) {
      if (line.trim() && !/^\s/.test(line)) break;
      block.push(line.trim());
    }
    return block.join(value.startsWith('|') ? '\n' : ' ').trim();
  }
  return value.replace(/^(['"])(.*)\1$/, '$2');
}

async function walkMarkdown(dir: string, relBase = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await walkMarkdown(full, rel));
    } else if (entry.isFile()) {
      assert(entry.name.endsWith('.md'), `Non-markdown file in skills-v2: ${rel}`);
      out.push(rel);
    }
  }
  return out;
}

const LINK_RE = /\[[^\]]+\]\(([^)#]+)(?:#[^)]+)?\)/g;

export async function checkSkillsV2(options: { quiet?: boolean; rootDir?: string } = {}) {
  const root = options.rootDir ?? path.resolve(import.meta.dirname, '..');
  const skillsRoot = path.join(root, 'skills-v2');
  const dirs = (await readdir(skillsRoot, { withFileTypes: true }))
    .filter(e => e.isDirectory() && !e.name.startsWith('.'))
    .map(e => e.name)
    .sort();

  assert.deepEqual(
    dirs,
    [...EXPECTED_SKILLS_V2].sort(),
    `Expected exact 8 core skills (${EXPECTED_SKILLS_V2.join(', ')}), got: ${dirs.join(', ')}`,
  );

  const errors: string[] = [];
  const prismSkills: Array<{
    name: string;
    description: string;
    files: Array<{ path: string; content: string; sha256: string; size: number }>;
  }> = [];

  let totalFiles = 0;
  let l3CatalogBytes = 0;

  for (const skillName of dirs) {
    assert(SKILL_NAME_RE.test(skillName), `Invalid skill directory name: ${skillName}`);
    const skillDir = path.join(skillsRoot, skillName);
    const relFiles = await walkMarkdown(skillDir);
    if (!relFiles.includes('SKILL.md')) {
      errors.push(`${skillName}: missing SKILL.md`);
      continue;
    }

    const skillMd = await readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
    const fmName = frontMatterValue(skillMd, 'name');
    const fmDesc = frontMatterValue(skillMd, 'description');
    if (fmName !== skillName) {
      errors.push(`${skillName}/SKILL.md: front matter name "${fmName}" !== "${skillName}"`);
    }
    if (!fmDesc) {
      errors.push(`${skillName}/SKILL.md: empty front matter description`);
    } else if (fmDesc.length > MAX_L3_DESCRIPTION_CHARS) {
      errors.push(`${skillName}/SKILL.md: description ${fmDesc.length} chars > ${MAX_L3_DESCRIPTION_CHARS}`);
    }
    l3CatalogBytes += Buffer.byteLength(`- ${skillName}: ${fmDesc}\n`, 'utf8');

    const skillFileSet = new Set(relFiles);
    const referencedFromEntry = new Set<string>();
    const filesPayload: Array<{ path: string; content: string; sha256: string; size: number }> = [];

    for (const rel of relFiles) {
      totalFiles++;
      const fullPath = path.join(skillDir, rel);
      const content = await readFile(fullPath, 'utf8');
      const prismPath = `${skillName}/${rel}`;
      if (!PRISM_PATH_RE.test(prismPath)) {
        errors.push(`${prismPath}: fails Prism path regex`);
      }

      // Check forbidden patterns
      for (const { label, regex } of FORBIDDEN_PATTERNS) {
        regex.lastIndex = 0;
        const matches = content.match(regex);
        if (matches && matches.length > 0) {
          const uniq = [...new Set(matches)].slice(0, 5).join(', ');
          errors.push(`${prismPath}: contains forbidden ${label}: ${uniq}`);
        }
      }

      // Check relative markdown links
      LINK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = LINK_RE.exec(content)) !== null) {
        const href = m[1].trim();
        if (/^(?:https?:|mailto:|#)/i.test(href)) continue;
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), href));
        if (rel === 'SKILL.md') referencedFromEntry.add(resolved);
        const absTarget = path.resolve(path.dirname(fullPath), href);
        const relToSkillsRoot = path.relative(skillsRoot, absTarget).split(path.sep).join('/');
        const relToSkill = path.relative(skillDir, absTarget).split(path.sep).join('/');
        if (!relToSkill.startsWith('..')) {
          if (!skillFileSet.has(relToSkill)) {
            errors.push(`${prismPath}: broken link -> ${href} (resolved ${relToSkill})`);
          }
        } else {
          // Cross-skill link inside skills-v2
          try {
            await readFile(path.join(skillsRoot, relToSkillsRoot), 'utf8');
          } catch {
            errors.push(`${prismPath}: broken cross-skill link -> ${href}`);
          }
        }
      }

      const buf = Buffer.from(content, 'utf8');
      filesPayload.push({
        path: prismPath,
        content,
        sha256: createHash('sha256').update(buf).digest('hex'),
        size: buf.length,
      });
    }

    // Enforce zero orphan reference files
    for (const rel of relFiles) {
      if (rel === 'SKILL.md' || rel === 'PROVENANCE.md') continue;
      if (!referencedFromEntry.has(rel)) {
        errors.push(`${skillName}/${rel}: orphan reference file not linked from ${skillName}/SKILL.md`);
      }
    }

    prismSkills.push({ name: skillName, description: fmDesc, files: filesPayload });
  }

  const prismJson = JSON.stringify({ skills: prismSkills });
  if (!options.quiet) {
    console.log(`Checked ${dirs.length} skills, ${totalFiles} markdown files.`);
    console.log(`L3 thin catalog total size: ${l3CatalogBytes} bytes (~${Math.ceil(l3CatalogBytes / 4)} tokens).`);
    console.log(`Full Prism SKILL_PACKAGE_SCHEMA JSON size: ${(Buffer.byteLength(prismJson, 'utf8') / 1024).toFixed(1)} KB.`);
    for (const s of prismSkills) {
      const kb = (s.files.reduce((acc, f) => acc + f.size, 0) / 1024).toFixed(1);
      console.log(`  - ${s.name.padEnd(10)} | ${String(s.files.length).padStart(2)} files | ${kb.padStart(6)} KB | L3 desc ${s.description.length} chars`);
    }
  }

  if (errors.length > 0) {
    const details = errors.map(err => `  ✗ ${err}`).join('\n');
    throw new Error(`skills-v2 validation failed with ${errors.length} error(s):\n${details}`);
  }
  if (!options.quiet) {
    console.log('\nPASS: All 8 skills-v2 entries and Tier-3 references passed zero-tool-name, link, orphan, and Prism schema checks.');
  }
  return { skills: prismSkills, totalFiles, l3CatalogBytes };
}

if (isMain(import.meta.url)) {
  checkSkillsV2().catch(err => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
