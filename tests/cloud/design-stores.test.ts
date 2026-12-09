import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { DesignVersion } from '../../shared/design-project.ts';
import { createPgDesignRecords } from '../../src/services/design-stores.ts';

const version = (id: string, number: number): DesignVersion => ({
  id, number, createdAt: number, source: 'manual', summary: `v${number}`, files: [], revision: String(number),
} as unknown as DesignVersion);

test('PostgreSQL design records: projects and versions per person, receipts and one change at a time',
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
      // Two replicas share the database.
      const a = createPgDesignRecords(handle.db).forOwner(owner);
      const b = createPgDesignRecords(handle.db).forOwner(owner);
      const theirs = createPgDesignRecords(handle.db).forOwner(other);

      const id = randomUUID();
      const record = { id, title: 'Deck', scenario: 'deck', entry: 'index.html', templateId: null, designSystemId: null, source: 'blank', createdAt: 1, updatedAt: 1, trashedAt: null, shelfProjectId: 'shelf-1' };
      await a.save(record as never);
      assert.deepEqual(await b.read(id), record);
      assert.deepEqual((await b.list()).map(p => p.id), [id]);
      assert.deepEqual(await theirs.list(), [], 'projects are per person');
      await b.save({ ...record, title: 'Renamed' } as never);
      assert.equal((await a.read(id))?.title, 'Renamed');

      await a.addVersion(id, version('v1', 1));
      await b.addVersion(id, version('v2', 2));
      assert.deepEqual(await a.versions(id), { currentVersionId: 'v2', versions: [version('v1', 1), version('v2', 2)] });
      await a.setCurrentVersion(id, 'v1');
      assert.equal((await b.versions(id)).currentVersionId, 'v1');

      const key = 'k'.repeat(64);
      assert.equal(await a.readReceipt(key), null);
      await a.writeReceipt(key, { inputHash: 'h'.repeat(64), result: { ok: 1 } });
      await b.writeReceipt(key, { inputHash: 'x'.repeat(64), result: { ok: 2 } });
      assert.deepEqual(await b.readReceipt(key), { inputHash: 'h'.repeat(64), result: { ok: 1 } }, 'the first receipt wins');
      assert.equal(await theirs.readReceipt(key), null, 'receipts are per person');

      // A person's changes run one at a time across replicas; another person's do not wait.
      const order: string[] = [];
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const first = a.withLock(async () => { order.push('a-start'); await held; order.push('a-end'); });
      await new Promise(resolve => setTimeout(resolve, 50));
      const second = b.withLock(async () => { order.push('b'); });
      await theirs.withLock(async () => { order.push('theirs'); });
      release();
      await Promise.all([first, second]);
      assert.deepEqual(order, ['a-start', 'theirs', 'a-end', 'b']);

      // A record write lands even when a later step of the same change fails, as a desktop file write does, so a
      // Shelf commit that already succeeded is never left without its record.
      const landed = { ...record, id: randomUUID() };
      await assert.rejects(a.withLock(async () => { await a.save(landed as never); throw new Error('a later step failed'); }), /later step/);
      assert.equal((await b.read(landed.id))?.id, landed.id);
      await a.remove(landed.id);

      await a.remove(id);
      assert.equal(await b.read(id), null);
      assert.deepEqual((await b.versions(id)).versions, [], 'versions go with the project');
    } finally {
      await pool.query('DELETE FROM workspaces WHERE id=$1', [owner.workspaceId]);
      await pool.query('DELETE FROM users WHERE id = ANY($1)', [[owner.userId, other.userId]]);
      await handle.close();
    }
  });

test('PostgreSQL design records: changes by as many people as the pool has connections each hold one',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    // A change that held a second connection for its queries would wait here until the pool timed out.
    const handle = createDbHandle({ connectionString, max: 2, connectionTimeoutMs: 2_000 });
    const workspaceId = randomUUID();
    const users = [randomUUID(), randomUUID()];
    try {
      for (const user of users) {
        await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [user, user]);
      }
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [workspaceId, workspaceId, users[0]]);
      const records = createPgDesignRecords(handle.db);
      let inside = 0;
      const bothInside = new Promise<void>((resolve, reject) => {
        const started = Date.now();
        const check = setInterval(() => {
          if (inside === users.length) { clearInterval(check); resolve(); }
          else if (Date.now() - started > 5_000) { clearInterval(check); reject(new Error('the changes did not run side by side')); }
        }, 10);
      });
      const ids = await Promise.all(users.map(userId => {
        const store = records.forOwner({ workspaceId, userId });
        return store.withLock(async () => {
          inside++;
          await bothInside;
          const id = randomUUID();
          await store.save({ id, title: 'Deck', scenario: 'deck', entry: 'index.html', templateId: null, designSystemId: null, source: 'blank', createdAt: 1, updatedAt: 1, trashedAt: null } as never);
          return (await store.read(id))?.id;
        });
      }));
      assert.equal(ids.every(Boolean), true);
    } finally {
      await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]).catch(() => {});
      await handle.pool.query('DELETE FROM users WHERE id = ANY($1)', [users]).catch(() => {});
      await handle.close();
    }
  });
