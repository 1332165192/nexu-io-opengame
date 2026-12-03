import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { getRequestListener } from '@hono/node-server';
import { createBrowserSession } from '../src/auth/session.ts';
import { InMemoryAuthStore } from '../src/auth/store.ts';
import { createApiApp, loadCloudBridge, type CreateApiAppDeps } from '../src/entrypoints/api.ts';
import { parseConfig } from '../src/infra/config.ts';
import { configuredRemixShelf } from '../gateway/cloud/shelf-remix.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { zip } from '../scripts/zip.mjs';
import { syncPrismGameTemplates } from '../shared/prism-game-templates.ts';
import { prismCatalogUrl } from '../shared/prism-publication.ts';
import { mediaDigest } from '../shared/repository-media.ts';

async function listen(t: TestContext, handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// The default HTTP fixture implements the Shelf operations used in this lifecycle.
// The same assertions can run against a standalone, in-memory Go Shelf on loopback.
async function shelfConfig(t: TestContext) {
  const live = process.env.OPENGAME_TEST_SHELF_URL;
  const tokenFile = process.env.OPENGAME_TEST_SHELF_TOKEN_FILE;
  if (live || tokenFile) {
    assert.ok(live && tokenFile, 'Set both OPENGAME_TEST_SHELF_URL and OPENGAME_TEST_SHELF_TOKEN_FILE');
    assert.equal(new URL(live).hostname, '127.0.0.1');
    return { APP_SHELF_URL: live, APP_SHELF_SERVICE_TOKEN: (await readFile(tokenFile, 'utf8')).trim() };
  }
  const token = randomUUID();
  const projects = new Map<string, Map<string, Buffer>[]>();
  const creates = new Set<string>();
  const base = await listen(t, async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    const url = new URL(req.url!, 'http://localhost');
    const create = url.pathname === '/v1/projects';
    const projectId = create ? `prj_${randomUUID().replaceAll('-', '').slice(0, 24)}` : url.pathname.split('/')[3];
    const snapshots: Map<string, Buffer>[] | undefined = create ? [] : projects.get(projectId);
    if (!snapshots) { res.writeHead(404).end(); return; }
    const route = `/v1/projects/${projectId}`;
    if (req.method === 'GET' && url.pathname === route + '/revision') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ revision: String(snapshots.length) }));
      return;
    }
    if (req.method === 'GET' && url.pathname === route + '/files') {
      const revision = Number(url.searchParams.get('revision') ?? snapshots.length);
      const snapshot = snapshots[revision - 1];
      if (!snapshot) { res.writeHead(404).end(); return; }
      const entries = [...snapshot].map(([path, bytes]) => ({
        kind: 'file', path, size: bytes.length, etag: `"${mediaDigest(bytes)}"`,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ revision: String(revision), entries }));
      return;
    }
    if (req.method === 'GET' && url.pathname === route + '/file') {
      const revision = Number(url.searchParams.get('revision') ?? snapshots.length);
      const bytes = snapshots[revision - 1]?.get(url.searchParams.get('path')!);
      if (!bytes) { res.writeHead(404).end(); return; }
      res.writeHead(200, { ETag: `"${mediaDigest(bytes)}"`, 'X-Shelf-Revision': String(revision) }).end(bytes);
      return;
    }
    if (req.method !== 'POST' || (!create && url.pathname !== route + '/commits')) { res.writeHead(404).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || (create ? creates.has(key) : body.baseRevision !== String(snapshots.length))) {
      res.writeHead(409).end(); return;
    }
    const next = new Map(snapshots.at(-1));
    const files = (create ? body.files : body.puts).map((file: {path: string; dataBase64: string}) => {
      const bytes = Buffer.from(file.dataBase64, 'base64');
      next.set(file.path, bytes);
      return { path: file.path, size: bytes.length, etag: `"${mediaDigest(bytes)}"` };
    });
    snapshots.push(next);
    if (create) { creates.add(key); projects.set(projectId, snapshots); }
    const revision = String(snapshots.length);
    res.writeHead(create ? 201 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(create ? { projectId, revision } : { revision, files }));
  });
  return { APP_SHELF_URL: base, APP_SHELF_SERVICE_TOKEN: token };
}

test('cloud routes play the selected publication, copy it to Shelf once and play workspace-owned edits', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cloud-remix-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, 'prism');
  const config = await shelfConfig(t);
  const internal = 'https://prism-files.example.test';
  t.mock.property(process, 'env', { ...process.env, ...config, APP_PRISM_ENV: 'dev', APP_PRISM_CACHE_DIR: cache, APP_PRISM_INTERNAL_ORIGIN: internal });
  const template = new URL('../templates/games/sort-stack/', import.meta.url);
  const html = await readFile(new URL('index.html', template));
  const manifest = await readFile(new URL('game.json', template));
  const cover = await readFile(new URL('cover.webp', template));
  assert.equal(cover.subarray(8, 12).toString(), 'WEBP');
  const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
  const channel = new URL('.', prismCatalogUrl('dev', resourceId));
  const levelPath = 'assets/levels/rules.txt', imagePath = 'assets/art/cover.webp';
  const releases = ['A', 'B', 'withdrawn'].map((label, i) => {
    const id = `00000000-0000-4000-8000-00000000000${i + 1}`;
    const entry = Buffer.concat([html, Buffer.from(`\n<a href="${levelPath}">Publication ${label}</a>`)]);
    const rules = Buffer.from(`Publication ${label}\n${JSON.parse(manifest.toString()).controls}`);
    const archive = zip([{ name: 'game.json', data: manifest }, { name: 'index.html', data: entry },
      { name: 'cover.webp', data: cover }, { name: levelPath, data: rules }, { name: imagePath, data: cover }]);
    return { id, label, entry, rules, archive, main: new URL(`versions/${id}/main.json`, channel).href, source: `${internal}/files/${mediaDigest(archive)}` };
  });
  const [a, b, withdrawn] = releases;
  let active = a;
  const network = globalThis.fetch;
  const shelfRequests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const identity = { resourceId, environment: 'dev', channel: 'default', publicationId: active.id };
    if (url.href === new URL('manifest.json', channel).href) return Response.json({ ...identity, mainUrl: active.main });
    if (url.href === active.main) return Response.json({ ...identity, defaultLocale: 'en', content: { en: { pageId: 'templates.game', games: [
      { id: 'sort-stack', name: `Sort Stack ${active.label}`, controls: 'Tap', summary: 'Sort the kaleidoscopic rings', source: active.source, isVisible: active !== withdrawn },
    ] } } });
    if (url.href === active.source) return new Response(new Uint8Array(active.archive));
    assert.equal(url.origin, new URL(config.APP_SHELF_URL).origin, 'unexpected outbound request');
    const response = await network(input, init);
    shelfRequests.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search} ${response.status}`);
    return response;
  });

  const origin = 'https://app.example.test';
  const previewOrigin = 'https://preview.example.test';
  const apiConfig = parseConfig({
    NODE_ENV: 'test', APP_PUBLIC_ORIGIN: origin, PREVIEW_PUBLIC_ORIGIN: previewOrigin, APP_DATA_DIR: root,
    AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://idp.example.test', OIDC_CLIENT_ID: 'test', OIDC_CLIENT_SECRET: 'test',
    SESSION_SECRET: randomUUID(), MODEL_GATEWAY_MODE: 'mock', LOG_LEVEL: 'error',
    DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost',
  });
  const authStore = new InMemoryAuthStore();
  const sessions = new Map<string, string>();
  const teamWorkspaceId = randomUUID();
  for (const name of ['owner', 'teammate', 'other']) {
    const tenant = { workspaceId: name === 'other' ? randomUUID() : teamWorkspaceId, userId: randomUUID() };
    await authStore.ensureDevTenant(tenant);
    const session = await createBrowserSession(authStore, tenant);
    sessions.set(name, `om_session=${session.token}`);
  }
  const { app } = createApiApp({
    config: apiConfig, authStore, disableWelcomeBootstrap: true,
    db: {} as CreateApiAppDeps['db'], storage: {} as CreateApiAppDeps['storage'],
    queues: {} as CreateApiAppDeps['queues'], eventBus: {} as CreateApiAppDeps['eventBus'],
  });
  t.after(async () => (await loadCloudBridge(apiConfig)).close());
  const base = await listen(t, getRequestListener(app.fetch));
  const appRequests: string[] = [];
  async function request(route: string, status: number, body?: object, session = 'owner') {
    const method = body ? 'POST' : 'GET';
    const response = await network(new URL(route, base), { method, redirect: 'manual', headers: { cookie: sessions.get(session) ?? '', origin, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    appRequests.push(`${session} ${method} ${route} ${response.status}`);
    assert.equal(response.status, status, `${session} ${method} ${route}`);
    return response;
  }
  const bytes = async (route: string) => Buffer.from(await (await request(route, 200)).arrayBuffer());
  const games = '/motion-api/games';
  const game = games + '/sort-stack';
  assert.equal((await (await request('/cloud-api/games', 200, undefined, 'signed-out')).json()).games[0].title, 'Sort Stack A');
  assert.ok(!(await readdir(root)).includes('ws'), 'browsing does not allocate a workspace');
  const listed = async () => (await (await request(games + '?limit=8&query=sort-stack', 200)).json()).games;
  const card = (await listed()).find((row: {id: string}) => row.id === 'sort-stack');
  assert.equal(card?.templatePublicationId, a.id);
  const selected = (await (await request(`${game}/card?templatePublicationId=${card.templatePublicationId}`, 200)).json()).templatePublicationId;
  active = b;
  const second = await syncPrismGameTemplates('dev', cache);
  assert.equal(second.publicationId, b.id);
  assert.deepEqual(second.issues, []);
  const later = Date.now() + 6 * 60_000;
  t.mock.method(Date, 'now', () => later);
  await listed();
  await syncPrismGameTemplates('dev', cache);
  assert.equal((await listed()).find((row: {id: string}) => row.id === 'sort-stack')?.templatePublicationId, b.id);
  async function preview(pin: string, entryUrl = `${origin}${game}/play/index.html`) {
    const launch = new URL(entryUrl);
    launch.searchParams.set('templatePublicationId', pin);
    const response = await app.request(launch.href);
    const target = new URL(response.headers.get('location') ?? launch.href, launch);
    const entry = response.status === 302 ? await app.request(target.href) : response;
    assert.equal(entry.status, 200);
    const body = await entry.text();
    const publication = /<a href="([^"]+)">Publication ([AB])<\/a>/.exec(body);
    const expected = pin === a.id ? a : b;
    assert.equal(publication?.[2], expected.label, 'selected publication in entry HTML');
    assert.equal(target.origin, launch.origin);
    assert.equal(entry.headers.get('set-cookie'), null);
    const rules = await app.request(new URL(publication![1], target).href, { headers: { origin: launch.origin === origin ? 'null' : previewOrigin } });
    assert.equal(rules.status, 200);
    assert.equal(rules.headers.get('set-cookie'), null);
    if (launch.origin === origin) assert.equal(rules.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(Buffer.from(await rules.arrayBuffer()), expected.rules);
    return target;
  }
  const selectedPreview = await preview(selected);
  await preview(b.id);
  const capability = await app.request(`${origin}${game}/preview-url`);
  assert.equal(capability.status, 200);
  const { url: previewUrl } = await capability.json();
  assert.equal(new URL(previewUrl).origin, previewOrigin);
  const isolatedSelection = await preview(selected, previewUrl);
  assert.match(await (await app.request(`${origin}${game}/play/index.html`)).text(), /Publication B/);
  assert.equal((await app.request(`${previewOrigin}${game}/play/index.html`)).status, 401);
  const mine = async () => (await (await request(games + '?limit=8&category=mine', 200)).json()).games;
  assert.deepEqual(await mine(), []);
  assert.deepEqual(shelfRequests, []);

  const options = { templatePublicationId: selected, requestId: randomUUID() };
  const created = await (await request(game + '/remix', 201, options)).json();
  const { id, playUrl, shelfProjectId: projectId, shelfRevision: revision } = created.game;
  assert.equal(playUrl, `/motion-api/games/${id}/play/index.html`);
  assert.equal(created.game.remixOfPublicationId, a.id);
  assert.equal(created.game.title, 'Sort Stack A');
  assert.match(projectId, /^prj_/);
  assert.equal(revision, '1');
  assert.deepEqual(await (await request(game + '/remix', 201, options)).json(), created);
  await request(game + '/remix', 409, { ...options, templatePublicationId: b.id });
  assert.deepEqual((await mine()).map((row: {id: string}) => row.id), [id]);
  assert.deepEqual(shelfRequests, ['POST /v1/projects 201']);

  await t.test('guests can browse and play the public gallery while workspace reads and writes stay scoped', async () => {
    const prefix = '/cloud-api/games';
    const guest = (route: string, status = 200, body?: object) => request(route, status, body, 'signed-out');
    const response = await guest(prefix);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    const catalog = await response.json();
    assert.equal(catalog.templateSource, 'prism');
    assert.deepEqual(catalog.games.map((row: { id: string }) => row.id), ['sort-stack']);
    const [current] = catalog.games;
    assert.equal(current.title, 'Sort Stack B');
    assert.equal(current.templatePublicationId, b.id);
    assert.equal(current.favorite, false);
    assert.equal(current.reaction, 0);
    assert.deepEqual(Buffer.from(await (await guest(current.cover)).arrayBuffer()), cover);

    const page = await (await guest(`${prefix}?limit=1&query=kaleidoscopic&category=genre:${current.genre}`)).json();
    assert.deepEqual(page.games.map((row: { id: string }) => row.id), ['sort-stack']);
    assert.equal(page.total, 1);
    assert.equal(page.nextOffset, null);
    assert.equal(page.counts.mine, 0);
    assert.equal(page.publicationId, b.id);
    const first = await (await guest(`${prefix}?limit=1`)).json();
    assert.equal(first.nextOffset, 1);
    const second = await (await guest(`${prefix}?limit=1&offset=1`)).json();
    assert.notEqual(first.games[0].id, second.games[0].id);
    assert.deepEqual((await (await guest(`${prefix}?limit=1&category=mine`)).json()).games, []);
    await guest(`${prefix}?limit=0`, 400);
    assert.equal((await app.request(origin + prefix, { headers: { authorization: 'invalid' } })).status, 401);
    const expired = await app.request(origin + prefix, { headers: { cookie: 'om_session=expired' } });
    assert.deepEqual((await expired.json()).games, catalog.games);
    const pinned = await (await guest(`${prefix}/sort-stack/card?templatePublicationId=${a.id}`)).json();
    assert.equal(pinned.title, 'Sort Stack A');
    assert.match(await (await guest(pinned.playUrl)).text(), /Publication A/);
    const launch = await (await guest(`${prefix}/sort-stack/preview-url?templatePublicationId=${a.id}`)).json();
    assert.equal(launch.revision, a.id);
    assert.equal(new URL(launch.url).searchParams.get('templatePublicationId'), a.id);
    await guest(`${prefix}/sort-stack/card?templatePublicationId=invalid`, 400);
    await guest(`${prefix}/${id}/card`, 404);
    await guest(`${prefix}/${id}/files`, 401);
    await guest(`${prefix}/sort-stack/remix`, 401, {});
    await guest(prefix, 401, {});
    await guest('/cloud-api/super-agent/chats', 401);

    const owned = await (await request(`${prefix}?limit=1&category=mine`, 200)).json();
    assert.deepEqual(owned.games.map((row: { id: string }) => row.id), [id]);
    assert.equal((await (await request(`${prefix}/${id}/card`, 200)).json()).shelfProjectId, projectId);
  });

  const shelf = configuredRemixShelf(config)!;
  const assertShelfBytes = async (file: string, expected: Buffer) => {
    const read = await shelf.read({ projectId, path: file, revision });
    assert.equal(read.status, 'ok');
    assert.equal(read.revision, revision);
    assert.deepEqual(Buffer.from(read.body), expected);
  };
  await assertShelfBytes(levelPath, a.rules);
  await assertShelfBytes(imagePath, cover);
  const edit = Buffer.from('<!doctype html><title>Owned edit</title>');
  const commit = await shelf.commit({ projectId, baseRevision: revision, requestId: randomUUID(), puts: [{ path: 'index.html', body: edit }] });
  assert.equal(commit.revision, '2');
  await assertShelfBytes('index.html', a.entry);
  assert.deepEqual(await bytes(playUrl), edit);
  const ownedImage = await request(new URL(imagePath, new URL(playUrl, base)).href, 200);
  assert.equal(ownedImage.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await ownedImage.arrayBuffer()), cover);
  const files = await (await request(`${games}/${id}/files`, 200)).json();
  assert.ok(files.files.some((f: {path: string; bytes: number}) => f.path === 'index.html' && f.bytes === edit.length));
  const exported = readProjectZip(await bytes(`${games}/${id}/export`));
  assert.deepEqual(exported.get('index.html'), edit);
  const copied = (await (await request(`${games}/${id}/remix`, 201, {})).json()).game;
  assert.equal(copied.remixOf, id);
  assert.match(copied.shelfProjectId, /^prj_/);
  assert.notEqual(copied.shelfProjectId, projectId);
  assert.deepEqual(Buffer.from((await shelf.read({ projectId: copied.shelfProjectId, revision: '1', path: 'index.html' })).body), edit);
  assert.deepEqual(await bytes(copied.playUrl), edit);
  assert.deepEqual(await bytes(new URL(imagePath, new URL(copied.playUrl, base)).href), cover);
  const beforeDenied = shelfRequests.length;
  await request(playUrl, 404, undefined, 'teammate');
  await request(`${games}/${id}/files`, 404, undefined, 'teammate');
  await request(`${games}/${id}/remix`, 404, {}, 'teammate');
  await request(`${games}/${id}/remix`, 404, {}, 'other');
  await request(playUrl, 404, undefined, 'other');
  await request(`${games}/${id}/card`, 404, undefined, 'other');
  await request(playUrl, 401, undefined, 'signed-out');
  assert.equal(shelfRequests.length, beforeDenied);
  const ownerPreview = (await (await request(`${games}/${id}/preview-url`, 200)).json()).url;
  const peerCopy = (await (await request(game + '/remix', 201, options, 'teammate')).json()).game;
  assert.equal(peerCopy.id, id, 'both users submitted the same deterministic request ID');
  assert.notEqual(peerCopy.shelfProjectId, projectId);
  const peerPreview = (await (await request(`${games}/${id}/preview-url`, 200, undefined, 'teammate')).json()).url;
  assert.equal(new URL(ownerPreview).origin, previewOrigin);
  assert.equal(new URL(peerPreview).origin, previewOrigin);
  assert.match(await (await app.request(peerPreview)).text(), /Publication A/);
  assert.match(await (await app.request(ownerPreview)).text(), /Owned edit/);
  const afterPrivatePreviews = shelfRequests.length;
  assert.match(await (await app.request(selectedPreview.href)).text(), /Publication A/);
  active = withdrawn;
  assert.deepEqual((await syncPrismGameTemplates('dev', cache)).issues, []);
  const guestCatalog = await (await request('/cloud-api/games', 200, undefined, 'signed-out')).json();
  assert.deepEqual(guestCatalog.games, []);
  await request(`${game}/card`, 404, undefined, 'signed-out');
  await request(`${game}/card?templatePublicationId=${selected}`, 404, undefined, 'signed-out');
  await request(`${game}/play/index.html`, 401, undefined, 'signed-out');
  assert.equal((await app.request(`${origin}${game}/play/index.html?templatePublicationId=${selected}`)).status, 404);
  assert.equal((await app.request(selectedPreview.href)).status, 404);
  assert.equal((await app.request(new URL(levelPath, selectedPreview).href)).status, 404);
  assert.equal((await app.request(isolatedSelection.href)).status, 404);
  assert.equal(shelfRequests.length, afterPrivatePreviews);
  assert.deepEqual(shelfRequests.filter(r => r.startsWith('POST')), ['POST /v1/projects 201', `POST /v1/projects/${projectId}/commits 200`, 'POST /v1/projects 201', 'POST /v1/projects 201']);
  if (process.env.OPENGAME_TEST_SHELF_URL) t.diagnostic([...appRequests, ...shelfRequests].join('\n'));
});
