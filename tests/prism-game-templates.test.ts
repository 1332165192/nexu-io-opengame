import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mediaDigest } from '../shared/repository-media.ts';
import { prismCatalogUrl } from '../shared/prism-publication.ts';
import { GameProjects, gameHttp, gameProjectsFor } from '../game-projects.ts';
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
    const channel = new URL('.', prismCatalogUrl('dev', pub.resourceId));
    const mainUrl = channel.pathname + 'versions/v1/main.json';
    if (url === new URL('manifest.json', channel).href) return Response.json({ ...pub, mainUrl });
    if (url === new URL(mainUrl, channel).href) return Response.json(pub);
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
  assert.strictEqual(await syncPrismGameTemplates('dev', root, third), third);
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
  const mine = await service.gallery(new URLSearchParams({ category: 'mine', limit: '1' }));
  assert.deepEqual(mine.games.map(item => item.id), [game.id]);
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
    publicationId, mainUrl: '/resources/b298833a-6acd-4353-8244-1b9353648f67/channels/default/versions/v1/main.json', defaultLocale: 'en', content: { en: page },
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
  const params = new URLSearchParams({ category: 'mine', limit: '1' });
  assert.deepEqual((await first.gallery(params)).games.map(game => game.id), ['private']);
  assert.equal((await second.gallery(params)).counts.mine, 0);
  assert.deepEqual(await readdir(path.join(cache, 'dev', publicationId, 'games')), []);
  for (const workspace of [first, second]) {
    await assert.rejects(readdir(path.join(workspace.root, '.prism')), { code: 'ENOENT' });
  }
});

test('gallery search and filters apply before pagination across all translations', async () => {
  const { gameGalleryPage } = await import('../shared/game-gallery.ts');
  const { communityGames } = await import('../shared/community-games.ts');
  const cards = ['a', 'b', 'c', 'd'].map((id, index) => ({
    ...communityGames[0], id, plays: index, tags: ['TOP赚钱'], title: 'Road trip',
    i18n: {
      en: { title: 'Road trip', description: 'Drive', controls: 'Tap' },
      fr: { title: 'Voyage', description: 'Conduire', controls: 'Appuyez' },
    },
  }));
  const params = new URLSearchParams({ locale: 'en', category: 'top-earning', sort: 'plays', query: 'Voyage', limit: '2' });
  const first = gameGalleryPage(cards, params);
  assert.equal(first.total, 4);
  assert.equal(first.nextOffset, 2);
  assert.deepEqual(first.games.map(game => game.id), ['d', 'c']);
  assert.deepEqual(Object.keys(first.games[0].i18n!), ['en']);
  params.set('offset', '2');
  const last = gameGalleryPage(cards, params);
  assert.deepEqual(last.games.map(game => game.id), ['b', 'a']);
  assert.equal(last.nextOffset, null);
  params.set('limit', '-1');
  assert.throws(() => gameGalleryPage(cards, params), RangeError);
});

test('game HTTP routes serve paged and compressed cards while preserving the unpaged catalog', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'gallery-http-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = gameProjectsFor(workspace);
  service.templates = path.join(workspace, 'templates');
  await mkdir(service.templates);
  for (let day = 1; day <= 25; day++) {
    const id = 'draft-' + String(day).padStart(2, '0');
    const dir = path.join(service.root, id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({
      id, title: id, status: 'draft', updatedAt: `2026-11-${id.slice(-2)}`,
    }));
  }
  const server = createServer((req, res) => {
    void gameHttp(req, res, new URL(req.url!, 'http://localhost'), workspace, async () => ({}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (url: string, encoding = 'identity') => fetch(base + url, { headers: { 'Accept-Encoding': encoding } });

  const first = await get('/api/games?category=mine&limit=24');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-encoding'), null);
  const firstPage = await first.json();
  assert.equal(firstPage.games.length, 24);
  assert.equal(firstPage.nextOffset, 24);
  const last = await get('/api/games?category=mine&limit=24&offset=24', 'gzip');
  assert.equal(last.status, 200);
  assert.equal(last.headers.get('content-encoding'), 'gzip');
  const lastPage = await last.json();
  assert.deepEqual(lastPage.games.map(game => game.id), ['draft-01']);
  assert.equal(lastPage.nextOffset, null);
  assert.equal(lastPage.total, 25);

  const invalid = await get('/api/games?limit=24&offset=-1');
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /pagination/i);
  const card = await get('/motion-api/games/draft-01/card');
  assert.equal(card.status, 200);
  assert.deepEqual(await card.json(), lastPage.games[0]);
  const legacy = await get('/api/games');
  assert.equal(legacy.status, 200);
  const catalog = await legacy.json();
  assert.equal(catalog.games.length, 25);
  assert.equal(Object.hasOwn(catalog, 'nextOffset'), false);
});
