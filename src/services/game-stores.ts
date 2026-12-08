import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import {
  GAME_RECEIPT_CONFLICT,
  GAME_SAVE_CONFLICT,
  type GameOwner,
  type GameReceiptRecord,
  type GameStore,
  type GameStoresByOwner,
  type StoredGameRecord,
} from '../contracts/game-store.ts';
import type { Database, DbExecutor } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { workspaceGames } from '../db/schema/games.ts';
import { idempotencyReceipts } from '../db/schema/jobs.ts';
import { jsonbText } from './agent-conversations.ts';

/** How long a delivery waits for another replica delivering the same game, as the desktop's file lock does. */
const DELIVERY_LOCK_WAIT_MS = 30_000;
/** How often a waiting delivery tries the lock again; it holds no connection in between. */
const DELIVERY_LOCK_RETRY_MS = 250;

/** What a game's create or remix receipt keeps: the request's intent, then the attempt that completed it. */
interface ReceiptPayload {
  intent: GameReceiptRecord;
  completion?: GameReceiptRecord;
}

const jsonb = (value: unknown): SQL => sql`${jsonbText(value)}::jsonb`;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const conflict = () => Object.assign(new Error('requestId was already used for a different game'), { code: GAME_RECEIPT_CONFLICT });

/**
 * Keeps every person's game metadata in the `games` table and their create and remix receipts in
 * `idempotency_receipts` (OPEND-6399), so any API replica serves the same games. A completion and the game it
 * created are recorded in one transaction: a completed receipt whose game is missing means the game was deleted.
 * Game files are in Shelf, so the stage folders this store is given hold nothing it needs to keep.
 */
export function createPgGameStores(pool: Database): GameStoresByOwner {
  /**
   * The transaction holding a delivery lock, while `work` runs: the store's queries made for that work use its
   * connection, so a delivery takes one pool connection, not one more for each query (OPEND-6399).
   */
  const delivering = new AsyncLocalStorage<{ tx: DbExecutor; open: boolean }>();
  const executor = (): DbExecutor => {
    const held = delivering.getStore();
    return held?.open ? held.tx : pool;
  };
  return {
    forOwner(owner: GameOwner): GameStore {
      const gameRow = (gameId: string): SQL => and(
        eq(workspaceGames.workspaceId, owner.workspaceId),
        eq(workspaceGames.userId, owner.userId),
        eq(workspaceGames.gameId, gameId),
      )!;
      // Receipts are kept per workspace; the scope keeps each person's request keys apart.
      const scope = `og-game:${owner.userId}`;
      const receiptRow = (key: string): SQL => and(
        eq(idempotencyReceipts.workspaceId, owner.workspaceId),
        eq(idempotencyReceipts.scope, scope),
        eq(idempotencyReceipts.requestId, key),
      )!;
      const readReceipt = async (key: string) => {
        const [row] = await executor()
          .select({ payload: idempotencyReceipts.responsePayload })
          .from(idempotencyReceipts)
          .where(receiptRow(key));
        return row?.payload as unknown as ReceiptPayload | undefined;
      };
      /** The version each record this store read or saved was at. */
      const versions = new WeakMap<StoredGameRecord, number>();
      const read = async (gameId: string) => {
        const [row] = await executor()
          .select({ data: workspaceGames.data, version: workspaceGames.version })
          .from(workspaceGames)
          .where(gameRow(gameId));
        if (!row) return null;
        const game = { ...row.data, id: gameId } as StoredGameRecord;
        versions.set(game, row.version);
        return game;
      };
      const addGame = (game: StoredGameRecord) =>
        asInsert(workspaceGames, { ...owner, gameId: game.id, data: jsonb(game) });

      return {
        read,

        async ids() {
          const rows = await executor()
            .select({ gameId: workspaceGames.gameId })
            .from(workspaceGames)
            .where(and(eq(workspaceGames.workspaceId, owner.workspaceId), eq(workspaceGames.userId, owner.userId)))
            .orderBy(asc(workspaceGames.gameId));
          return rows.map(row => row.gameId);
        },

        async save(game, basis) {
          // Saving changes an existing game; a game deleted meanwhile stays deleted.
          const expected = basis && versions.get(basis);
          const [saved] = await executor()
            .update(workspaceGames)
            .set(asUpdate(workspaceGames, { data: jsonb(game), version: sql`${workspaceGames.version} + 1`, updatedAt: sql`now()` }))
            .where(expected === undefined ? gameRow(game.id) : and(gameRow(game.id), eq(workspaceGames.version, expected)))
            .returning({ version: workspaceGames.version });
          if (saved) {
            versions.set(game, saved.version);
            if (basis) versions.set(basis, saved.version);
            return;
          }
          if (expected !== undefined && await read(game.id)) {
            throw Object.assign(new Error(`Game ${game.id} was changed by another request`), { code: GAME_SAVE_CONFLICT });
          }
          throw Object.assign(new Error(`Game ${game.id} does not exist`), { code: 'ENOENT' });
        },

        async remove(gameId) {
          await executor().delete(workspaceGames).where(gameRow(gameId));
        },

        async readIntent(key) {
          return (await readReceipt(key))?.intent;
        },

        async installIntent(key, intent) {
          // A game receipt never expires: it is how a Shelf project is shown to belong to its game.
          await executor()
            .insert(idempotencyReceipts)
            .values(asInsert(idempotencyReceipts, {
              workspaceId: owner.workspaceId,
              scope,
              requestId: key,
              inputHash: sha256(intent.fingerprint),
              state: 'pending',
              responsePayload: jsonb({ intent } satisfies ReceiptPayload),
              expiresAt: sql`'infinity'::timestamptz`,
            }))
            .onConflictDoNothing();
          const recorded = (await readReceipt(key))?.intent;
          if (!recorded) throw new Error(`The receipt for game request ${key} is missing`);
          if (recorded.fingerprint !== intent.fingerprint) throw conflict();
          return recorded;
        },

        async readCompletion(key) {
          return (await readReceipt(key))?.completion;
        },

        async complete(key, completion, game) {
          return executor().transaction(async tx => {
            const [row] = await tx
              .select({ payload: idempotencyReceipts.responsePayload })
              .from(idempotencyReceipts)
              .where(receiptRow(key))
              .for('update');
            const payload = row?.payload as unknown as ReceiptPayload | undefined;
            if (!payload) throw new Error(`The receipt for game request ${key} is missing`);
            if (payload.completion) return payload.completion;
            await tx
              .update(idempotencyReceipts)
              .set(asUpdate(idempotencyReceipts, {
                state: 'completed',
                responsePayload: jsonb({ intent: payload.intent, completion } satisfies ReceiptPayload),
                updatedAt: sql`now()`,
              }))
              .where(receiptRow(key));
            // A game already kept under this ID stays, as an existing game folder does on the desktop.
            await tx.insert(workspaceGames).values(addGame(game)).onConflictDoNothing();
            return completion;
          });
        },

        // The game was recorded with its completion, so it is available already; missing means deleted since.
        settle: (_key, completion) => read(completion.gameId),

        async place(game) {
          await executor().insert(workspaceGames).values(addGame(game));
        },

        async withDeliveryLock(gameId, work) {
          // The holder keeps the lock, and its transaction's connection, until `work` ends; it blocks only deliveries
          // of this game. The work's game reads and saves use that connection too, so it holds no second one across
          // its Shelf calls. A delivery that finds the lock taken gives its connection back while it waits.
          const lock = `og-game-delivery:${owner.workspaceId}:${owner.userId}:${gameId}`;
          const deadline = Date.now() + DELIVERY_LOCK_WAIT_MS;
          for (;;) {
            const done = await pool.transaction(async tx => {
              const { rows } = await tx.execute<{ acquired: boolean }>(
                sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${lock}, 0)) AS acquired`,
              );
              if (!rows[0]?.acquired) return undefined;
              const held = { tx, open: true };
              try {
                return { result: await delivering.run(held, work) };
              } finally {
                // Anything the work left running uses the pool after the transaction ends.
                held.open = false;
              }
            });
            if (done) return done.result;
            if (Date.now() >= deadline) {
              throw Object.assign(new Error(`Timed out waiting for another delivery of game ${gameId}`), { code: 'PROCESS_LOCK_TIMEOUT' });
            }
            await new Promise(resolve => setTimeout(resolve, DELIVERY_LOCK_RETRY_MS));
          }
        },
      };
    },

    async ownersOf(gameId) {
      const rows = await executor()
        .select({ workspaceId: workspaceGames.workspaceId, userId: workspaceGames.userId })
        .from(workspaceGames)
        .where(eq(workspaceGames.gameId, gameId))
        .orderBy(asc(workspaceGames.workspaceId), asc(workspaceGames.userId));
      return rows;
    },
  };
}
