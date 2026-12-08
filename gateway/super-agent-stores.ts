import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type {
  ChatStore,
  ConversationStores,
  PreferenceStore,
  StoredChat,
  StoredUpload,
  UploadStore,
} from '../src/contracts/agent-conversations.ts';
import { isSuperAgentId } from '../shared/super-agent.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { atomicAssetJson } from './asset-library.ts';
import { boundConversationStores } from './conversation-store-bindings.ts';
import { readSettings, writeSettings } from './settings-storage.ts';

/**
 * Keeps conversations as `chats/<id>.json` under the conversation service's directory, for processes that share
 * one disk: the desktop's windows. A save replaces the whole file, and versions are not tracked.
 */
function diskChatStore(store: WorkspaceStore, root: string): ChatStore {
  const file = (chatId: string) => {
    if (!isSuperAgentId(chatId)) throw new Error('CONVERSATION_NOT_FOUND');
    return store.safePath(`chats/${chatId}.json`, root);
  };
  const read = async (chatId: string) => {
    let raw: string;
    try {
      raw = await readFile(await file(chatId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    return { chat: JSON.parse(raw) as StoredChat, version: 0 };
  };
  return {
    read,
    async list() {
      const names = await readdir(path.join(root, 'chats')).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [] as string[];
        throw error;
      });
      const chats = await Promise.all(names
        .filter(name => name.endsWith('.json') && isSuperAgentId(name.slice(0, -5)))
        .map(name => read(name.slice(0, -5))));
      return chats.filter(chat => chat !== null);
    },
    async save(chat) {
      await atomicAssetJson(await file(chat.id), chat);
      return 0;
    },
    async remove(chatId) {
      await rm(await file(chatId), { force: true });
    },
  };
}

/** Keeps the Agent preferences in `preferences.json`. */
function diskPreferenceStore(store: WorkspaceStore, root: string): PreferenceStore {
  const file = () => store.safePath('preferences.json', root);
  return {
    async read() {
      return readSettings<Record<string, unknown> | null>(await file(), null);
    },
    async update(change) {
      const target = await file();
      let saved: Record<string, unknown> | null | undefined;
      try {
        saved = await readSettings<Record<string, unknown> | null>(target, null);
      } catch (error) {
        // A damaged file can never be read; any other failure may pass.
        if (!((error as { cause?: unknown }).cause instanceof SyntaxError)) throw error;
      }
      const next = change(saved);
      await writeSettings(target, next);
      return next;
    },
  };
}

/** Keeps each upload's record in `uploads/<id>/meta.json`, next to its bytes. */
function diskUploadStore(store: WorkspaceStore, root: string): UploadStore {
  const file = (uploadId: string) => store.safePath(`uploads/${uploadId}/meta.json`, root);
  return {
    async read(uploadId) {
      if (!isSuperAgentId(uploadId)) return null;
      const raw = await readFile(await file(uploadId), 'utf8').catch(() => null);
      return raw ? JSON.parse(raw) as StoredUpload : null;
    },
    async save(upload) {
      await atomicAssetJson(await file(upload.id), upload);
    },
  };
}

/** The stores of the conversation service at `root` in `store`: the bound ones, otherwise the disk. */
export function conversationStoresFor(store: WorkspaceStore, root: string): ConversationStores {
  return boundConversationStores(store.directory) ?? {
    chats: diskChatStore(store, root),
    preferences: diskPreferenceStore(store, root),
    uploads: diskUploadStore(store, root),
  };
}
