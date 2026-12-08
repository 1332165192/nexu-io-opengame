/**
 * Playtest screenshots and trailer files of cloud games in Shelf (OPEND-6399).
 *
 * The cloud API keeps no data disk, so what a game run leaves beside the game (playtest screenshots, the trailer
 * video and its clips) is copied to Shelf as soon as it is made. They are not game files: putting them in the game's
 * project would ship them with the game and count as a new delivery, so each game has a media project of its own,
 * created, or found again, by its create request ID, which Shelf keeps idempotent. One project per game keeps a busy
 * game within Shelf's per-project file and size limits without affecting the owner's other games.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { GameMediaStore } from '../../../src/contracts/game-media.ts';
import { listShelfFiles, loadShelfSdk, type ShelfClient } from './client.ts';

/** The Shelf create request ID of a game's media project; a retried create never makes two. */
export function gameMediaProjectRequestId(ownerKey: string, gameId: string): string {
  return `og-game-media:${ownerKey}:${gameId}`;
}

/** Keeps one person's game media in Shelf, one project per game; `ownerKey` is their cloud data key. */
export function shelfGameMediaStore(input: { client: ShelfClient; ownerKey: string }): GameMediaStore {
  const { client, ownerKey } = input;
  const projects = new Map<string, Promise<string>>();
  const project = (gameId: string): Promise<string> => {
    let id = projects.get(gameId);
    if (!id) {
      id = client.createProject({ requestId: gameMediaProjectRequestId(ownerKey, gameId), title: `OpenGame game media ${gameId}` })
        .then(created => created.projectId);
      // A failed create is tried again by the next call.
      id.catch(() => projects.delete(gameId));
      projects.set(gameId, id);
    }
    return id;
  };
  return {
    async keep(gameId, name, file, contentType) {
      const body = await readFile(file);
      // One request ID per call: a content hash would turn bytes kept again after another version into a no-op.
      await client.commit({ projectId: await project(gameId), requestId: `og-game-media:${randomUUID()}`, puts: [{ path: name, body: new Uint8Array(body), contentType }] });
    },
    async read(gameId, name) {
      try {
        const result = await client.read({ projectId: await project(gameId), path: name });
        return result.status === 'ok' ? Buffer.from(result.body) : null;
      } catch (error) {
        if (error instanceof loadShelfSdk().ShelfError && error.code === 'not_found') return null;
        throw error;
      }
    },
    async remove(gameId, which) {
      const id = await project(gameId);
      const deletes = (await listShelfFiles(client, id)).map(file => file.path).filter(name => !which || which(name));
      if (!deletes.length) return;
      await client.commit({ projectId: id, requestId: `og-game-media-remove:${randomUUID()}`, deletes });
    },
  };
}

/** One media store per owner, so each keeps the project IDs it found. */
export function shelfGameMediaStores(client: ShelfClient): (ownerKey: string) => GameMediaStore {
  const stores = new Map<string, GameMediaStore>();
  return ownerKey => {
    let store = stores.get(ownerKey);
    if (!store) stores.set(ownerKey, store = shelfGameMediaStore({ client, ownerKey }));
    return store;
  };
}
