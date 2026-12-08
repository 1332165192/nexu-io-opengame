import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  CHAT_SAVE_CONFLICT,
  CHAT_TURN_HELD_ELSEWHERE,
  type ChatStore,
  type ConversationOwner,
  type ConversationStores,
  type ConversationStoresByOwner,
  type StoredChat,
  type StoredChatMessage,
  type StoredUpload,
  type VersionedChat,
} from '../contracts/agent-conversations.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { agentChatMessages, agentChats, agentPreferences, agentUploads } from '../db/schema/agent-conversations.ts';
import { agentTurns } from '../db/schema/agent-turns.ts';
import { PROCESS_TURN_HOLDER, staleBefore } from './agent-turns.ts';

/** How many conversations' message fingerprints a process remembers to tell which messages a save changed. */
const REMEMBERED_CHATS = 500;

/** A message's fingerprint: its place and content, so a save writes only the messages that changed. */
function fingerprint(position: number, message: StoredChatMessage): string {
  return createHash('sha1').update(`${position}\n${JSON.stringify(message)}`).digest('base64');
}

/**
 * Keeps every person's conversations, Agent preferences and upload records in PostgreSQL (OPEND-6399), so any API
 * replica serves them. A conversation is one `agent_chats` row plus one `agent_chat_messages` row per message: a
 * save writes the conversation row and only the messages that changed since this process last read or saved it.
 * `holder` names this process as in `createPgPilotTurnStores`; tests pass one per simulated process.
 */
export function createPgConversationStores(db: Database, options: { holder?: string } = {}): ConversationStoresByOwner {
  const holder = options.holder ?? PROCESS_TURN_HOLDER;
  /** Per conversation, the fingerprint of each message as this process last read or saved it. */
  const known = new Map<string, Map<string, string>>();
  const remember = (key: string, messages: Map<string, string>) => {
    known.delete(key);
    known.set(key, messages);
    if (known.size > REMEMBERED_CHATS) known.delete(known.keys().next().value!);
  };

  return {
    forOwner(owner: ConversationOwner): ConversationStores {
      const chatRow = (chatId: string): SQL => and(
        eq(agentChats.workspaceId, owner.workspaceId),
        eq(agentChats.userId, owner.userId),
        eq(agentChats.chatId, chatId),
      )!;
      const messageRows = (chatId: string): SQL => and(
        eq(agentChatMessages.workspaceId, owner.workspaceId),
        eq(agentChatMessages.userId, owner.userId),
        eq(agentChatMessages.chatId, chatId),
      )!;
      const keyOf = (chatId: string) => `${owner.workspaceId}:${owner.userId}:${chatId}`;
      const assemble = (data: Record<string, unknown>, chatId: string, messages: StoredChatMessage[]): StoredChat =>
        ({ ...data, id: chatId, messages });

      const chats: ChatStore = {
        async read(chatId) {
          const [found] = await db
            .select({ version: agentChats.version, data: agentChats.data })
            .from(agentChats)
            .where(chatRow(chatId));
          if (!found) return null;
          const rows = await db
            .select({ data: agentChatMessages.data })
            .from(agentChatMessages)
            .where(messageRows(chatId))
            .orderBy(asc(agentChatMessages.position), asc(agentChatMessages.messageId));
          const messages = rows.map(row => row.data as StoredChatMessage);
          remember(keyOf(chatId), new Map(messages.map((message, index) => [message.id, fingerprint(index, message)])));
          return { chat: assemble(found.data, chatId, messages), version: found.version };
        },

        async readFields(chatId) {
          const [found] = await db
            .select({ version: agentChats.version, data: agentChats.data })
            .from(agentChats)
            .where(chatRow(chatId));
          return found ? { fields: found.data, version: found.version } : null;
        },

        async list() {
          const rows = await db
            .select({ chatId: agentChats.chatId, version: agentChats.version, data: agentChats.data })
            .from(agentChats)
            .where(and(eq(agentChats.workspaceId, owner.workspaceId), eq(agentChats.userId, owner.userId)));
          if (!rows.length) return [];
          const messageRowsOfOwner = await db
            .select({ chatId: agentChatMessages.chatId, data: agentChatMessages.data })
            .from(agentChatMessages)
            .where(and(eq(agentChatMessages.workspaceId, owner.workspaceId), eq(agentChatMessages.userId, owner.userId)))
            .orderBy(asc(agentChatMessages.chatId), asc(agentChatMessages.position), asc(agentChatMessages.messageId));
          const messages = new Map<string, StoredChatMessage[]>();
          for (const row of messageRowsOfOwner) {
            const list = messages.get(row.chatId) ?? [];
            list.push(row.data as StoredChatMessage);
            messages.set(row.chatId, list);
          }
          return rows.map((row): VersionedChat => ({
            chat: assemble(row.data, row.chatId, messages.get(row.chatId) ?? []),
            version: row.version,
          }));
        },

        async save(chat, { version, turn }) {
          const { messages, ...data } = chat;
          const key = keyOf(chat.id);
          const before = known.get(key) ?? new Map<string, string>();
          const after = new Map(messages.map((message, index) => [message.id, fingerprint(index, message)]));
          const changed = messages
            .map((message, position) => ({ message, position }))
            .filter(({ message }) => before.get(message.id) !== after.get(message.id));
          // Only messages this process knew of and no longer has are removed; one another replica added is kept.
          const removed = [...before.keys()].filter(id => !after.has(id));

          const saved = await db.transaction(async tx => {
            if (turn) {
              // Locks the turn row against a concurrent take-over until the save commits.
              const [held] = await tx
                .select({ holder: agentTurns.holder, fresh: sql<boolean>`${agentTurns.heartbeatAt} >= ${staleBefore}` })
                .from(agentTurns)
                .where(and(
                  eq(agentTurns.workspaceId, owner.workspaceId),
                  eq(agentTurns.userId, owner.userId),
                  eq(agentTurns.chatId, chat.id),
                ))
                .for('share');
              if (held?.holder && held.holder !== holder && held.fresh) throw new Error(CHAT_TURN_HELD_ELSEWHERE);
            }
            const next = version === null
              ? await tx
                .insert(agentChats)
                .values(asInsert(agentChats, { ...owner, chatId: chat.id, version: 1, data }))
                .onConflictDoNothing()
                .returning({ version: agentChats.version })
              : await tx
                .update(agentChats)
                .set(asUpdate(agentChats, { data, version: sql`${agentChats.version} + 1`, updatedAt: sql`now()` }))
                .where(and(chatRow(chat.id), eq(agentChats.version, version)))
                .returning({ version: agentChats.version });
            if (!next.length) throw new Error(CHAT_SAVE_CONFLICT);
            if (changed.length) {
              await tx
                .insert(agentChatMessages)
                .values(changed.map(({ message, position }) => asInsert(agentChatMessages, {
                  ...owner, chatId: chat.id, messageId: message.id, position, data: message,
                })))
                .onConflictDoUpdate({
                  target: [agentChatMessages.workspaceId, agentChatMessages.userId, agentChatMessages.chatId, agentChatMessages.messageId],
                  set: asUpdate(agentChatMessages, {
                    position: sql`excluded.position`,
                    data: sql`excluded.data`,
                    updatedAt: sql`now()`,
                  }),
                });
            }
            if (removed.length) {
              await tx.delete(agentChatMessages).where(and(messageRows(chat.id), inArray(agentChatMessages.messageId, removed)));
            }
            return next[0].version;
          });
          remember(key, after);
          return saved;
        },

        async remove(chatId) {
          await db.delete(agentChats).where(chatRow(chatId));
          known.delete(keyOf(chatId));
        },
      };

      const preferencesRow = and(eq(agentPreferences.workspaceId, owner.workspaceId), eq(agentPreferences.userId, owner.userId));
      const uploadRow = (uploadId: string) => and(
        eq(agentUploads.workspaceId, owner.workspaceId),
        eq(agentUploads.userId, owner.userId),
        eq(agentUploads.uploadId, uploadId),
      );

      return {
        chats,
        preferences: {
          async read() {
            const [found] = await db.select({ data: agentPreferences.data }).from(agentPreferences).where(preferencesRow);
            return found?.data ?? null;
          },
          async write(preferences) {
            await db
              .insert(agentPreferences)
              .values(asInsert(agentPreferences, { ...owner, data: preferences }))
              .onConflictDoUpdate({
                target: [agentPreferences.workspaceId, agentPreferences.userId],
                set: asUpdate(agentPreferences, { data: preferences, updatedAt: sql`now()` }),
              });
          },
        },
        uploads: {
          async read(uploadId) {
            const [found] = await db.select({ data: agentUploads.data }).from(agentUploads).where(uploadRow(uploadId));
            return (found?.data as StoredUpload | undefined) ?? null;
          },
          async save(upload) {
            await db
              .insert(agentUploads)
              .values(asInsert(agentUploads, { ...owner, uploadId: upload.id, data: upload }))
              .onConflictDoUpdate({
                target: [agentUploads.workspaceId, agentUploads.userId, agentUploads.uploadId],
                set: asUpdate(agentUploads, { data: upload, updatedAt: sql`now()` }),
              });
          },
        },
      };
    },
  };
}
