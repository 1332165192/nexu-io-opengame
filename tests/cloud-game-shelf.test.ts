// Game creation for the first send of a game conversation (OPEND-6092): a resent request finds the game it
// already created, and in the cloud the starter files go to a Shelf project instead of the game folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { GameError, gameProjectsFor } from '../game-projects.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { uuidForRequest } from '../gateway/request-uuid.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { fixture } from './fixtures.ts';

type CreateCall = { requestId: string; title?: string; files: { path: string; body: Uint8Array | string }[] };

/** A Shelf stand-in that deduplicates project creation by request ID, as Shelf does. */
function fakeShelf(options: { fail?: boolean } = {}) {
  const calls: CreateCall[] = [];
  const projects = new Map<string, string>();
  const client = {
    async createProject(input: CreateCall) {
      calls.push(input);
      if (options.fail) throw Object.assign(new Error('Shelf is unavailable'), { code: 'unavailable' });
      let projectId = projects.get(input.requestId);
      if (!projectId) {
        projectId = `p-${projects.size + 1}`;
        projects.set(input.requestId, projectId);
      }
      return { projectId, revision: '1' };
    },
  } as unknown as ShelfClient;
  return { client, calls };
}

const brief = { prompt: 'A small space racer', genre: 'racing' as const, style: 'pixel' as const, setting: 'space' as const, multiplayer: false };

test('a resent first-send create returns the same game, and a different brief with the same ID is rejected', () => fixture(async store => {
  setGameShelfForTesting(null);
  try {
    const games = gameProjectsFor(store.directory);
    const first = await games.create({ ...brief, requestId: 'og-first:abc' });
    const again = await games.create({ ...brief, requestId: 'og-first:abc' });
    assert.equal(again.game.id, first.game.id);
    assert.equal(first.game.id, uuidForRequest('og-game', 'og-first:abc'));
    assert.equal(again.agentInstruction, first.agentInstruction);
    const other = await games.create({ ...brief, requestId: 'og-first:other' });
    assert.notEqual(other.game.id, first.game.id);
    await assert.rejects(games.create({ ...brief, prompt: 'A different game', requestId: 'og-first:abc' }),
      (error: unknown) => error instanceof GameError && error.status === 409);
    // Without Shelf the files stay in the game folder, as before.
    const files = await readdir(path.join(store.directory, 'games', first.game.id));
    assert.ok(files.includes('index.html'));
    assert.equal((first.game as Record<string, unknown>).createRequest, undefined, 'internal fields stay off the card');
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('in the cloud the starter files go to one Shelf project and the game folder keeps only game.json', () => fixture(async store => {
  const shelf = fakeShelf();
  setGameShelfForTesting(shelf.client);
  try {
    const games = gameProjectsFor(store.directory);
    const { game } = await games.create({ ...brief, requestId: 'og-first:cloud' });
    await games.create({ ...brief, requestId: 'og-first:cloud' });
    assert.equal(shelf.calls.length, 1, 'a resend does not create another project');
    const [call] = shelf.calls;
    assert.equal(call.requestId, `og-game:${path.basename(store.directory)}:${game.id}`);
    assert.ok(call.files.some(file => file.path === 'index.html'), 'the game page is in the project');
    assert.deepEqual(await readdir(path.join(store.directory, 'games', game.id)), ['game.json']);
    assert.deepEqual(await games.shelfProject(game.id), { projectId: 'p-1' });
    assert.equal(game.status, 'draft');
    assert.equal(await games.getShelfBinding(game.id), 'p-1');

    const peer = gameProjectsFor(path.join(store.directory, 'other-workspace'));
    const peerDir = path.join(peer.root, game.id);
    await mkdir(peerDir, { recursive: true });
    await copyFile(path.join(games.root, game.id, 'game.json'), path.join(peerDir, 'game.json'));
    await assert.rejects(peer.shelfProject(game.id), { status: 409 });
    await assert.rejects(peer.get(game.id), { status: 409 });
    await writeFile(path.join(peerDir, 'game.json'), JSON.stringify({ source: 'mine', id: game.id, shelfProjectId: 'p-1' }));
    await assert.rejects(peer.getShelfBinding(game.id), { status: 409 });
    await assert.rejects(peer.recordShelfDelivery(game.id, 'fake', true), { status: 409 });

    const delivered = await games.recordShelfDelivery(game.id, 'digest-1', true);
    assert.equal(delivered.status, 'ready');
    assert.deepEqual(await games.shelfProject(game.id), { projectId: 'p-1', filesDigest: 'digest-1' });
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('when Shelf is unavailable the game is not created and a resend can try again', () => fixture(async store => {
  setGameShelfForTesting(fakeShelf({ fail: true }).client);
  try {
    const games = gameProjectsFor(store.directory);
    await assert.rejects(games.create({ ...brief, requestId: 'og-first:down' }),
      (error: unknown) => error instanceof GameError && error.status === 503);
    assert.deepEqual((await readdir(path.join(store.directory, 'games'))).filter(name => !name.startsWith('.')), []);
    setGameShelfForTesting(fakeShelf().client);
    const { game } = await games.create({ ...brief, requestId: 'og-first:down' });
    assert.deepEqual(await games.shelfProject(game.id), { projectId: 'p-1' });
  } finally {
    setGameShelfForTesting(undefined);
  }
}));

test('a first-send remix copies one remote revision into an independent Shelf project', t => fixture(async store => {
  const { client, calls } = fakeShelf();
  const edited = Buffer.from('<title>Edited in Shelf</title>');
  let revision = '2', listings = 0;
  client.list = async ({ projectId }) => {
    assert.equal(projectId, 'p-1');
    listings++;
    return { revision, entries: [{ kind: 'file', path: 'index.html', size: edited.length, etag: 'edit' }] };
  };
  client.read = async ({ projectId, path, revision }) => {
    assert.deepEqual({ projectId, path, revision }, { projectId: 'p-1', path: 'index.html', revision: '2' });
    return { status: 'ok', body: edited, revision: '2', etag: 'edit' };
  };
  t.after(() => setGameShelfForTesting(undefined));
  setGameShelfForTesting(client);
  const games = gameProjectsFor(store.directory);
  const original = await games.create(brief);
  const options = { requestId: 'og-first:copy' };
  const createProject = client.createProject;
  client.createProject = async input => {
    const project = await createProject(input);
    if (calls.length === 2) throw new Error('copy response lost');
    return project;
  };
  await assert.rejects(games.remix(original.game.id, options), { status: 503 });
  revision = '3';
  const copy = await games.remix(original.game.id, options);
  assert.equal(copy.game.id, uuidForRequest('og-game', options.requestId));
  assert.equal(await games.getShelfBinding(original.game.id), 'p-1');
  assert.equal(await games.getShelfBinding(copy.game.id), 'p-2');
  assert.deepEqual(await games.remix(original.game.id, options), copy);
  await assert.rejects(games.remix(original.game.id, { ...options, style: 'voxel' }), { status: 409 });
  await assert.rejects(games.create({ ...brief, ...options }), { status: 409 });
  assert.equal(listings, 1);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[1], calls[2]);
  assert.deepEqual(calls[1].files, [{ path: 'index.html', body: edited }]);
  assert.deepEqual(await readdir(path.join(games.root, copy.game.id)), ['game.json']);
}));

test('an unlinked completion releases its stage and an unreadable linked completion recovers on retry', t => fixture(async store => {
  const games = gameProjectsFor(store.directory);
  const shelf = fakeShelf();
  games.setShelfClient(shelf.client);
  const input = { ...brief, requestId: 'og-first:completion-failure' };
  const stages = async () => (await readdir(games.root)).filter(name => name.startsWith('.remix-stage-'));
  const link = fs.link, lstat = fs.lstat;
  let performLink = false, inspectionBlocked = false;
  t.mock.method(fs, 'link', async (source, target) => {
    if (!String(target).endsWith('.complete')) return link(source, target);
    if (performLink) {
      await link(source, target);
      inspectionBlocked = true;
    }
    throw new Error('completion link failed');
  });
  t.mock.method(fs, 'lstat', async (file, options) => {
    if (inspectionBlocked && String(file).endsWith('.complete')) throw new Error('completion inspection failed');
    return lstat(file, options);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });

  await assert.rejects(games.create(input), /completion link failed/);
  assert.deepEqual(await stages(), []);

  performLink = true;
  await assert.rejects(games.create(input), /completion inspection failed/);
  assert.equal((await stages()).length, 1);
  inspectionBlocked = false;
  const { game } = await games.create(input);
  assert.equal(await games.getShelfBinding(game.id), 'p-1');
  assert.equal(shelf.calls.length, 2);
  assert.deepEqual(await stages(), []);
}));

test('a resent first-send conversation create returns the same conversation', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const [a, b] = await Promise.all([
    service.create({ engine: 'codex', requestId: 'og-first:chat' }),
    service.create({ engine: 'codex', requestId: 'og-first:chat' }),
  ]);
  assert.equal(a.id, b.id);
  const again = await service.create({ engine: 'codex', requestId: 'og-first:chat' });
  assert.equal(again.id, a.id);
  const other = await service.create({ engine: 'codex' });
  assert.notEqual(other.id, a.id);
  await assert.rejects(service.create({ requestId: '../bad' }));
}));

test('play reads a Shelf game for its own workspace and finds it without sign-in on the preview origin', t => fixture(async store => {
  const { ShelfGameSource } = await import('../src/services/shelf-game-source.ts');
  const dataDir = path.join(store.directory, 'data');
  const games = gameProjectsFor(path.join(dataDir, 'ws', 'ws-a'));
  t.after(() => setGameShelfForTesting(undefined));
  setGameShelfForTesting(fakeShelf().client);
  const { game } = await games.create(brief);
  setGameShelfForTesting(null);
  const disk = await games.create(brief);
  const reads: { projectId: string; path: string }[] = [];
  const shelf = {
    async read(input: { projectId: string; path: string }) {
      reads.push(input);
      if (input.path === 'missing.png') throw Object.assign(new Error('missing'), { code: 'not_found' });
      return { status: 'ok' as const, body: new TextEncoder().encode('<canvas></canvas>'), revision: '7', etag: '"e1"', contentType: 'application/octet-stream' };
    },
  };
  const source = new ShelfGameSource({ dataDir, shelf, getShelfBinding: (workspaceId, gameId) =>
    gameProjectsFor(path.join(dataDir, 'ws', workspaceId.toLowerCase())).getShelfBinding(gameId) });
  const auth = { workspaceId: 'ws-a', userId: 'u-1' } as never;
  const other = { workspaceId: 'ws-b', userId: 'u-2' } as never;

  const project = await source.getProject(auth, game.id);
  assert.equal(project?.workspaceId, 'ws-a');
  assert.equal(project?.shelfProjectId, 'p-1');
  assert.equal(await source.getProject(other, game.id), null, 'another workspace does not see it');
  assert.equal(await source.getProject(auth, disk.game.id), null, 'games without a Shelf project use the data-disk path');
  assert.equal(await source.getProject(auth, '../g-shelf'), null);

  const entry = await source.resolveEntry(game.id);
  assert.equal(entry?.kind, 'project');
  assert.equal(entry?.workspaceId, 'ws-a');
  assert.equal(entry?.revision, game.updatedAt);

  const file = await source.readFile(game.id, 'index.html');
  assert.equal(file?.mime, 'text/html; charset=utf-8');
  assert.equal(file?.data.toString('utf8'), '<canvas></canvas>');
  assert.deepEqual(reads[0], { projectId: 'p-1', path: 'index.html' });
  assert.equal(await source.readFile(game.id, 'missing.png'), null);
  assert.equal(await source.readFile(disk.game.id, 'index.html'), null);
}));

test('the Shelf client reads the guide variable names and sends the first token of a rotation list', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { createGameShelfClient, shelfAddress, shelfAuthorization } = await import('../gateway/cloud/shelf/client.ts');
  assert.equal(shelfAddress({ SHELF_BASE_URL: ' http://amr-shelf:8080 ' }), 'http://amr-shelf:8080');
  assert.equal(shelfAddress({ SHELF_URL: 'http://old' }), undefined, 'only the guide name is read');
  assert.equal(createGameShelfClient({}), null);
  assert.equal(await shelfAuthorization({ SHELF_SERVICE_TOKEN: ' tok_new , tok_old ' })(), 'Bearer tok_new');
  assert.equal(await shelfAuthorization({ SHELF_SERVICE_TOKEN: ',tok_only' })(), 'Bearer tok_only');
  const dir = await mkdtemp(path.join(tmpdir(), 'shelf-token-'));
  const file = path.join(dir, 'token');
  await writeFile(file, 'tok_file,tok_previous\n');
  assert.equal(await shelfAuthorization({ SHELF_SERVICE_TOKEN_FILE: file, SHELF_SERVICE_TOKEN: 'ignored' })(), 'Bearer tok_file');
  await assert.rejects(shelfAuthorization({ SHELF_SERVICE_TOKEN: ' , ' })(), /not configured/);
});
