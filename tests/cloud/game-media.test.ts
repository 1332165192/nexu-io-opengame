// Playtest screenshots and trailer files of cloud games are kept in each person's Shelf media project (OPEND-6399).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gameMediaProjectRequestId, shelfGameMediaStore } from '../../gateway/cloud/shelf/game-media.ts';
import { loadShelfSdk, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import { cloudDataKey } from '../../shared/cloud-data-dir.ts';

type Put = { path: string; body: Uint8Array; contentType?: string };

/** A Shelf stand-in: projects found again by their create request ID, and commits applied once per request ID. */
function fakeShelf() {
  const projects = new Map<string, string>();
  const files = new Map<string, Map<string, Buffer>>();
  const commits = new Set<string>();
  const client = {
    async createProject(input: { requestId: string }) {
      let projectId = projects.get(input.requestId);
      if (!projectId) {
        projectId = `p-${projects.size + 1}`;
        projects.set(input.requestId, projectId);
        files.set(projectId, new Map());
      }
      return { projectId, revision: '1' };
    },
    async commit(input: { projectId: string; requestId: string; puts?: Put[]; deletes?: string[] }) {
      if (!commits.has(input.requestId)) {
        commits.add(input.requestId);
        const project = files.get(input.projectId)!;
        for (const put of input.puts ?? []) project.set(put.path, Buffer.from(put.body));
        for (const name of input.deletes ?? []) project.delete(name);
      }
      return { revision: String(commits.size + 1) };
    },
    async read(input: { projectId: string; path: string }) {
      const body = files.get(input.projectId)?.get(input.path);
      if (!body) throw new (loadShelfSdk().ShelfError)('not_found', 'File was not found.');
      return { status: 'ok', body: new Uint8Array(body), revision: '1' };
    },
    async list(input: { projectId: string; prefix?: string }) {
      const entries = [...(files.get(input.projectId) ?? new Map()).entries()]
        .filter(([name]) => !input.prefix || name.startsWith(input.prefix))
        .map(([name, body]) => ({ kind: 'file', path: name, size: body.length, etag: name }));
      return { revision: '1', entries };
    },
  } as unknown as ShelfClient;
  return { client, projects, files };
}

const owner = { workspaceId: '00000000-0000-4000-8000-00000000000a', userId: '00000000-0000-4000-8000-000000000001' };
const other = { workspaceId: owner.workspaceId, userId: '00000000-0000-4000-8000-000000000002' };

test('game media is kept per person in one Shelf project that every server finds again', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'og-game-media-'));
  try {
    const shelf = fakeShelf();
    const file = path.join(dir, 'shot.png');
    const keep = async (store: ReturnType<typeof shelfGameMediaStore>, name: string, body: string) => {
      await writeFile(file, body);
      await store.keep('game-1', name, file, 'image/png');
    };
    const a = shelfGameMediaStore({ client: shelf.client, ownerKey: cloudDataKey(owner) });
    await keep(a, 'playtests/shot.png', 'first');
    // Another server makes its own store and finds the same project.
    const b = shelfGameMediaStore({ client: shelf.client, ownerKey: cloudDataKey(owner) });
    assert.equal((await b.read('game-1', 'playtests/shot.png'))?.toString(), 'first');
    assert.equal(shelf.projects.size, 1);
    assert.ok(shelf.projects.has(gameMediaProjectRequestId(cloudDataKey(owner))));

    // Keeping earlier bytes again after other bytes replaces them; it is not taken for the earlier request.
    await keep(a, 'playtests/shot.png', 'second');
    await keep(a, 'playtests/shot.png', 'first');
    assert.equal((await b.read('game-1', 'playtests/shot.png'))?.toString(), 'first');

    // Each person has their own project.
    const theirs = shelfGameMediaStore({ client: shelf.client, ownerKey: cloudDataKey(other) });
    assert.equal(await theirs.read('game-1', 'playtests/shot.png'), null);

    // Removing a game removes only its files.
    await keep(a, 'trailer/trailer.mp4', 'video');
    await writeFile(file, 'other game');
    await a.keep('game-2', 'playtests/shot.png', file, 'image/png');
    await b.remove('game-1');
    assert.equal(await a.read('game-1', 'playtests/shot.png'), null);
    assert.equal(await a.read('game-1', 'trailer/trailer.mp4'), null);
    assert.equal((await a.read('game-2', 'playtests/shot.png'))?.toString(), 'other game');
    await b.remove('game-1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('publishing reads a Shelf game\'s playtest screenshots from its owner\'s media project', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'og-game-media-'));
  try {
    const shelf = fakeShelf();
    const file = path.join(dir, 'shot.png');
    await writeFile(file, 'png bytes');
    await shelfGameMediaStore({ client: shelf.client, ownerKey: cloudDataKey(owner) }).keep('game-1', 'playtests/shot.png', file, 'image/png');
    const bundle = new GameBundleFiles(dir, shelf.client);
    const game = { id: 'game-1', workspaceId: owner.workspaceId, ownerUserId: owner.userId, shelfProjectId: 'p-game' };
    assert.equal((await bundle.playtestImage(game, 'shot.png'))?.toString(), 'png bytes');
    assert.equal(await bundle.playtestImage(game, 'missing.png'), null);
    assert.equal(await bundle.playtestImage({ ...game, ownerUserId: other.userId }, 'shot.png'), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
