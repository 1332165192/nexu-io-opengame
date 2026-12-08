/**
 * Playtest screenshots and trailer files of cloud games in Shelf (OPEND-6399).
 *
 * The cloud API keeps no data disk, so what a game run leaves beside the game (playtest screenshots, the trailer
 * video and its clips) is copied to Shelf as soon as it is made. They are not game files: putting them in the game's
 * project would ship them with the game, so each person has one media project and a game's files live at
 * `<game ID>/<name>`. The project is created, or found again, by its create request ID, which Shelf keeps idempotent.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { GameMediaStore } from '../../../src/contracts/game-media.ts';
import { listShelfFiles, loadShelfSdk, type ShelfClient } from './client.ts';

/** The Shelf create request ID of one person's game media project; a retried create never makes two. */
export function gameMediaProjectRequestId(ownerKey: string): string {
  return `og-game-media:${ownerKey}`;
}

/** Where a kept file of a game lives in the media project. */
export function gameMediaPath(gameId: string, name: string): string {
  return `${gameId}/${name}`;
}

/** Keeps one person's game media in their Shelf media project; `ownerKey` is their cloud data key. */
export function shelfGameMediaStore(input: { client: ShelfClient; ownerKey: string }): GameMediaStore {
  const { client, ownerKey } = input;
  let projectId: string | undefined;
  const project = async (): Promise<string> => {
    if (projectId) return projectId;
    const created = await client.createProject({ requestId: gameMediaProjectRequestId(ownerKey), title: 'OpenGame game media' });
    return (projectId = created.projectId);
  };
  return {
    async keep(gameId, name, file, contentType) {
      const body = await readFile(file);
      const path = gameMediaPath(gameId, name);
      // One request ID per call: a content hash would turn bytes kept again after another version into a no-op.
      await client.commit({ projectId: await project(), requestId: `og-game-media:${randomUUID()}`, puts: [{ path, body: new Uint8Array(body), contentType }] });
    },
    async read(gameId, name) {
      try {
        const result = await client.read({ projectId: await project(), path: gameMediaPath(gameId, name) });
        return result.status === 'ok' ? Buffer.from(result.body) : null;
      } catch (error) {
        if (error instanceof loadShelfSdk().ShelfError && error.code === 'not_found') return null;
        throw error;
      }
    },
    async remove(gameId) {
      const id = await project();
      const files = await listShelfFiles(client, id, undefined, undefined, `${gameId}/`);
      if (!files.length) return;
      await client.commit({ projectId: id, requestId: `og-game-media-remove:${randomUUID()}`, deletes: files.map(file => file.path) });
    },
  };
}
