import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';
import { createCloudBridge } from '../gateway/cloud-bridge.ts';
import { createGameShelfClient, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { cloudDataDir } from '../shared/cloud-data-dir.ts';
import type { AuthContext } from '../src/contracts/auth.ts';
import { createExternalGameTool } from '../src/services/external-game-projects.ts';
import { GameBundleFiles } from '../src/services/game-bundle-files.ts';
import { GamePlayService } from '../src/services/game-play-service.ts';
import { CloudUserGameProjectReadPort } from '../src/services/game-search-service.ts';
import { ShelfGameSource } from '../src/services/shelf-game-source.ts';
import { createBrowserSession, SESSION_COOKIE_NAME, SILENT_SESSION_COOKIE_NAME, silentSessionBinding } from '../src/auth/session.ts';
import { InMemoryAuthStore } from '../src/auth/store.ts';
import { parseConfig } from '../src/infra/config.ts';
import { ownedGamePreviewRoutes } from '../src/routes/games/owned-preview.ts';
import { createGamePlayRoutes } from '../src/routes/games/play.ts';
import { OWNED_GAME_PREVIEW_PREFIX } from '../src/services/owned-game-preview.ts';

const auth: AuthContext = {
  workspaceId: 'ae87a49f-d95f-4278-9906-84912f983365', userId: '9fceb883-2962-4b20-ba81-dff1970e1f1a',
  role: 'editor', authMode: 'oidc', authMethod: 'pat', scopes: ['projects:read', 'projects:write'],
};
const teammate = { ...auth, userId: '231f92ba-520a-4dc4-84e6-a0401a562cb3' };

test('external games use the My Games creation receipt and an atomic, owner-scoped Shelf commit', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'external-game-'));
  t.after(() => rm(dataDir, { recursive: true, force: true, maxRetries: 3 }));
  const appOrigin = 'https://app.example.test';
  const shelfOrigin = 'https://shelf.example.test';
  const env = {
    ...process.env, SHELF_BASE_URL: shelfOrigin, SHELF_SERVICE_TOKEN: 'fixture',
  };
  const bridge = await createCloudBridge({ dataDir, publicOrigin: appOrigin }, env);
  t.after(() => bridge.close());
  const binding = 'shelf-project-a';
  let creates = 0;
  const versions = new Map<string, Map<string, Buffer>>();
  let failDelivery = true;
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (new URL(url).pathname === `/v1/projects/${binding}/revision`) return Response.json({ revision: head });
    if (new URL(url).pathname === `/v1/projects/${binding}/files`) {
      if (failDelivery) return Response.json({ error: { code: 'unavailable', message: 'Busy' } }, { status: 503 });
      return Response.json(await shelf.list({ projectId: binding }));
    }
    assert.equal(String(url), `${shelfOrigin}/v1/projects`);
    assert.equal(init.method, 'POST');
    const body = JSON.parse(String(init.body));
    assert.equal(body.title, 'Star catcher');
    assert.ok(body.files.some((file: { path: string }) => file.path === 'index.html'));
    creates++;
    versions.set('r1', new Map([
      ['index.html', Buffer.from('<title>Starter</title>')], ['.openmotion/attachments/private.txt', Buffer.from('private')],
      ['assets/bad.txt', Buffer.from([0xff])], ['assets/tile.png', Buffer.from([1, 2])],
    ]));
    return Response.json({ projectId: binding, revision: 'r1' }, { status: 201 });
  });

  const projects = new CloudUserGameProjectReadPort({ dataDir, getShelfBinding: bridge.getShelfBinding });
  let head = 'r1';
  const receipts = new Map<string, { revision: string; fingerprint: string }>();
  const snapshot = (projectId: string, revision = head) => {
    assert.equal(projectId, binding);
    const files = versions.get(revision);
    if (!files) throw Object.assign(new Error('Missing revision'), { code: 'not_found' });
    return files;
  };
  const shelf: Pick<ShelfClient, 'getRevision' | 'commit' | 'list' | 'stat' | 'read'> = {
    async getRevision({ projectId }) { snapshot(projectId); return { revision: head }; },
    async commit({ projectId, requestId, baseRevision, puts }) {
      assert.equal(projectId, binding);
      assert.ok(puts && baseRevision);
      const fingerprint = JSON.stringify([baseRevision, puts]);
      const receipt = receipts.get(requestId);
      if (receipt?.fingerprint === fingerprint) return { revision: receipt.revision, files: [] };
      if (receipt || baseRevision !== head) throw Object.assign(new Error('Stale write'), { code: 'conflict' });
      const next = new Map(snapshot(projectId));
      for (const file of puts) next.set(file.path, Buffer.from(file.body));
      head = `r${versions.size + 1}`;
      versions.set(head, next);
      receipts.set(requestId, { revision: head, fingerprint });
      return { revision: head, files: [] };
    },
    async list({ projectId, revision = head }) {
      return { revision, entries: [...snapshot(projectId, revision)].map(([path, body]) => ({ kind: 'file', path, size: body.length, etag: revision })) };
    },
    async stat({ projectId, path, revision }) {
      const body = snapshot(projectId, revision).get(path);
      return body && { path, size: body.length, etag: 'etag' } || null;
    },
    async read({ projectId, path, revision = head }) {
      const body = snapshot(projectId, revision).get(path);
      assert.ok(body);
      return { revision, status: 'ok', etag: revision, body };
    },
  };
  const source = new ShelfGameSource({ dataDir, shelf, getShelfBinding: bridge.getShelfBinding, files: new GameBundleFiles(dataDir, createGameShelfClient(env)) });
  const play = new GamePlayService({ sources: [source], projects, draftPolicy: 'owner-only', tokenSecret: 'test-secret', appOrigin, previewOrigin: 'https://preview.example.test' });
  let createRequestId = '';
  const call = createExternalGameTool({ createOwnedGame: async (owner, title, requestId) => {
    createRequestId = requestId;
    return bridge.createOwnedGame(owner, title, requestId);
  }, refreshGameDelivery: bridge.refreshGameDelivery, projects, shelf, appOrigin });
  const create = { studio: 'game', action: 'create', title: 'Star catcher', requestId: 'create-1' };
  const made = await call(auth, 'opendesign_project_write', create);
  const projectId = String(made.projectId);
  assert.equal(made.versionId, 'r1');
  assert.deepEqual(await call(auth, 'opendesign_project_write', create), made);
  assert.equal(creates, 1);
  await assert.rejects(call(auth, 'opendesign_project_write', { ...create, title: 'A different game' }), { code: 'REQUEST_ID_CONFLICT' });
  const studio = gameProjectsFor(cloudDataDir(dataDir, auth));
  assert.equal((await studio.get(projectId)).source, 'mine');
  assert.equal((await studio.get(projectId)).status, 'draft');
  assert.equal(await studio.getShelfBinding(projectId), binding);

  const list = { studio: 'game', action: 'list' };
  const { projects: mine } = await call(auth, 'opendesign_project_read', list);
  assert.ok(Array.isArray(mine) && mine.some(project => project.projectId === projectId));
  const get = { studio: 'game', action: 'get', projectId };
  const write = { studio: 'game', action: 'write', projectId, expectedVersionId: 'r1', requestId: 'save-1', files: [
    { path: 'index.html', content: '<script src="game.js"></script>' }, { path: 'game.js', content: 'let score = 0;' },
  ] };
  for (const other of [teammate, { ...auth, workspaceId: teammate.userId }]) {
    assert.deepEqual((await call(other, 'opendesign_project_read', list)).projects, []);
    await assert.rejects(call(other, 'opendesign_project_read', get), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(call(other, 'opendesign_file_write', write), { code: 'PROJECT_NOT_FOUND' });
  }
  await assert.rejects(call({ ...auth, scopes: ['projects:read'] }, 'opendesign_file_write', write), { code: 'INSUFFICIENT_SCOPE' });
  await assert.rejects(call({ ...auth, effectiveWriteAccess: 'read_only' }, 'opendesign_file_write', write), { code: 'FORBIDDEN' });
  for (const bad of ['../game.js', '/game.js', 'sub\\main.js', '.openmotion/attachments/a.txt', 'publish/x.json', 'game.json', 'image.png', 'GAME.JS']) {
    await assert.rejects(call(auth, 'opendesign_file_write', { ...write, files: [...write.files, { path: bad, content: 'bad' }] }), { code: 'INVALID_PATH' });
  }
  await assert.rejects(call(auth, 'opendesign_file_write', { ...write, files: [{ path: 'a.js', content: 'é'.repeat(4 * 1024 * 1024 + 1) }] }), { status: 413 });
  assert.equal(versions.size, 1);
  await assert.rejects(call(auth, 'opendesign_file_write', write), { code: 'SERVICE_UNAVAILABLE', applied: true });
  assert.equal(versions.size, 2);
  assert.equal((await studio.get(projectId)).status, 'draft');
  failDelivery = false;
  const saved = await call(auth, 'opendesign_file_write', write);
  assert.equal(saved.versionId, 'r2');
  assert.equal((await studio.get(projectId)).status, 'ready');
  assert.equal((await call(auth, 'opendesign_project_read', get)).status, 'ready');
  const frame = await play.resolvePreviewUrl({ auth, gameId: projectId, kind: 'project' });
  assert.equal(frame.revision, 'r2');
  for (const file of write.files) {
    const response = await play.servePlayFile({ gameId: projectId, relativePath: file.path, isolatedPreview: true,
      auth: null, previewToken: play.verifyPreviewToken(frame.token, projectId), query: {},
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.toString(), file.content);
  }
  await assert.rejects(call(auth, 'opendesign_file_write', { ...write, requestId: 'stale' }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(call(auth, 'opendesign_file_write', { ...write, files: [{ path: 'other.js', content: '' }] }), { code: 'VERSION_CONFLICT' });
  assert.deepEqual(await call(auth, 'opendesign_file_write', write), saved);
  assert.equal((await call(auth, 'opendesign_project_read', get)).versionId, 'r2');
  assert.equal(versions.size, 2);
  const inventory = await call(auth, 'opendesign_file_read', { ...list, projectId });
  assert.equal(inventory.versionId, 'r2');
  assert.ok(!JSON.stringify(inventory).includes('.openmotion'));
  const read = { studio: 'game', action: 'read', projectId, path: 'index.html' };
  assert.equal((await call(auth, 'opendesign_file_read', read)).content, write.files[0].content);
  assert.equal((await call(auth, 'opendesign_file_read', { ...read, versionId: 'r1' })).content, '<title>Starter</title>');
  await assert.rejects(call(auth, 'opendesign_file_read', { ...read, path: 'assets/bad.txt' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(call(auth, 'opendesign_file_read', { ...read, path: 'assets/tile.png' }), { code: 'INVALID_PATH' });
  const competing = await Promise.allSettled(['blue', 'red'].map(color => call(auth, 'opendesign_file_write', {
    ...write, expectedVersionId: 'r2', requestId: color, files: [{ path: 'game.js', content: `let color = '${color}';` }],
  })));
  assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(competing.some(result => result.status === 'rejected' && result.reason.code === 'VERSION_CONFLICT'));
  assert.deepEqual(await call(auth, 'opendesign_file_write', write), saved);
  assert.equal((await call(auth, 'opendesign_project_read', get)).versionId, 'r3');
  const present = { studio: 'game', target: 'artifact', projectId, versionId: 'r2' };
  await assert.rejects(call(teammate, 'opendesign_present', present), { code: 'PROJECT_NOT_FOUND' });
  const preview = await call(auth, 'opendesign_present', present);
  const playUrl = new URL(String(preview.playUrl));
  assert.deepEqual(preview, { studio: 'game', projectId, versionId: 'r2', playUrl: `${appOrigin}/games/preview/${auth.workspaceId}/${auth.userId}/${projectId}/r2` });
  const twin = gameProjectsFor(cloudDataDir(dataDir, teammate));
  const twinShelf = createGameShelfClient(env)!;
  twinShelf.createProject = async () => ({ projectId: 'shelf-teammate', revision: 'r2' });
  twin.setShelfClient(twinShelf, dataDir);
  assert.equal((await twin.create({ prompt: 'Other game', genre: null, style: null, setting: null, multiplayer: false, requestId: createRequestId })).game.id, projectId);

  const store = new InMemoryAuthStore();
  store.seedWorkspace(teammate);
  store.seedWorkspace(auth);
  const cookie = async (actor: AuthContext) => `${SESSION_COOKIE_NAME}=${(await createBrowserSession(store, actor)).token}`;
  const ownerHeaders = { cookie: await cookie(auth) };
  const peerHeaders = { cookie: await cookie(teammate) };
  const silentSession = await createBrowserSession(store, { ...auth, token: `${silentSessionBinding({})}.${crypto.randomUUID()}` });
  const silentHeaders = { cookie: `${SILENT_SESSION_COOKIE_NAME}=${silentSession.token}` };
  for (const isolated of [true, false]) {
    const previewOrigin = isolated ? 'https://preview.example.test' : undefined;
    const config = parseConfig({ NODE_ENV: 'test', APP_PRODUCT: 'opengame', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: appOrigin,
      PREVIEW_PUBLIC_ORIGIN: previewOrigin, AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://idp.example.test', OIDC_CLIENT_ID: 'test', SESSION_SECRET: 's'.repeat(32),
      DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost', MODEL_GATEWAY_MODE: 'mock' });
    const player = new GamePlayService({ sources: [source], projects, draftPolicy: 'owner-only', tokenSecret: 'test-secret', appOrigin, previewOrigin });
    const options = { auth: { store, config }, projects, shelf, play: player, isAppHost: (req: Request) => new URL(req.url).origin === appOrigin };
    const http = new Hono();
    http.route(OWNED_GAME_PREVIEW_PREFIX, ownedGamePreviewRoutes(options));
    http.route('/motion-api/games', createGamePlayRoutes({ play: player, isIsolatedPreviewRequest: () => isolated }));
    const anonymous = await http.request(`${playUrl.href}?returnTo=//elsewhere.test`);
    assert.equal(anonymous.status, 302);
    assert.equal(anonymous.headers.get('location'), `/auth/login?returnTo=${encodeURIComponent(playUrl.pathname)}`);
    assert.equal((await http.request(playUrl.href, { headers: { authorization: 'Bearer test' } })).status, 302);
    assert.equal((await http.request(playUrl.href, { headers: peerHeaders })).status, 404);
    assert.equal((await http.request(playUrl.href, { headers: silentHeaders })).status, 200);
    assert.equal((await http.request(playUrl.href.replace(auth.userId, teammate.userId), { headers: ownerHeaders })).status, 404);
    assert.equal((await http.request(playUrl.href.replace(appOrigin, 'https://other.example.test'), { headers: ownerHeaders })).status, 404);
    const page = await http.request(playUrl.href, { headers: ownerHeaders });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'private, no-store');
    const markup = await page.text();
    const sandbox = /<iframe[^>]* sandbox="([^"]+)"/.exec(markup)?.[1];
    assert.ok(sandbox?.includes('allow-scripts'));
    assert.equal(sandbox?.includes('allow-same-origin'), isolated);
    const src = /<iframe[^>]* src="([^"]+)"/.exec(markup)?.[1];
    assert.ok(src);
    assert.equal(new URL(src).origin, previewOrigin ?? appOrigin);
    const entry = await http.request(src);
    assert.equal(entry.status, 200);
    assert.equal(await entry.text(), write.files[0].content);
    const script = await http.request(new URL('game.js', src).href);
    assert.equal(script.status, 200);
    assert.equal(await script.text(), write.files[1].content);
    const dev = new Hono().route(OWNED_GAME_PREVIEW_PREFIX, ownedGamePreviewRoutes({ ...options, auth: { store, config: { ...config, AUTH_MODE: 'dev' } } }));
    assert.equal((await dev.request(playUrl.href)).status, 401);
  }
});
