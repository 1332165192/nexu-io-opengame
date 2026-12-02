// Game creation for the first send of a game conversation (OPEND-6092): a resent request finds the game it
// already created, and in the cloud the starter files go to a Shelf project instead of the game folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { GameError, gameProjectsFor } from '../game-projects.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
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
