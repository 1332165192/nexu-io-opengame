/**
 * Shelf SDK client for the cloud game files (OPEND-6092).
 *
 * In the cloud, a game's files (code and assets) live in one Shelf project. The OpenGame Server creates the
 * project when the game is created and reads it after each Agent turn and for play; the Agent sandbox writes
 * it. Game metadata (`game.json`) stays on the server data disk.
 *
 * Configuration:
 * - `SHELF_BASE_URL`: the Shelf HTTP address, e.g. `http://amr-shelf.od-test.svc.cluster.local:18220`. Without it
 *   no client is created and games keep their files on the server data disk, as before.
 * - `SHELF_SERVICE_TOKEN_FILE` or `SHELF_SERVICE_TOKEN`: the service token. During a rotation the value lists several
 *   tokens separated by commas (new first); the first one is sent. Shelf does not know users, so the server checks
 *   workspace ownership itself before every Shelf call.
 *
 * The variable names follow the Shelf integration guide, so the deployment configures them once for every caller.
 * The OpenGame api pod also needs the `od.powerformer.net/amr-client: "true"` label to pass Shelf's network policy.
 */
import { readFile } from 'node:fs/promises';
import { createShelfClient, ShelfError, type ShelfClient } from '@powerformer-internal/shelf-sdk';

import { gameServiceFetch } from './request-context.ts';

export type { ShelfClient };

/** The game page every Shelf project must contain at its root; play starts here. */
export const SHELF_GAME_ENTRY = 'index.html';

export function shelfAddress(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.SHELF_BASE_URL?.trim() || undefined;
}

/** The token to send: the first non-empty entry of a comma-separated list, so rotations need no code change. */
export function firstServiceToken(value: string | undefined): string | undefined {
  return value?.split(',').map(item => item.trim()).find(Boolean);
}

/** The `Authorization` header value for Shelf, read from the environment on every request. */
export function shelfAuthorization(env: NodeJS.ProcessEnv): () => Promise<string> {
  return async () => {
    const file = env.SHELF_SERVICE_TOKEN_FILE?.trim();
    const token = firstServiceToken(file ? await readFile(file, 'utf8') : env.SHELF_SERVICE_TOKEN);
    if (!token) throw new Error('Shelf service token is not configured (set SHELF_SERVICE_TOKEN_FILE or SHELF_SERVICE_TOKEN)');
    return `Bearer ${token}`;
  };
}

/** Creates a client from the environment, or returns null when no Shelf address is configured. */
export function createGameShelfClient(env: NodeJS.ProcessEnv = process.env): ShelfClient | null {
  const baseUrl = shelfAddress(env);
  if (!baseUrl) return null;
  return createShelfClient({ baseUrl, getAuthorization: shelfAuthorization(env), fetch: gameServiceFetch });
}

let shared: ShelfClient | null | undefined;

/** The process-wide client; created on first use. */
export function gameShelf(): ShelfClient | null {
  if (shared === undefined) shared = createGameShelfClient();
  return shared;
}

/** Replaces the process-wide client; tests pass a stand-in, `undefined` resets to the environment. */
export function setGameShelfForTesting(client: ShelfClient | null | undefined): void {
  shared = client;
}

/** The Shelf create request ID of a game: one project per game of one data directory, so a retried create never makes two. */
export function shelfProjectRequestId(ownerKey: string, gameId: string): string {
  return `og-game:${ownerKey}:${gameId}`;
}

export type ShelfFileEntry = { path: string; size: number; etag: string };

export function verifyShelfRevision(expected: string | undefined, actual: string): void {
  if (expected && expected !== actual) throw new ShelfError('unavailable', 'Shelf did not return the requested revision.');
}

/** Every file of a project, across list pages, sorted by path. */
export async function listShelfFiles(client: Pick<ShelfClient, 'list'>, projectId: string, signal?: AbortSignal, revision?: string, prefix?: string): Promise<ShelfFileEntry[]> {
  const files: ShelfFileEntry[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    signal?.throwIfAborted();
    const page = await client.list({ projectId, recursive: true, revision, ...(prefix ? { prefix } : {}), ...(cursor ? { cursor } : {}) });
    verifyShelfRevision(revision, page.revision);
    for (const entry of page.entries) {
      if (entry.kind === 'file') files.push({ path: entry.path, size: entry.size, etag: entry.etag });
    }
    revision ??= page.revision;
    cursor = page.nextCursor;
    if (cursor) {
      if (seen.has(cursor)) throw new ShelfError('unavailable', 'Shelf returned a repeated directory cursor.');
      seen.add(cursor);
    }
  } while (cursor);
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
