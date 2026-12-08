import assert from 'node:assert/strict';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { designProjectsFor } from '../design-projects.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { pluginRoot } from '../hyperframes.ts';
import { projectArchive } from '../project-archive.ts';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';

test('Local game inspection and diagnostic reads stay inside the current workspace', () => fixture(async storeA => fixture(async storeB => {
  const owners = await Promise.all([storeA, storeB].map(async (store, index) => {
    const label = `Diagnostic workspace ${index}`;
    const games = gameProjectsFor(store.directory);
    const { game } = await games.create({ prompt: label, multiplayer: false });
    const root = path.join(store.directory, 'games', game.id);
    const diagnostics = games.playtestDiagnosticsDir(game.id);
    await mkdir(diagnostics, { recursive: true });
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(label)]);
    await writeFile(path.join(diagnostics, 'frame.png'), png);
    await writeFile(path.join(root, 'index.html'), `<!doctype html><title>${label}</title>`);
    await mkdir(path.join(root, 'trailer'), { recursive: true });
    const runId = crypto.randomUUID();
    await writeFile(path.join(root, 'trailer', 'job.json'), JSON.stringify({
      runId, status: 'completed', progress: 100, clips: [], updatedAt: new Date().toISOString(),
    }));
    return { game, label, png, get: transport(store) };
  }));
  const [a, b] = owners;
  for (const [owner, other] of [[a, b], [b, a]]) {
    const base = `/api/games/${owner.game.id}`;
    for (const suffix of ['/trailer', '/tuning', '/handoff', '/compliance-audit', '/export', '/play', '/playtests/frame.png']) {
      const response = await owner.get(base + suffix);
      assert.equal(response.status, 200, suffix);
      if (suffix === '/trailer') assert.equal((await response.json()).status, 'completed');
      else if (suffix === '/play') assert.ok((await response.text()).includes(owner.label));
      else if (suffix === '/playtests/frame.png') assert.deepEqual(Buffer.from(await response.arrayBuffer()), owner.png);
      else await response.body?.cancel();
      assert.equal((await other.get(base + suffix)).status, 404, suffix);
    }
  }
})));

test('Local community follows belong to the current workspace viewer', t => fixture(async storeA => fixture(async storeB => {
  const previous = process.env.APP_FEEDS_OFFLINE;
  process.env.APP_FEEDS_OFFLINE = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.APP_FEEDS_OFFLINE;
    else process.env.APP_FEEDS_OFFLINE = previous;
  });
  const endpoint = '/api/games/community-follows';
  const viewers = [
    { get: transport(storeA), follows: { communities: ['steam'], topics: ['strategy'] } },
    { get: transport(storeB), follows: { communities: ['itch'], topics: ['puzzle'] } },
  ];
  for (const { get, follows } of viewers) {
    const saved = await get(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(follows) });
    assert.equal(saved.status, 200);
  }
  for (const { get, follows } of viewers) {
    const result = await get(endpoint);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), follows);
    const feed = await get('/api/games/community-feed');
    assert.equal(feed.status, 200);
    assert.deepEqual((await feed.json()).viewer.follows, follows);
  }
}, false), false));

test('Project archive downloads only serve archives created in the current workspace', () => fixture(async storeA => fixture(async storeB => {
  const { downloadUrl, bytes } = await projectArchive(storeB, {
    action: 'export', requestId: crypto.randomUUID(), projectIds: [storeB.projectId],
  }, pluginRoot);
  assert.ok(downloadUrl && bytes);
  for (const pathname of [downloadUrl, downloadUrl.replace('/motion-api/', '/design-api/')]) {
    const owned = await transport(storeB)(pathname);
    assert.equal(owned.status, 200);
    assert.equal(owned.headers.get('content-type'), 'application/zip');
    assert.equal((await owned.arrayBuffer()).byteLength, bytes);
    const foreign = await transport(storeA)(pathname);
    assert.ok([400, 404].includes(foreign.status), `${pathname} returned ${foreign.status}`);
  }
})));

test('Local project and session reads stay inside the current workspace', () => fixture(async storeA => fixture(async storeB => {
  const owners = await Promise.all([storeA, storeB].map(async (store, index) => {
    const projectId = crypto.randomUUID();
    const title = `Private project ${index}`;
    const message = `Private conversation ${index}`;
    const directory = store.projectDirectoryFor(projectId);
    await cp(store.projectDirectory, directory, { recursive: true });
    await writeFile(path.join(directory, 'index.html'), `<!doctype html><title>${title}</title>`);
    await store.lock(() => store.selectProject(projectId, { id: projectId, title }, message));
    const sessionId = store.projectCatalog().activeSessionId;
    assert.ok(sessionId);
    return { projectId, title, message, sessionId, get: transport(store) };
  }));
  const [a, b] = owners;
  for (const [owner, other] of [[a, b], [b, a]]) {
    for (const prefix of ['/motion-api', '/design-api']) {
      for (const [collection, ownId, otherId] of [
        ['projects', owner.projectId, other.projectId], ['sessions', owner.sessionId, other.sessionId],
      ] as const) {
        const catalog = await owner.get(`${prefix}/${collection}`);
        assert.equal(catalog.status, 200, collection);
        const items = ((await catalog.json())[collection] as Array<{ id: string }>).map(item => item.id);
        assert.ok(items.includes(ownId), collection);
        assert.ok(!items.includes(otherId), collection);
      }
      for (const [pathname, marker] of [
        [`${prefix}/project?projectId=${owner.projectId}`, owner.title],
        [`${prefix}/project/status?projectId=${owner.projectId}`, owner.projectId],
        [`${prefix}/sessions/${owner.sessionId}`, owner.message],
        [`${prefix}/projects/${owner.projectId}/conversation`, owner.message],
      ]) {
        const owned = await owner.get(pathname);
        assert.equal(owned.status, 200, pathname);
        assert.ok((await owned.text()).includes(marker), pathname);
        const foreign = await other.get(pathname);
        assert.ok([400, 404].includes(foreign.status), `${pathname} returned ${foreign.status}`);
      }
    }
  }
})));

test('The local Studio proxy rejects a foreign project before contacting the editor', t => fixture(async storeA => fixture(async storeB => {
  const projectId = crypto.randomUUID();
  await cp(storeB.projectDirectory, storeB.projectDirectoryFor(projectId), { recursive: true });
  await storeB.lock(() => storeB.selectProject(projectId, { id: projectId, title: 'Private Studio project' }));
  const calls: string[] = [];
  const editor = createServer((req, res) => {
    calls.push(req.url ?? '');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ projectId }));
  });
  await new Promise<void>(resolve => editor.listen(0, '127.0.0.1', resolve));
  const close = () => new Promise<void>(resolve => editor.close(() => resolve()));
  t.after(close);
  const url = `http://127.0.0.1:${(editor.address() as AddressInfo).port}`;
  const studio = { url, alive: () => true, close, projectDirectory: storeB.projectDirectory };
  const readB = transport(storeB, { studio });
  const readA = transport(storeA, { studio });
  for (const suffix of [
    '/lint', '/info', '/timeline', '/gsap-animations', '/gsap-animations/index.html', '/gsap-mutation-capabilities',
    '/composition-filmstrip', '/composition-filmstrip/index.html', '/thumbnail', '/selection', '/signature',
    '/files', '/files/index.html', '/preview', '/preview/comp/index.html', '/preview/game.js',
    '/history', '/history/peek/head', '/history/blob/fixture',
  ]) {
    const pathname = `/api/projects/${projectId}${suffix}`;
    const owned = await readB(pathname);
    assert.equal(owned.status, 200, suffix);
    assert.equal((await owned.json()).projectId, projectId);
    assert.equal(calls.at(-1), pathname);
    const before = calls.length;
    assert.equal((await readA(pathname)).status, 400, suffix);
    assert.equal(calls.length, before, suffix);
  }
})));

test('Design reads authorize project files, comments, and historical versions in both API namespaces', () => fixture(async storeA => fixture(async storeB => {
  const owners = await Promise.all([storeA, storeB].map(async (store, index) => {
    const service = designProjectsFor(store.directory);
    const title = `Workspace design ${index}`;
    const created = await service.create({ scenario: 'prototype', title, requestId: crypto.randomUUID() });
    const projectId = created.id;
    const marker = `Design version owned by ${index}`;
    const written = await service.write(projectId, {
      requestId: crypto.randomUUID(), expectedRevision: created.revision,
      files: [{ path: 'index.html', content: `<!doctype html><title>${marker}</title>` }],
    });
    const { currentVersionId } = await service.listVersions(projectId);
    assert.ok(currentVersionId);
    await service.createComment(projectId, {
      requestId: crypto.randomUUID(), text: marker, expectedRevision: written.project.revision,
      anchor: { filePath: 'index.html', viewport: { id: 'desktop', width: 1440, height: 900 } },
    });
    return { projectId, marker, currentVersionId, get: transport(store) };
  }));
  const [a, b] = owners;
  for (const [owner, other] of [[a, b], [b, a]]) {
    for (const prefix of ['/motion-api/design', '/design-api/design']) {
      const list = await owner.get(`${prefix}/projects`);
      assert.equal(list.status, 200);
      assert.deepEqual((await list.json()).projects.map((project: { id: string }) => project.id), [owner.projectId]);
      const project = `${prefix}/projects/${owner.projectId}`;
      const raw = `${prefix}/raw/${owner.projectId}/index.html`;
      for (const [pathname, marker] of [
        [project, owner.projectId], [`${project}/state`, 'revision'], [`${project}/files/index.html`, owner.marker],
        [`${project}/versions`, owner.currentVersionId], [`${project}/comments`, owner.marker],
        [raw, owner.marker], [`${raw}?version=${owner.currentVersionId}`, owner.marker],
      ]) {
        const positive = await owner.get(pathname);
        assert.equal(positive.status, 200, pathname);
        assert.ok((await positive.text()).includes(marker), pathname);
        assert.equal((await other.get(pathname)).status, 404, pathname);
      }
      assert.equal((await owner.get(`${raw}?version=${other.currentVersionId}`)).status, 404);
    }
  }
}, false), false));

test('Local asset file aliases require the asset and version to belong to the workspace', () => fixture(async storeA => fixture(async storeB => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const owners = await Promise.all([storeA, storeB].map(async (store, index) => {
    const file = path.join(store.directory, `private-${index}.png`);
    await writeFile(file, png);
    const asset = await new AssetLibrary(store).importFile(file, { name: `Private asset ${index}`, requestId: crypto.randomUUID() });
    assert.ok(asset.currentVersionId);
    return { asset, get: transport(store) };
  }));
  const [a, b] = owners;
  for (const prefix of ['/motion-api/assets', '/design-api/assets']) {
    for (const alias of ['file', 'media']) {
      const route = (id: string) => `${prefix}/${id}/versions/${b.asset.currentVersionId}/${alias}`;
      const positive = await b.get(route(b.asset.id));
      assert.equal(positive.status, 200, alias);
      assert.deepEqual(Buffer.from(await positive.arrayBuffer()), png);
      for (const method of ['GET', 'HEAD']) {
        assert.equal((await b.get(route(b.asset.id), { method })).status, 200, alias);
        for (const id of [b.asset.id, a.asset.id]) {
          const denied = await a.get(route(id), { method });
          assert.ok([400, 404].includes(denied.status), `${alias} returned ${denied.status}`);
        }
      }
    }
  }
}, false), false));
