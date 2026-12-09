import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRemixSelection } from '../gateway/game-remix-selection.ts';
import type { GameRemixSpec } from '../shared/game-contract.ts';

const png = (seed: number) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([seed, seed, seed, seed])]);

const spec: GameRemixSpec = {
  skins: [{ id: 'original', name: 'Original', thumb: 'assets/thumb.png', hero: 'assets/hero.png' }],
  params: [],
  heroAsset: 'hero',
  heroAi: { enabled: true },
  themeAi: { enabled: true, parts: [
    { asset: 'scene', role: 'scene', file: 'assets/scene.png' },
    { asset: 'hero', role: 'hero', file: 'assets/hero.png' },
  ] },
};

function copyFiles(extra: Record<string, Buffer> = {}) {
  const files = new Map<string, Buffer>([
    ['index.html', Buffer.from('<!doctype html><html><head></head><body></body></html>')],
    ['assets/scene.png', png(1)],
    ['assets/hero.png', png(2)],
    ...Object.entries(extra),
  ]);
  return {
    files,
    io: {
      async read(path: string) {
        const bytes = files.get(path);
        if (!bytes) throw Object.assign(new Error('Game file not found'), { code: 'ENOENT' });
        return bytes;
      },
      async write(path: string, bytes: Buffer) { files.set(path, bytes); },
      async remove(path: string) { files.delete(path); },
    },
  };
}

test('a drawn theme can use pictures the Agent generated into the copy', async () => {
  const { files, io } = copyFiles({ 'assets/remix/ai-night/scene.png': png(3), 'assets/remix/ai-night/hero.webp': Buffer.from('RIFF0000WEBPVP8 ') });
  const state = await applyRemixSelection(spec, {
    themeId: 'ai-night', images: { scene: 'assets/remix/ai-night/scene.png', hero: 'assets/remix/ai-night/hero.webp' },
  }, io);
  assert.equal(state?.skinId, 'ai-night');
  const scene = state?.assets?.scene?.src;
  const hero = state?.assets?.hero?.src;
  assert.match(scene ?? '', /^remix-assets\/[a-f0-9]{64}\.png$/);
  assert.match(hero ?? '', /^remix-assets\/[a-f0-9]{64}\.webp$/);
  // The game plays the generated pictures in place of the template's own, and the Agent's files stay.
  assert.deepEqual(files.get('assets/scene.png'), png(3));
  assert.ok(files.has('assets/remix/ai-night/scene.png'));
});

test('a generated hero picture replaces the hero', async () => {
  const { files, io } = copyFiles({ 'assets/remix/hero-cat.png': png(4) });
  const state = await applyRemixSelection(spec, { hero: 'assets/remix/hero-cat.png' }, io);
  assert.match(state?.hero ?? '', /^remix-assets\/[a-f0-9]{64}\.png$/);
  assert.deepEqual(files.get('assets/hero.png'), png(4));
});

test('generated pictures must exist, be images and stay within the size limit', async () => {
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'assets/missing.png' } }, copyFiles().io),
    (error: Error & { status?: number }) => error.status === 400 && /Unknown remix image assets\/missing\.png/.test(error.message));
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'assets/page.png' } }, copyFiles({ 'assets/page.png': Buffer.from('<html>') }).io),
    (error: Error & { status?: number }) => error.status === 400 && /format/.test(error.message));
  const large = Buffer.concat([png(5), Buffer.alloc(4 * 1024 * 1024)]);
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'assets/big.png' } }, copyFiles({ 'assets/big.png': large }).io),
    (error: Error & { status?: number }) => error.status === 400 && /4 MiB/.test(error.message));
});

test('files outside assets/ are still refused', async () => {
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'index.png' } }, copyFiles({ 'index.png': png(6) }).io),
    (error: Error & { status?: number }) => error.status === 400 && /Unknown remix image/.test(error.message));
});
