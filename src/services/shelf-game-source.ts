/**
 * Play for workspace games whose files are in Shelf (OPEND-6092).
 *
 * In the cloud a game's metadata stays on the server data disk (`<APP_DATA_DIR>/ws/<workspace>/games/<id>/game.json`)
 * and its files are in the Shelf project named there. This module gives the play engine the two things it asks
 * of a project game: who the game belongs to (`GameProjectReadPort`) and its files (`GamePlayContentSource`).
 * Games without a Shelf project return nothing here, so the play engine falls back to the data-disk path.
 *
 * There are no file versions in this phase: play always reads the project's latest files, and the entry
 * revision is the game's `updatedAt`, which changes when a turn delivers.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AuthContext } from '../contracts/auth.ts';
import { gameMimeForPath } from './game-play-service.ts';
import type {
  GamePlayContentSource,
  GamePlayEntryResolution,
  GamePlayResolvedFile,
  GameProjectReadPort,
  GameProjectRecord,
} from './game-ports.ts';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';

/** The game metadata fields play needs; the rest of `game.json` is not read here. */
type StoredGameMeta = {
  id?: string;
  title?: string;
  description?: string;
  genre?: GameProjectRecord['genre'];
  style?: GameProjectRecord['style'];
  status?: GameProjectRecord['status'];
  updatedAt?: string;
  multiplayer?: boolean;
  playableAd?: boolean;
  source?: string;
  shelfProjectId?: string;
};

type LocatedGame = { workspaceId: string; meta: StoredGameMeta & { shelfProjectId: string } };

const GAME_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/;

function revisionOf(meta: StoredGameMeta): string {
  return (meta.updatedAt ?? 'v1').replace(/[^a-zA-Z0-9_.:-]/g, '-');
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

export class ShelfGameSource implements GamePlayContentSource, GameProjectReadPort {
  readonly kind = 'project' as const;
  private readonly workspacesRoot: string;
  private readonly shelf: Pick<ShelfClient, 'read'>;
  private readonly getShelfBinding: (workspaceId: string, gameId: string) => Promise<string | undefined>;
  /** Which workspace a game belongs to, with the workspace ID as the signed-in user's session spells it. */
  private readonly owners = new Map<string, string>();

  constructor(options: { dataDir: string; shelf: Pick<ShelfClient, 'read'>; getShelfBinding: ShelfGameSource['getShelfBinding'] }) {
    this.workspacesRoot = path.join(path.resolve(options.dataDir), 'ws');
    this.shelf = options.shelf;
    this.getShelfBinding = options.getShelfBinding;
  }

  private async readMeta(workspaceKey: string, gameId: string): Promise<StoredGameMeta | null> {
    try {
      return JSON.parse(await readFile(path.join(this.workspacesRoot, workspaceKey, 'games', gameId, 'game.json'), 'utf8')) as StoredGameMeta;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return null;
      throw error;
    }
  }

  /** A Shelf-backed workspace game in the given workspace, or null. */
  private async inWorkspace(workspaceId: string, gameId: string): Promise<LocatedGame | null> {
    if (!GAME_ID.test(gameId)) return null;
    const meta = await this.readMeta(workspaceId.toLowerCase(), gameId);
    if (!meta?.shelfProjectId || (meta.source && meta.source !== 'mine')) return null;
    if (await this.getShelfBinding(workspaceId, gameId) !== meta.shelfProjectId) return null;
    this.owners.set(gameId, workspaceId);
    return { workspaceId, meta: meta as LocatedGame['meta'] };
  }

  /** Finds a game's workspace without a signed-in user (play requests on the isolated preview origin). */
  private async locate(gameId: string): Promise<LocatedGame | null> {
    if (!GAME_ID.test(gameId)) return null;
    const known = this.owners.get(gameId);
    if (known) return this.inWorkspace(known, gameId);
    const workspaces = await readdir(this.workspacesRoot).catch(() => [] as string[]);
    for (const key of workspaces) {
      const found = await this.inWorkspace(key, gameId);
      if (found) return found;
    }
    return null;
  }

  private record(located: LocatedGame, gameId: string): GameProjectRecord {
    const { meta } = located;
    return {
      id: gameId,
      workspaceId: located.workspaceId,
      // Game metadata has no creator yet; drafts are visible to the whole workspace.
      ownerUserId: '',
      title: meta.title ?? '',
      description: meta.description ?? '',
      genre: meta.genre ?? 'casual',
      style: meta.style ?? null,
      status: meta.status ?? 'draft',
      cover: null,
      revision: revisionOf(meta),
      updatedAt: meta.updatedAt ?? '',
      shelfProjectId: meta.shelfProjectId,
    };
  }

  async getProject(auth: AuthContext, gameId: string): Promise<GameProjectRecord | null> {
    const located = await this.inWorkspace(auth.workspaceId, gameId);
    return located ? this.record(located, gameId) : null;
  }

  async searchProjects(): Promise<readonly GameProjectRecord[]> {
    // Searching games is outside this change (OPEND-6094); the play engine only needs single lookups.
    return [];
  }

  async resolveEntry(gameId: string, options?: { auth?: AuthContext | null }): Promise<GamePlayEntryResolution | null> {
    const located = options?.auth ? await this.inWorkspace(options.auth.workspaceId, gameId) : await this.locate(gameId);
    if (!located) return null;
    return {
      id: gameId,
      kind: 'project',
      revision: revisionOf(located.meta),
      workspaceId: located.workspaceId,
      ownerUserId: '',
      ...(located.meta.title ? { title: located.meta.title } : {}),
      multiplayer: Boolean(located.meta.multiplayer),
      playableAd: Boolean(located.meta.playableAd),
    };
  }

  async readFile(gameId: string, relativePath: string, options?: { auth?: AuthContext | null }): Promise<GamePlayResolvedFile | null> {
    const located = options?.auth ? await this.inWorkspace(options.auth.workspaceId, gameId) : await this.locate(gameId);
    if (!located) return null;
    try {
      const result = await this.shelf.read({ projectId: located.meta.shelfProjectId, path: relativePath });
      if (result.status !== 'ok') return null;
      return {
        path: relativePath,
        data: Buffer.from(result.body),
        mime: gameMimeForPath(relativePath) === 'application/octet-stream' && result.contentType
          ? result.contentType
          : gameMimeForPath(relativePath),
        etag: result.etag,
        revision: revisionOf(located.meta),
      };
    } catch (error) {
      if (errorCode(error) === 'not_found' || errorCode(error) === 'invalid_path') return null;
      throw error;
    }
  }
}
