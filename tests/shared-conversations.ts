import {
  CHAT_SAVE_CONFLICT,
  CHAT_TURN_HELD_ELSEWHERE,
  type ConversationStores,
  type StoredUpload,
} from '../src/contracts/agent-conversations.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';

/**
 * Conversation stores every simulated replica shares, as PostgreSQL is shared in the cloud: versions refuse a save
 * over a newer one, and `heldElsewhere` refuses a turn's save from a replica that lost the turn.
 */
export function sharedConversations(heldElsewhere: (chatId: string, holder: string) => boolean = () => false) {
  const chats = new Map<string, { version: number; json: string }>();
  const uploads = new Map<string, StoredUpload>();
  let preferences: Record<string, unknown> | null = null;
  const replica = (holder: string): ConversationStores => ({
    chats: {
      read: async chatId => {
        const found = chats.get(chatId);
        return found ? { chat: JSON.parse(found.json), version: found.version } : null;
      },
      readFields: async chatId => {
        const found = chats.get(chatId);
        if (!found) return null;
        const { messages: _messages, ...fields } = JSON.parse(found.json);
        return { fields, version: found.version };
      },
      list: async () => [...chats.values()].map(found => ({ chat: JSON.parse(found.json), version: found.version })),
      save: async (chat, { version, turn }) => {
        if (turn && heldElsewhere(chat.id, holder)) throw new Error(CHAT_TURN_HELD_ELSEWHERE);
        if ((chats.get(chat.id)?.version ?? null) !== version) throw new Error(CHAT_SAVE_CONFLICT);
        const next = (version ?? 0) + 1;
        chats.set(chat.id, { version: next, json: JSON.stringify(chat) });
        return next;
      },
      remove: async chatId => { chats.delete(chatId); },
    },
    preferences: {
      read: async () => preferences && structuredClone(preferences),
      write: async next => { preferences = structuredClone(next); },
    },
    uploads: {
      read: async uploadId => structuredClone(uploads.get(uploadId)) ?? null,
      save: async upload => { uploads.set(upload.id, structuredClone(upload)); },
    },
  });
  const stored = (chatId: string) => JSON.parse(chats.get(chatId)!.json) as SuperAgentChat;
  return { chats, uploads, replica, stored };
}
