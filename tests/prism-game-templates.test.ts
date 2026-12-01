import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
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
  // Both environments share the archive cache. Keep the other environment's pin.
  const prod = { ...pub, environment: 'prod', content: { fr: { ...page, games: [{ ...card, isVisible: true }] } } };
  await mkdir(path.join(root, 'prod'));
  await writeFile(path.join(root, 'prod/publication.json'), JSON.stringify(prod));
  const objects = path.join(root, 'objects');
  await writeFile(path.join(objects, digest + '.zip'), bytes);
  const obsolete = 'a'.repeat(64) + '.zip';
  await writeFile(path.join(objects, obsolete), 'obsolete');
  const old = new Date(Date.now() - 2 * 60 * 60_000);
  await utimes(path.dirname(first.templates), old, old);
  pub.publicationId = '00000000-0000-4000-8000-000000000003';
  page.games.length = 0;
  const third = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(third.issues, []);
  await assert.rejects(readFile(path.join(first.templates, 'demo/index.html')), { code: 'ENOENT' });
  assert.deepEqual(await readdir(second.templates), []);
  assert.deepEqual(await readdir(objects), [digest + '.zip']);
  assert.equal(downloads, 2);
});

test('cached Prism cards expose Brazilian Portuguese under the Studio locale', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-game-locale-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'templates');
  await mkdir(path.join(templates, 'demo'), { recursive: true });
  const copy = { title: 'Jogo', description: 'Uma aventura', controls: 'Toque para jogar' };
  await writeFile(path.join(templates, 'demo/game.json'), JSON.stringify({ id: 'demo', i18n: { 'pt-br': copy } }));
  const { games } = await new GameProjects(root, templates).catalog();
  assert.deepEqual(games[0].i18n?.['pt-BR'], copy);
  assert.deepEqual(games[0].i18n?.['pt-br'], copy);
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

test('cloud workspaces share a pod-local catalog and keep drafts private', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cloud-prism-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, 'catalog-cache');
  const env = { ...process.env, MOTION_DEPLOYMENT_MODE: 'cloud', OPENGAME_PRISM_ENV: 'dev', OPENGAME_PRISM_CACHE_DIR: cache };
  t.mock.property(process, 'env', env);
  const publicationId = '00000000-0000-4000-8000-000000000001';
  const page = { pageId: 'templates.game', games: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId, defaultLocale: 'en', content: { en: page },
  }));
  const first = new GameProjects(path.join(root, 'ws', 'first'));
  const second = new GameProjects(path.join(root, 'ws', 'second'));
  await mkdir(path.join(first.root, 'private'), { recursive: true });
  await writeFile(path.join(first.root, 'private/game.json'), JSON.stringify({ id: 'private', title: 'Private' }));
  const [a, b] = await Promise.all([first.catalog(), second.catalog()]);
  assert.deepEqual(a.issues ?? [], []);
  assert.deepEqual(b.issues ?? [], []);
  assert.deepEqual(a.games.map(game => game.id), ['private']);
  assert.deepEqual(b.games, []);
  assert.deepEqual(await readdir(path.join(cache, 'dev', publicationId, 'games')), []);
  for (const workspace of [first, second]) {
    await assert.rejects(readdir(path.join(workspace.root, '.prism')), { code: 'ENOENT' });
  }
});
