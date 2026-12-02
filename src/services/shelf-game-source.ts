/**
 * Play for workspace games whose files are in Shelf (OPEND-6092).
 *
 * In the cloud a game's metadata stays on the server data disk, in its creator's own directory
 * (`shared/cloud-data-dir.ts`, then `games/<id>/game.json`). Its Shelf project is verified against the
 * completed creation receipt in that same directory before any files are read.
 * This module gives the play engine the two things it asks of a project game: who the game belongs to
 * (`GameProjectReadPort`) and its files (`GamePlayContentSource`). A game is only found in the signed-in
 * person's own directory, so a teammate in the same workspace gets nothing.
 * Games without a Shelf project return nothing here, so the play engine falls back to the data-disk path.
 *
 * There are no file versions in this phase: play always reads the project's latest files, and the entry
 * revision is the game's `updatedAt`, which changes when a turn delivers.
 */
import { readFile } from 'node:fs/promises';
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
import { cloudDataDir, cloudDataKey, isCloudDataOwner, listCloudDataOwners, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';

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

type LocatedGame = { owner: CloudDataOwner; meta: StoredGameMeta; shelfProjectId: string };
type PlayOwnerOptions = { auth?: AuthContext | null; previewOwner?: CloudDataOwner };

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
  private readonly dataDir: string;
  private readonly shelf: Pick<ShelfClient, 'read'>;
  private readonly getShelfBinding: (owner: CloudDataOwner, gameId: string) => Promise<string | undefined>;
  /** Who created a game, with the IDs as the signed-in user's session spells them. */
  private readonly owners = new Map<string, CloudDataOwner>();

  constructor(options: { dataDir: string; shelf: Pick<ShelfClient, 'read'>; getShelfBinding: ShelfGameSource['getShelfBinding'] }) {
    this.dataDir = path.resolve(options.dataDir);
    this.shelf = options.shelf;
    this.getShelfBinding = options.getShelfBinding;
  }

  private async readMeta(owner: CloudDataOwner, gameId: string): Promise<StoredGameMeta | null> {
    try {
      return JSON.parse(await readFile(path.join(cloudDataDir(this.dataDir, owner), 'games', gameId, 'game.json'), 'utf8')) as StoredGameMeta;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return null;
      throw error;
    }
  }

  /** A Shelf-backed game in the given person's own directory, or null. */
  private async ownedBy(owner: CloudDataOwner, gameId: string): Promise<LocatedGame | null> {
    if (!GAME_ID.test(gameId) || !isCloudDataOwner(owner)) return null;
    const meta = await this.readMeta(owner, gameId);
    if (!meta?.shelfProjectId || (meta.source && meta.source !== 'mine')) return null;
    const identity = { workspaceId: owner.workspaceId, userId: owner.userId };
    const shelfProjectId = await this.getShelfBinding(identity, gameId);
    if (shelfProjectId !== meta.shelfProjectId) return null;
    this.owners.set(gameId, identity);
    return { owner: identity, meta, shelfProjectId };
  }

  private async locate(gameId: string, options?: PlayOwnerOptions): Promise<LocatedGame | null> {
    const owner = options?.previewOwner ?? options?.auth;
    if (owner) return this.ownedBy(owner, gameId);
    if (!GAME_ID.test(gameId)) return null;
    const known = this.owners.get(gameId);
    if (known) return this.ownedBy(known, gameId);
    const owners = (await listCloudDataOwners(this.dataDir)).sort((a, b) => cloudDataKey(a).localeCompare(cloudDataKey(b)));
    for (const owner of owners) {
      const found = await this.ownedBy(owner, gameId);
      if (found) return found;
    }
    return null;
  }

  private record(located: LocatedGame, gameId: string): GameProjectRecord {
    const { meta } = located;
    return {
      id: gameId,
      workspaceId: located.owner.workspaceId,
      ownerUserId: located.owner.userId,
      title: meta.title ?? '',
      description: meta.description ?? '',
      genre: meta.genre ?? 'casual',
      style: meta.style ?? null,
      status: meta.status ?? 'draft',
      cover: null,
      revision: revisionOf(meta),
      updatedAt: meta.updatedAt ?? '',
      shelfProjectId: located.shelfProjectId,
    };
  }

  async getProject(auth: AuthContext, gameId: string): Promise<GameProjectRecord | null> {
    const located = await this.ownedBy(auth, gameId);
    return located ? this.record(located, gameId) : null;
  }

  async searchProjects(): Promise<readonly GameProjectRecord[]> {
    // Searching games is outside this change (OPEND-6094); the play engine only needs single lookups.
    return [];
  }

  async resolveEntry(gameId: string, options?: PlayOwnerOptions): Promise<GamePlayEntryResolution | null> {
    const located = await this.locate(gameId, options);
    if (!located) return null;
    return {
      id: gameId,
      kind: 'project',
      revision: revisionOf(located.meta),
      workspaceId: located.owner.workspaceId,
      ownerUserId: located.owner.userId,
      ...(located.meta.title ? { title: located.meta.title } : {}),
      multiplayer: Boolean(located.meta.multiplayer),
      playableAd: Boolean(located.meta.playableAd),
    };
  }

  async readFile(gameId: string, relativePath: string, options?: PlayOwnerOptions): Promise<GamePlayResolvedFile | null> {
    const located = await this.locate(gameId, options);
    if (!located) return null;
    try {
      const result = await this.shelf.read({ projectId: located.shelfProjectId, path: relativePath });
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
