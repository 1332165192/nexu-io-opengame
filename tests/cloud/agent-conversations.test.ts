import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CHAT_SAVE_CONFLICT, CHAT_TURN_HELD_ELSEWHERE, type StoredChat } from '../../src/contracts/agent-conversations.ts';
import { createPgConversationStores } from '../../src/services/agent-conversations.ts';
import { createPgPilotTurnStores } from '../../src/services/agent-turns.ts';

const devConfig = { PILOT_GRANT_ENCRYPTION_KEY: undefined, AUTH_MODE: 'dev', ALLOW_INSECURE_DEV_AUTH: false, NODE_ENV: 'test' } as const;

const message = (id: string, text: string) => ({ id, role: 'assistant', text, createdAt: 1 });
const chatWith = (id: string, title: string, messages: StoredChat['messages']): StoredChat =>
  ({ id, title, state: 'idle', artifacts: [], createdAt: 1, updatedAt: 1, messages });

test('PostgreSQL conversation store: saves write only changed messages, versions stop lost updates, and a lost turn cannot save',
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
      const a = createPgConversationStores(handle.db, { holder: 'replica-a' }).forOwner(owner);
      const b = createPgConversationStores(handle.db, { holder: 'replica-b' }).forOwner(owner);
      const messageRows = async (chatId: string) =>
        (await pool.query(
          'SELECT message_id, position, updated_at FROM agent_chat_messages WHERE workspace_id = $1 AND user_id = $2 AND chat_id = $3 ORDER BY position',
          [owner.workspaceId, owner.userId, chatId],
        )).rows as { message_id: string; position: number; updated_at: Date }[];

      // Creating, reading and listing.
      const created = chatWith('chat-1', 'First', [message('m-1', 'hello'), message('m-2', 'there')]);
      const v1 = await a.chats.save(created, { version: null });
      assert.equal(v1, 1);
      await assert.rejects(b.chats.save(created, { version: null }), { message: CHAT_SAVE_CONFLICT }, 'a conversation is created once');
      const read = await b.chats.read('chat-1');
      assert.deepEqual(read, { chat: created, version: 1 });
      assert.equal(await b.chats.read('chat-missing'), null);
      assert.deepEqual((await a.chats.list()).map(item => item.chat.id), ['chat-1']);
      assert.deepEqual(await createPgConversationStores(handle.db).forOwner(other).chats.list(), [], 'another person sees none of them');
      assert.deepEqual(await b.chats.readFields('chat-1'), { fields: { id: 'chat-1', title: 'First', state: 'idle', artifacts: [], createdAt: 1, updatedAt: 1 }, version: 1 });

      // A streamed reply rewrites only its own message.
      const [first] = await messageRows('chat-1');
      await new Promise(resolve => setTimeout(resolve, 20));
      const streaming = chatWith('chat-1', 'First', [message('m-1', 'hello'), message('m-2', 'there, more')]);
      const v2 = await a.chats.save(streaming, { version: v1, turn: true });
      assert.equal(v2, 2);
      const afterStream = await messageRows('chat-1');
      assert.equal(afterStream[0].updated_at.getTime(), first.updated_at.getTime(), 'an unchanged message is not written again');
      assert.ok(afterStream[1].updated_at.getTime() > first.updated_at.getTime());

      // Another replica renames the conversation it read; the turn's next save over the older version is refused,
      // and taking over the new version keeps both changes.
      const renamed = (await b.chats.read('chat-1'))!;
      const v3 = await b.chats.save({ ...renamed.chat, title: 'Renamed' }, { version: renamed.version });
      await assert.rejects(a.chats.save({ ...streaming, state: 'running' }, { version: v2, turn: true }), { message: CHAT_SAVE_CONFLICT });
      const fields = (await a.chats.readFields('chat-1'))!;
      assert.equal(fields.version, v3);
      assert.equal(fields.fields.title, 'Renamed');
      await a.chats.save({ ...streaming, title: 'Renamed', state: 'running' }, { version: fields.version, turn: true });
      assert.equal((await b.chats.read('chat-1'))!.chat.title, 'Renamed');

      // A message another replica added is kept by the turn's saves; one the turn removes is removed.
      const latest = (await b.chats.read('chat-1'))!;
      const presented = { ...latest.chat, messages: [...latest.chat.messages, message('presentation:x', '')] };
      const v5 = await b.chats.save(presented, { version: latest.version });
      const trimmed = chatWith('chat-1', 'Renamed', [message('m-2', 'there, more'), message('m-3', 'done')]);
      await a.chats.save(trimmed, { version: v5, turn: true });
      assert.deepEqual((await messageRows('chat-1')).map(row => row.message_id).sort(), ['m-2', 'm-3', 'presentation:x']);

      // A process that lost the turn to a live holder cannot save it; once that hold goes stale it can again.
      const turnsB = createPgPilotTurnStores(handle.db, devConfig, { holder: 'replica-b' }).forOwner(owner);
      assert.equal(await turnsB.hold('chat-1'), true);
      const current = (await a.chats.read('chat-1'))!;
      await assert.rejects(a.chats.save({ ...current.chat, state: 'failed' }, { version: current.version, turn: true }), { message: CHAT_TURN_HELD_ELSEWHERE });
      assert.equal((await b.chats.read('chat-1'))!.chat.state, 'idle', 'nothing was saved');
      const saved = await a.chats.save({ ...current.chat, title: 'Not a turn' }, { version: current.version });
      assert.equal(saved, current.version + 1, 'a save outside a turn is not fenced');
      await pool.query("UPDATE agent_turns SET heartbeat_at = now() - interval '1 hour' WHERE chat_id = 'chat-1' AND user_id = $1", [owner.userId]);
      await a.chats.save({ ...current.chat, state: 'failed' }, { version: saved, turn: true });

      // Removing a conversation removes its messages.
      await b.chats.remove('chat-1');
      assert.equal(await a.chats.read('chat-1'), null);
      assert.deepEqual(await messageRows('chat-1'), []);

      // Preferences and upload records.
      assert.equal(await a.preferences.read(), null);
      await a.preferences.write({ paidGenerationPolicy: 'ask' });
      await b.preferences.write({ paidGenerationPolicy: 'forbid', cloudModel: 'p/m' });
      assert.deepEqual(await a.preferences.read(), { paidGenerationPolicy: 'forbid', cloudModel: 'p/m' }, 'every replica reads the latest');
      assert.equal(await a.uploads.read('u-1'), null);
      await a.uploads.save({ id: 'u-1', name: 'a.png', shelf: { projectId: 'p-1', path: 'u-1/a.png' } });
      await b.uploads.save({ id: 'u-1', name: 'a.png', shelf: { projectId: 'p-1', path: 'u-1/a.png' }, assetId: 'asset-1' });
      assert.deepEqual(await a.uploads.read('u-1'), { id: 'u-1', name: 'a.png', shelf: { projectId: 'p-1', path: 'u-1/a.png' }, assetId: 'asset-1' });
      assert.equal(await createPgConversationStores(handle.db).forOwner(other).uploads.read('u-1'), null);
    } finally {
      try {
        await pool.query('DELETE FROM workspaces WHERE id = $1', [owner.workspaceId]);
        await pool.query('DELETE FROM users WHERE id = ANY($1)', [[owner.userId, other.userId]]);
      } finally {
        await handle.close();
      }
    }
  });
