import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildSkillManifest, CLOUD_SKILLS, frontMatterValue, manifestDigest, PUBLISH_UNSETTLED } from '../scripts/upload-cloud-skills.ts';

const script = path.join(import.meta.dirname, '../scripts/upload-cloud-skills.ts');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

test('cloud Skill manifest lists unchanged files in stable order with front matter metadata', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cloud-skills-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const game = '---\nname: sample-game\ndescription: "Build games with openmotion_game_build."\n---\n# Game\n';
  const media = '---\nname: sample-media\ndescription: >-\n  Run media\n  capabilities.\nlicense: MIT\n---\n';
  await mkdir(path.join(root, 'sample-game/references'), { recursive: true });
  await mkdir(path.join(root, 'sample-media'), { recursive: true });
  await writeFile(path.join(root, 'sample-game/SKILL.md'), game);
  await writeFile(path.join(root, 'sample-game/references/b.md'), 'b');
  await writeFile(path.join(root, 'sample-game/references/a.md'), 'a');
  await writeFile(path.join(root, 'sample-game/.DS_Store'), 'junk');
  await writeFile(path.join(root, 'sample-media/SKILL.md'), media);

  const manifest = await buildSkillManifest(root, 'resource', ['sample-game', 'sample-media']);
  assert.deepEqual(manifest, {
    resourceId: 'resource',
    skills: [
      { name: 'sample-game', description: 'Build games with openmotion_game_build.', files: [
        { path: 'sample-game/SKILL.md', sha256: sha256(game), size: Buffer.byteLength(game) },
        { path: 'sample-game/references/a.md', sha256: sha256('a'), size: 1 },
        { path: 'sample-game/references/b.md', sha256: sha256('b'), size: 1 },
      ] },
      { name: 'sample-media', description: 'Run media capabilities.', files: [
        { path: 'sample-media/SKILL.md', sha256: sha256(media), size: Buffer.byteLength(media) },
      ] },
    ],
  });
  assert.equal(manifestDigest(manifest), manifestDigest(await buildSkillManifest(root, 'resource', ['sample-game', 'sample-media'])));

  await symlink(path.join(root, 'sample-game/SKILL.md'), path.join(root, 'sample-media/linked.md'));
  await assert.rejects(buildSkillManifest(root, 'resource', ['sample-media']), /Symlinks are not packaged: sample-media\/linked\.md/);
});

test('front matter name must match the Skill directory', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cloud-skills-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'renamed'));
  await writeFile(path.join(root, 'renamed/SKILL.md'), '---\nname: other\ndescription: x\n---\n');
  await assert.rejects(buildSkillManifest(root, 'resource', ['renamed']), /Skill name must match its directory/);
  assert.equal(frontMatterValue('---\nname: \'quoted\'\n---\n', 'name'), 'quoted');
});

test('dry run writes the repository Skill manifest and --publish fails without guessing', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cloud-skills-out-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'manifest.json');
  const dry = spawnSync(process.execPath, ['--experimental-strip-types', script, '--out', out], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: nothing was uploaded\./);
  const manifest = JSON.parse(await readFile(out, 'utf8'));
  assert.equal(manifest.resourceId, '3d5e078c-771c-48b2-870a-addb1b5ada7f');
  assert.deepEqual(manifest.skills.map((skill: { name: string }) => skill.name), [...CLOUD_SKILLS]);
  for (const skill of manifest.skills) {
    for (const file of skill.files) assert.equal(file.sha256, createHash('sha256').update(await readFile(path.join('skills', file.path))).digest('hex'));
  }

  const published = spawnSync(process.execPath, ['--experimental-strip-types', script, '--publish', '--out', out], { encoding: 'utf8' });
  assert.equal(published.status, 1);
  assert(published.stderr.includes(PUBLISH_UNSETTLED));
});
