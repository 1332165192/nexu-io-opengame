import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import type { Database, DbExecutor } from '../db/client.ts';

/**
 * Advisory locks held across work that also reads and writes PostgreSQL (OPEND-6399, OPEND-6489). The holder keeps
 * the lock, and its transaction's connection, until the work ends; the work's queries made through `executor()` use
 * that connection, so it holds no second one across slower calls such as Shelf. A request that finds the lock taken
 * gives its connection back while it waits.
 */
export function heldAdvisoryLocks(pool: Database, timing: { waitMs: number; retryMs: number }) {
  const holding = new AsyncLocalStorage<{ tx: DbExecutor; open: boolean }>();
  return {
    executor(): DbExecutor {
      const held = holding.getStore();
      return held?.open ? held.tx : pool;
    },
    async withLock<T>(lock: string, work: () => Promise<T>, timeoutMessage: string): Promise<T> {
      const deadline = Date.now() + timing.waitMs;
      for (;;) {
        const done = await pool.transaction(async tx => {
          const { rows } = await tx.execute<{ acquired: boolean }>(
            sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${lock}, 0)) AS acquired`,
          );
          if (!rows[0]?.acquired) return undefined;
          const held = { tx, open: true };
          try {
            return { result: await holding.run(held, work) };
          } finally {
            // Anything the work left running uses the pool after the transaction ends.
            held.open = false;
          }
        });
        if (done) return done.result;
        if (Date.now() >= deadline) throw Object.assign(new Error(timeoutMessage), { code: 'PROCESS_LOCK_TIMEOUT' });
        await new Promise(resolve => setTimeout(resolve, timing.retryMs));
      }
    },
  };
}
