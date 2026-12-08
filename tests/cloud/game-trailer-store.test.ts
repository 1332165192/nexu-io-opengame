import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPgGameTrailerStores, TRAILER_STALE_MS } from '../../src/services/game-trailer-store.ts';

test('PostgreSQL trailer store: one trailer per game and person, seen by every replica, interrupted once nobody renews it',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    const other = { workspaceId: owner.workspaceId, userId: randomUUID() };
    const { pool } = handle;
    try {
      for (const user of [owner.userId, other.userId]) {
        await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [user, user]);
      }
      await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [owner.workspaceId, owner.workspaceId, owner.userId]);
      let clock = new Date('2026-12-08T00:00:00Z');
      const now = () => clock;
      // Two replicas share the database.
      const a = createPgGameTrailerStores(handle.db, { workerId: 'a', now }).forOwner(owner);
      const b = createPgGameTrailerStores(handle.db, { workerId: 'b', now }).forOwner(owner);
      const theirs = createPgGameTrailerStores(handle.db, { now }).forOwner(other);
      const gameId = randomUUID();

      assert.equal(await b.read(gameId), null);
      const run = { runId: randomUUID(), status: 'recording' as const, progress: 0, clips: [], updatedAt: clock.toISOString() };
      await a.save(gameId, run);
      assert.deepEqual(await b.read(gameId), run, 'another replica sees the running trailer');
      assert.equal(await theirs.read(gameId), null, 'trailers are kept per person');
      assert.equal(await b.ownerAlive(gameId, run), true);

      // Progress updates the same row; a later run replaces it as the game's trailer.
      await a.save(gameId, { ...run, status: 'rendering', progress: 0.7 });
      const [row] = (await pool.query(
        `SELECT kind, state, stage, progress, worker_id FROM jobs WHERE request_id=$1`, [run.runId])).rows;
      assert.deepEqual(row, { kind: 'game_trailer', state: 'running', stage: 'rendering', progress: 0.7, worker_id: 'a' });

      // Without renewal the run counts as left by a replica that stopped; a renewal keeps it alive.
      clock = new Date(clock.getTime() + TRAILER_STALE_MS + 1);
      assert.equal(await b.ownerAlive(gameId, run), false);
      await a.save(gameId, { ...run, status: 'rendering', progress: 0.8 });
      assert.equal(await b.ownerAlive(gameId, run), true);
      assert.equal(await b.ownerAlive(gameId, { ...run, runId: 'another-run' }), false, 'only the latest run is alive');

      await a.save(gameId, { ...run, status: 'ready', progress: 1, videoUrl: '/v.mp4' });
      const [done] = (await pool.query(`SELECT state, terminal_at IS NOT NULL AS terminal FROM jobs WHERE request_id=$1`, [run.runId])).rows;
      assert.deepEqual(done, { state: 'completed', terminal: true });

      clock = new Date(clock.getTime() + 1000);
      const next = { runId: randomUUID(), status: 'recording' as const, progress: 0, clips: [], updatedAt: clock.toISOString() };
      await b.save(gameId, next);
      assert.equal((await a.read(gameId))?.runId, next.runId);

      // keepAlive returns a stop function; stopping it twice is harmless.
      const stop = a.keepAlive(gameId, next.runId);
      stop();
      stop();

      await theirs.save(gameId, { ...run, runId: randomUUID() });
      await a.remove(gameId);
      assert.equal(await b.read(gameId), null);
      assert.notEqual(await theirs.read(gameId), null, 'removing a game removes only that person\'s trailers');
      await theirs.remove(gameId);
    } finally {
      await handle.close();
    }
  });
