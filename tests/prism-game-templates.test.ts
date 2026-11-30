import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mediaDigest } from '../shared/repository-media.ts';
import { prismCatalogUrl } from '../shared/prism-publication.ts';
import { GameProjects } from '../game-projects.ts';
import { syncPrismGameTemplates } from '../shared/prism-game-templates.ts';
import { zip } from '../scripts/zip.mjs';

test('a Prism refresh pins internal source bytes and atomically replaces visible cards by publication', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-games-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bytes = zip([
    { name: 'game.json', data: Buffer.from('{"id":"demo","title":"Original"}') },
    { name: 'index.html', data: Buffer.from('<canvas></canvas>') },
  ]);
  const digest = mediaDigest(bytes);
  const savedOrigin = process.env.OPENGAME_PRISM_INTERNAL_ORIGIN;
  process.env.OPENGAME_PRISM_INTERNAL_ORIGIN = 'https://files.example.test';
  t.after(() => {
    if (savedOrigin === undefined) delete process.env.OPENGAME_PRISM_INTERNAL_ORIGIN;
    else process.env.OPENGAME_PRISM_INTERNAL_ORIGIN = savedOrigin;
  });
  const card = { id: 'demo', name: 'Published title', controls: 'Click', summary: 'Demo game',
    isVisible: true, source: 'https://files.example.test/files/' + digest };
  const page = { pageId: 'templates.game', games: [card] };
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', defaultLocale: 'fr', content: { fr: page } };
  let corrupt = true;
  let downloads = 0;
  let offline = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (offline) throw new Error('offline');
    if (url === prismCatalogUrl('dev', pub.resourceId)) return Response.json(pub);
    assert.equal(url, 'https://files.example.test/files/' + digest);
    downloads++;
    return new Response(new Uint8Array(corrupt ? Buffer.from('corrupt') : bytes));
  });
  const damaged = await syncPrismGameTemplates('dev', root);
  assert.match(damaged.issues[0].message, /integrity/);
  assert.deepEqual(await readdir(damaged.templates), []);
  page.games.push({ ...card, id: 'broken', source: '' });
  corrupt = false;
  const first = await syncPrismGameTemplates('dev', root);
  assert.equal(JSON.parse(await readFile(path.join(first.templates, 'demo/game.json'), 'utf8')).title, 'Published title');
  assert.deepEqual(first.issues.map(issue => issue.id), ['broken']);
  offline = true;
  const cached = await syncPrismGameTemplates('dev', root);
  assert.equal(cached.templates, first.templates);
  assert.match(cached.issues[0].message, /offline/);
  offline = false;
  card.isVisible = false;
  pub.publicationId = '00000000-0000-4000-8000-000000000002';
  const second = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(await readdir(second.templates), []);
  assert.equal(await readFile(path.join(first.templates, 'demo/index.html'), 'utf8'), '<canvas></canvas>');
  assert.equal(downloads, 2);
});

test('a cold catalog outage preserves games in the workspace', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'prism-workspace-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const previous = process.env.OPENGAME_PRISM_ENV;
  process.env.OPENGAME_PRISM_ENV = 'dev';
  t.after(() => {
    if (previous === undefined) delete process.env.OPENGAME_PRISM_ENV;
    else process.env.OPENGAME_PRISM_ENV = previous;
  });
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const service = new GameProjects(workspace);
  const { game } = await service.create({ prompt: 'A space race', genre: 'racing', setting: 'space', style: 'pixel', multiplayer: false });
  const catalog = await service.catalog();
  assert.deepEqual(catalog.games.map(item => item.id), [game.id]);
  assert.match(catalog.issues![0].message, /offline/);
});
