import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createCloudBridge } from '../gateway/cloud-bridge.ts';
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

// The default HTTP fixture implements the three Shelf operations used in this lifecycle.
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
  const projectId = `prj_${randomUUID().replaceAll('-', '').slice(0, 24)}`;
  const snapshots: Map<string, Buffer>[] = [];
  const base = await listen(t, async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    const url = new URL(req.url!, 'http://localhost');
    const route = `/v1/projects/${projectId}`;
    if (req.method === 'GET' && url.pathname === route + '/files') {
      const entries = [...(snapshots.at(-1) ?? [])].map(([path, bytes]) => ({
        kind: 'file', path, size: bytes.length, etag: `"${mediaDigest(bytes)}"`,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ revision: String(snapshots.length), entries }));
      return;
    }
    if (req.method === 'GET' && url.pathname === route + '/file') {
      const revision = Number(url.searchParams.get('revision') ?? snapshots.length);
      const bytes = snapshots[revision - 1]?.get(url.searchParams.get('path')!);
      if (!bytes) { res.writeHead(404).end(); return; }
      res.writeHead(200, { ETag: `"${mediaDigest(bytes)}"`, 'X-Shelf-Revision': String(revision) }).end(bytes);
      return;
    }
    const create = url.pathname === '/v1/projects';
    if (req.method !== 'POST' || (!create && url.pathname !== route + '/commits')) { res.writeHead(404).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (!req.headers['idempotency-key'] || (create ? snapshots.length > 0 : body.baseRevision !== String(snapshots.length))) {
      res.writeHead(409).end(); return;
    }
    const next = new Map(snapshots.at(-1));
    const files = (create ? body.files : body.puts).map((file: {path: string; dataBase64: string}) => {
      const bytes = Buffer.from(file.dataBase64, 'base64');
      next.set(file.path, bytes);
      return { path: file.path, size: bytes.length, etag: `"${mediaDigest(bytes)}"` };
    });
    snapshots.push(next);
    const revision = String(snapshots.length);
    res.writeHead(create ? 201 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(create ? { projectId, revision } : { revision, files }));
  });
  return { APP_SHELF_URL: base, APP_SHELF_SERVICE_TOKEN: token };
}

test('the cloud bridge copies the selected publication to Shelf once and plays workspace-owned edits', async t => {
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
  const releases = ['A', 'B'].map((label, i) => {
    const id = `00000000-0000-4000-8000-00000000000${i + 1}`;
    const entry = Buffer.concat([html, Buffer.from(`\n<!-- Publication ${label} -->`)]);
    const rules = Buffer.from(`Publication ${label}\n${JSON.parse(manifest.toString()).controls}`);
    const archive = zip([{ name: 'game.json', data: manifest }, { name: 'index.html', data: entry },
      { name: 'cover.webp', data: cover }, { name: levelPath, data: rules }, { name: imagePath, data: cover }]);
    return { id, label, entry, rules, archive, main: new URL(`versions/${id}/main.json`, channel).href, source: `${internal}/files/${mediaDigest(archive)}` };
  });
  const [a, b] = releases;
  let active = a;
  const network = globalThis.fetch;
  const shelfRequests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const identity = { resourceId, environment: 'dev', channel: 'default', publicationId: active.id };
    if (url.href === new URL('manifest.json', channel).href) return Response.json({ ...identity, mainUrl: active.main });
    if (url.href === active.main) return Response.json({ ...identity, defaultLocale: 'en', content: { en: { pageId: 'templates.game', games: [
      { id: 'sort-stack', name: `Sort Stack ${active.label}`, controls: 'Tap', summary: 'Sort rings', source: active.source, isVisible: true },
    ] } } });
    if (url.href === active.source) return new Response(new Uint8Array(active.archive));
    assert.equal(url.origin, new URL(config.APP_SHELF_URL).origin, 'unexpected outbound request');
    const response = await network(input, init);
    shelfRequests.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search} ${response.status}`);
    return response;
  });

  const origin = 'https://app.example.test';
  const bridge = await createCloudBridge({ dataDir: root, publicOrigin: origin });
  t.after(() => bridge.close());
  const sessions = new Map([['owner', randomUUID()], ['other', randomUUID()]]);
  const base = await listen(t, (req, res) => {
    const workspace = sessions.get(String(req.headers.cookie));
    if (!workspace) { res.writeHead(401).end(); return; }
    bridge.handleRequest(req, res, workspace).catch(() => res.writeHead(500).end());
  });
  const appRequests: string[] = [];
  async function request(route: string, status: number, body?: object, session = 'owner') {
    const method = body ? 'POST' : 'GET';
    const response = await network(new URL(route, base), { method, redirect: 'manual', headers: { cookie: session, origin, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    appRequests.push(`${session} ${method} ${route} ${response.status}`);
    assert.equal(response.status, status, `${session} ${method} ${route}`);
    return response;
  }
  const bytes = async (route: string) => Buffer.from(await (await request(route, 200)).arrayBuffer());
  const games = '/motion-api/games';
  const game = games + '/sort-stack';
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
  async function preview(pin: string) {
    const redirect = await request(`${game}/play/index.html?templatePublicationId=${pin}`, 302);
    const target = new URL(redirect.headers.get('location')!, base);
    assert.equal(target.origin, base);
    assert.equal(target.pathname, `/motion-api/games/sort-stack/play/.publication/${pin}/index.html`);
    return target;
  }
  const selectedPreview = await preview(selected);
  assert.deepEqual(await bytes(selectedPreview.href), a.entry);
  assert.deepEqual(await bytes(new URL(levelPath, selectedPreview).href), a.rules);
  assert.deepEqual(await bytes((await preview(b.id)).href), b.entry);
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
  assert.deepEqual(await bytes(new URL(imagePath, new URL(playUrl, base)).href), cover);
  const files = await (await request(`${games}/${id}/files`, 200)).json();
  assert.ok(files.files.some((f: {path: string; bytes: number}) => f.path === 'index.html' && f.bytes === edit.length));
  const exported = readProjectZip(await bytes(`${games}/${id}/export`));
  assert.deepEqual(exported.get('index.html'), edit);
  const copied = (await (await request(`${games}/${id}/remix`, 201, {})).json()).game;
  assert.equal(copied.remixOf, id);
  assert.equal(copied.shelfProjectId, undefined);
  assert.deepEqual(await bytes(copied.playUrl), edit);
  assert.deepEqual(await bytes(new URL(imagePath, new URL(copied.playUrl, base)).href), cover);
  const beforeDenied = shelfRequests.length;
  await request(`${games}/${id}/remix`, 404, {}, 'other');
  await request(playUrl, 404, undefined, 'other');
  await request(`${games}/${id}/card`, 404, undefined, 'other');
  await request(playUrl, 401, undefined, 'signed-out');
  assert.deepEqual(await bytes(selectedPreview.href), a.entry);
  assert.deepEqual(await bytes(new URL(imagePath, selectedPreview).href), cover);
  assert.equal(shelfRequests.length, beforeDenied);
  assert.deepEqual(shelfRequests.filter(r => r.startsWith('POST')), ['POST /v1/projects 201', `POST /v1/projects/${projectId}/commits 200`]);
  if (process.env.OPENGAME_TEST_SHELF_URL) t.diagnostic([...appRequests, ...shelfRequests].join('\n'));
});
