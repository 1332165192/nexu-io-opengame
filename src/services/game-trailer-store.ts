import { hostname } from 'node:os';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { JobState } from '../contracts/jobs.ts';
import type { GameTrailerStore, GameTrailerStoresByOwner, StoredGameTrailer } from '../contracts/game-media.ts';
import type { GameOwner } from '../contracts/game-store.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import { jsonbText } from './agent-conversations.ts';

/** How often a replica marks the trailers it is running as worked on. */
export const TRAILER_HEARTBEAT_MS = 30_000;
/** An unfinished trailer nobody marked for this long was left by a replica that stopped. */
export const TRAILER_STALE_MS = 4 * TRAILER_HEARTBEAT_MS;

const KIND = 'game_trailer';
const jsonb = (value: unknown): SQL => sql`${jsonbText(value)}::jsonb`;

function jobState(status: StoredGameTrailer['status']): JobState {
  return status === 'ready' ? 'completed' : status === 'failed' ? 'failed' : 'running';
}

/**
 * Keeps trailer progress in the `jobs` table (kind `game_trailer`, OPEND-6399), one row per run, so every API replica
 * shows the same trailer and finds one left by a replica that stopped. The run ID is the row's request ID; the record
 * the studio reads is its result. A running replica renews the row's `updated_at`; without that renewal the run is
 * reported as interrupted.
 */
export function createPgGameTrailerStores(db: Database, options: { workerId?: string; now?: () => Date } = {}): GameTrailerStoresByOwner {
  const workerId = options.workerId ?? `${hostname()}:${process.pid}`;
  const now = options.now ?? (() => new Date());
  return {
    forOwner(owner: GameOwner): GameTrailerStore {
      const gameRows = (gameId: string): SQL => and(
        eq(jobs.workspaceId, owner.workspaceId),
        eq(jobs.kind, KIND),
        sql`${jobs.inputPayload}->>'userId' = ${owner.userId}`,
        sql`${jobs.inputPayload}->>'gameId' = ${gameId}`,
      )!;
      const runRow = (gameId: string, runId: string): SQL => and(gameRows(gameId), eq(jobs.requestId, runId))!;
      const latest = async (gameId: string) => {
        const [row] = await db
          .select({ result: jobs.resultJson, updatedAt: jobs.updatedAt })
          .from(jobs)
          .where(gameRows(gameId))
          .orderBy(desc(jobs.createdAt))
          .limit(1);
        return row;
      };
      return {
        async read(gameId) {
          return ((await latest(gameId))?.result as StoredGameTrailer | null | undefined) ?? null;
        },
        async save(gameId, trailer) {
          const at = now();
          const fields = {
            state: jobState(trailer.status),
            stage: trailer.status,
            progress: Math.min(100, Math.max(0, trailer.progress ?? 0)),
            errorMessage: trailer.error ?? null,
            updatedAt: at,
            ...(trailer.status === 'ready' || trailer.status === 'failed' ? { terminalAt: at } : {}),
          };
          const updated = await db
            .update(jobs)
            .set(asUpdate(jobs, { ...fields, resultJson: jsonb(trailer) }))
            .where(runRow(gameId, trailer.runId))
            .returning({ id: jobs.id });
          if (updated.length) return;
          await db.insert(jobs).values(asInsert(jobs, {
            ...fields,
            workspaceId: owner.workspaceId,
            kind: KIND,
            requestId: trailer.runId,
            workerId,
            inputPayload: jsonb({ userId: owner.userId, gameId }),
            resultJson: jsonb(trailer),
            startedAt: at,
          }));
        },
        async ownerAlive(gameId, trailer) {
          const row = await latest(gameId);
          const record = row?.result as StoredGameTrailer | null | undefined;
          if (!row || record?.runId !== trailer.runId) return false;
          return now().getTime() - row.updatedAt.getTime() < TRAILER_STALE_MS;
        },
        keepAlive(gameId, runId) {
          const timer = setInterval(() => {
            void db
              .update(jobs)
              .set(asUpdate(jobs, { updatedAt: now() }))
              .where(and(runRow(gameId, runId), eq(jobs.state, 'running')))
              .catch(error => console.warn('[game-trailers] Could not renew a running trailer', { error: (error as Error)?.message }));
          }, TRAILER_HEARTBEAT_MS);
          timer.unref();
          return () => clearInterval(timer);
        },
        async remove(gameId) {
          await db.delete(jobs).where(gameRows(gameId));
        },
      };
    },
  };
}
