import { and, eq, sql } from 'drizzle-orm';
import type { Database, DbExecutor } from '../db/client.ts';
import { gameWebPublications as table } from '../db/schema/index.ts';

export type GamePublication = typeof table.$inferSelect;
export interface GamePublicationStore {
  byGame(id: string): Promise<GamePublication | null>;
  bySlug(slug: string): Promise<GamePublication | null>;
  mutate(id: string, update: (previous: GamePublication | null) => Promise<GamePublication>): Promise<GamePublication>;
}

export function pgGamePublications(db: Database, targetKind: 'game' | 'motion' = 'game'): GamePublicationStore {
  const byGame = async (tx: DbExecutor, id: string) =>
    (await tx.select().from(table).where(and(eq(table.gameId, id), eq(table.targetKind, targetKind))))[0] ?? null;
  return {
    byGame: id => byGame(db, id),
    async bySlug(slug) {
      return (await db.select().from(table).where(and(eq(table.slug, slug), eq(table.targetKind, targetKind))))[0] ?? null;
    },
    mutate: (id, update) => db.transaction(async tx => {
      // Serialize first publication as well as updates, stop, resume and link rotation.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${targetKind + '-share:' + id}, 0))`);
      const previous = await byGame(tx, id);
      const next = await update(previous);
      if (previous) await tx.update(table).set(next).where(eq(table.id, previous.id));
      else await tx.insert(table).values(next);
      return next;
    }),
  };
}
