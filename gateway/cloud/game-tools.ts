/**
 * Game tools for the cloud Pilot Agent (OPEND-6188).
 *
 * In the cloud a game's files live in Shelf, and the Agent writes them in its Pilot sandbox. Before each MCP call
 * Pilot commits the sandbox to a new Shelf revision and names it in `X-Shelf-Revision`; the tools here run against
 * exactly that revision:
 *
 * - `get` reads the revision from Shelf.
 * - `validate`, `compliance_audit` and `publish` copy the revision into a temporary snapshot laid out like a
 *   local workspace (`<tmp>/games/<id>/`, with the game's metadata) and run the same game-projects operations the
 *   local MCP uses against it. The snapshot is removed afterwards.
 * - `capture_cover` takes no screenshot (OPEND-6125): the Agent screenshots the game with its sandbox browser and
 *   saves `assets/cover.png`, which Pilot's commit puts in the revision. The tool checks the file is there and not blank, and points
 *   the game's cover at it.
 * - `set_status` and `update_meta` change the game record through the local MCP code path.
 *
 * Reading files, simulating logic and playtesting are not offered here (OPEND-6301): the Agent reads `/workspace`
 * and plays the game in its own sandbox.
 */
import { shelfGameTuning } from './shelf/game-tuning.ts';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PilotTurnClaims } from '../../src/auth/pilot-turn-token.ts';
import { GameBundleFiles, type GameFileLocation } from '../../src/services/game-bundle-files.ts';
import { analyzePngFrame, copyGameRevision, dispatchGameTool, GameError, gameProjectsFor, type GameProjects, type GameRevisionCopy } from '../../game-projects.ts';
import { isCloudDataOwner, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { WorkspaceStore } from '../../workspace.ts';
import { superAgentConversations } from '../super-agent.ts';
import { loadShelfSdk, type ShelfClient } from './shelf/client.ts';

export const CLOUD_GAME_TOOL_NAMES = [
  'openmotion_game_get',
  'openmotion_game_search_game_props',
  'openmotion_game_import_game_prop',
  'openmotion_game_tune',
  'openmotion_game_customize',
  'openmotion_game_validate',
  'openmotion_game_compliance_audit',
  'openmotion_game_capture_cover',
  'openmotion_game_set_status',
  'openmotion_game_update_meta',
  'openmotion_game_publish',
] as const;

export type CloudGameToolCall = { name: string; args: Record<string, unknown>; revision: string };

export type CloudGameToolsOptions = {
  /** The owner's workspace store, the one the cloud bridge serves their requests from. */
  storeFor(owner: CloudDataOwner): Promise<WorkspaceStore>;
  shelf: ShelfClient | undefined;
  /** How long Shelf may wait for the named revision to become visible. */
  revisionWaitMs?: number;
  /** Where revision snapshots are created; the system temporary directory by default. */
  tmpDir?: string;
};

export type CloudGameTools = {
  isPilotTurnActive(claims: PilotTurnClaims): Promise<boolean>;
  callGameTool(claims: PilotTurnClaims, call: CloudGameToolCall): Promise<unknown>;
};

/** Pilot commits before each call, so the revision is normally visible at once; this bounds replication lag. */
export const DEFAULT_REVISION_WAIT_MS = 10_000;
/** The same bounds game exports use. */
const MAX_SNAPSHOT_FILES = 5000;
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
/** Where the Agent saves the cover it screenshots in its sandbox; the same path the local capture writes. */
const COVER_PATH = 'assets/cover.png';

const fail = (message: string, status: number, code: string) => new GameError(message, status, code, false);

function revisionUnavailable(revision: string) {
  return fail(`Shelf revision ${revision} is not available yet; retry the call.`, 503, 'shelf_revision_unavailable');
}

/** Maps a Shelf failure while pinning or listing a revision: a missing or unreachable revision is retryable. */
function shelfFailure(error: unknown, revision: string): unknown {
  const { ShelfError } = loadShelfSdk();
  if (!(error instanceof ShelfError)) return error;
  if (error.code === 'not_found' || error.code === 'unavailable' || error.code === 'conflict') return revisionUnavailable(revision);
  return fail(`Shelf request failed (${error.code})`, 502, 'shelf_error');
}

export function createCloudGameTools(options: CloudGameToolsOptions): CloudGameTools {
  const { storeFor, shelf } = options;
  const waitMs = options.revisionWaitMs ?? DEFAULT_REVISION_WAIT_MS;
  // Shelf-bound games only: the data directory argument is used for games kept on disk, never here.
  const bundles = shelf ? new GameBundleFiles(tmpdir(), shelf) : undefined;

  const ownerOf = (claims: PilotTurnClaims) => ({ workspaceId: claims.workspaceId, userId: claims.userId });

  /** Waits until Shelf shows `revision` for the game and returns the game's Shelf project. */
  async function pinRevision(games: GameProjects, gameId: string, revision: string): Promise<string> {
    if (typeof revision !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(revision)) {
      throw fail('A valid Shelf revision is required', 400, 'invalid_revision');
    }
    const projectId = await games.getShelfBinding(gameId);
    if (!projectId) throw fail('This game has no Shelf project, so its files cannot be read at a revision', 409, 'game_not_on_shelf');
    if (!shelf) throw fail('Shelf storage is not configured', 503, 'shelf_unavailable');
    try {
      const visible = await shelf.getRevision({ projectId, atLeast: revision, waitMs });
      // Revisions are opaque: when Shelf answers with another one, confirm the requested revision can be read.
      if (visible.revision !== revision) await shelf.list({ projectId, revision, limit: 1 });
    } catch (error) {
      throw shelfFailure(error, revision);
    }
    return projectId;
  }

  async function listRevision(location: GameFileLocation, revision: string) {
    try {
      return await bundles!.list(location, revision);
    } catch (error) {
      throw shelfFailure(error, revision);
    }
  }

  /** Copies the revision and the game's metadata into a temporary workspace the game-projects operations can use. */
  async function materialize(games: GameProjects, location: GameFileLocation, revision: string): Promise<GameRevisionCopy> {
    const metadata = await games.readMetadata(location.id);
    const files = await listRevision(location, revision);
    if (files.length > MAX_SNAPSHOT_FILES) throw fail('Too many game files', 413, 'GAME_TOO_LARGE');
    if (files.reduce((sum, file) => sum + file.bytes, 0) > MAX_SNAPSHOT_BYTES) throw fail('Game files exceed 64 MiB', 413, 'GAME_TOO_LARGE');
    return copyGameRevision({
      gameId: location.id, metadata, files, runtimeRoot: games.runtimeRoot, tmpDir: options.tmpDir,
      read: async relative => {
        try { return await bundles!.read(location, relative, revision); }
        catch (error) { throw shelfFailure(error, revision); }
      },
    });
  }

  /** Points the game's cover at the screenshot the Agent saved in this revision. */
  async function captureCover(games: GameProjects, location: GameFileLocation, revision: string) {
    let saved;
    try {
      saved = await shelf!.stat({ projectId: location.shelfProjectId, path: COVER_PATH, revision });
    } catch (error) {
      throw shelfFailure(error, revision);
    }
    if (!saved) {
      throw fail(`No ${COVER_PATH} in this revision. Screenshot the running game in your sandbox browser and save it to /workspace/${COVER_PATH} first.`, 404, 'GAME_COVER_NOT_FOUND');
    }
    let bytes: Buffer;
    try {
      bytes = await bundles!.read(location, COVER_PATH, revision);
    } catch (error) {
      throw shelfFailure(error, revision);
    }
    // A screenshot taken before the game paints is one flat color; the server-side capture rejected those too.
    const frame = analyzePngFrame(bytes);
    if (frame?.isBlank) {
      throw fail(`${COVER_PATH} is blank/monochrome (${(frame.dominantRatio * 100).toFixed(2)}% uniform ${frame.dominantColor}). Wait until the game has drawn its scene, then screenshot it again.`, 422, 'GAME_BLANK_SCREEN');
    }
    try {
      // updateMeta reads the cover from Shelf and accepts only an image of cover size, as it does for local covers.
      return { game: await games.updateMeta(location.id, { cover: COVER_PATH }), cover: COVER_PATH };
    } catch (error) {
      if (error instanceof GameError && error.status === 400 && !error.code) throw fail(error.message, 400, 'GAME_COVER_INVALID');
      throw error;
    }
  }

  return {
    async isPilotTurnActive(claims) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) return false;
      const store = await storeFor(owner);
      let chat;
      try {
        chat = await superAgentConversations(store).get(claims.chatId);
      } catch (error) {
        if ((error as Error).message === 'CONVERSATION_NOT_FOUND') return false;
        throw error;
      }
      const input = chat.remote?.activeInput;
      return Boolean(input && !input.stopRequested && input.requestId === claims.turnId
        && chat.remote?.session?.gameId === claims.gameId);
    },

    async callGameTool(claims, call) {
      const owner = ownerOf(claims);
      if (!isCloudDataOwner(owner)) throw fail('Invalid workspace', 400, 'INVALID_WORKSPACE');
      if (!(CLOUD_GAME_TOOL_NAMES as readonly string[]).includes(call.name)) throw fail(`Unknown game tool: ${call.name}`, 404, 'unknown_tool');
      const store = await storeFor(owner);
      const games = gameProjectsFor(store.directory);
      const gameId = claims.gameId;
      if (!gameId) throw fail('This conversation has no game.', 404, 'unknown_tool');
      const args = { ...call.args, id: gameId };
      const tool = call.name.replace(/^openmotion_game_/, '');

      // Changes to the game record need no files: they take the local MCP code path.
      if (tool === 'set_status' || tool === 'update_meta') return dispatchGameTool(call.name, args, store.directory);

      const revision = call.revision;
      const projectId = await pinRevision(games, gameId, revision);
      const location: GameFileLocation = { id: gameId, workspaceId: owner.workspaceId, ownerUserId: owner.userId, shelfProjectId: projectId };
      if (tool === 'search_game_props') {
        const { searchGameProps } = await import('../game-prop-catalog.ts');
        return { ...await searchGameProps(call.args.query), revision };
      }
      if (tool === 'import_game_prop') return games.importBuiltInProp(gameId, call.args.catalogId, call.args.palette, revision);
      if (tool === 'customize') {
        if (call.args.subAction === 'get') {
          const card = await games.getRemixState(gameId);
          if (card.shelfRevision !== revision) throw fail('The game has changed since this turn committed.', 409, 'revision_conflict');
          return card;
        }
        if (call.args.subAction !== 'save' || call.args.shelfRevision !== revision) {
          throw fail('Save requires the current Shelf revision.', 409, 'revision_conflict');
        }
        return games.updateRemixState(gameId, call.args.customization, revision);
      }
      if (tool === 'tune') {
        const tuning = await shelfGameTuning(games, shelf!, projectId, revision);
        if (call.args.action === 'commit' && !call.args.patch) throw fail('Supply the tuning patch to commit', 400, 'invalid_patch');
        return tuning.toolAction({ ...args, expectedRevision: revision } as Parameters<typeof tuning.toolAction>[0]);
      }
      if (tool === 'get') {
        const files = await listRevision(location, revision);
        return { ...await games.get(gameId), hasLogicModule: files.some(file => file.path === 'logic.js'), files, revision };
      }
      if (tool === 'capture_cover') return { ...await captureCover(games, location, revision), revision };

      const snapshot = await materialize(games, location, revision);
      try {
        switch (tool) {
          case 'compliance_audit': return { ...await snapshot.service.complianceAuditReport(gameId, args as Parameters<GameProjects['complianceAuditReport']>[1]), revision };
          case 'validate': return { ...await snapshot.service.validate(gameId), revision };
          default: return { ...await games.publish(gameId, snapshot.service), revision };
        }
      } finally {
        await snapshot.dispose();
      }
    },
  };
}
