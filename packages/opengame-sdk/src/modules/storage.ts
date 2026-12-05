/**
 * Cross-platform persistence module (`GameBridge.storage`).
 * Supports SUD OpenPaaS (`sud.*StorageSync`), WeChat/Douyin (`wx/tt.*StorageSync`),
 * YouTube Playables cloud save (`ytgame.game.loadData/saveData` with load-before-save guard),
 * Web `localStorage` (quota-safe), and an automatic in-memory fallback.
 */
import { GAME_SDK_ALL_GLOBAL_NAMES } from '../core/config.ts';
import type { SdkModule, SdkModuleContext, SdkResult } from '../core/types.ts';

export interface GameBridgeStorage {
  readonly provider: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<SdkResult>;
  remove(key: string): Promise<SdkResult>;
  clear(): Promise<SdkResult>;
  getJson<T>(key: string, fallback: T): Promise<T>;
  setJson(key: string, value: unknown): Promise<SdkResult>;
}

export interface StorageModuleOptions {
  /** Key namespace prefix so `clear()` never wipes unrelated host keys. Defaults to `'og:'`. */
  namespace?: string;
}

const YOUTUBE_MAX_SAVE_BYTES = 3 * 1024 * 1024;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function findPreinstalledBridgeStorage(host: Record<string, unknown>): GameBridgeStorage | null {
  const isMockHost = host.__omGameAdsMockInstalled === true;
  const isPlaygamaHost = host.__omPlaygamaBridgeInstalled === true;
  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    const candidate = host[name];
    if (!isObject(candidate) || !isObject(candidate.storage)) continue;
    const pre = candidate.storage;
    if (
      typeof pre.get !== 'function'
      || typeof pre.set !== 'function'
      || typeof pre.remove !== 'function'
      || typeof pre.clear !== 'function'
    ) {
      continue;
    }
    const provider = typeof pre.provider === 'string' ? pre.provider : '';
    const isMockStorage = provider === 'mock' || isMockHost;
    const isPlaygamaStorage = provider === 'playgama' || isPlaygamaHost;
    if (!isMockStorage && !isPlaygamaStorage) continue;

    const getProvider = () => (typeof pre.provider === 'string' && pre.provider ? pre.provider : isPlaygamaHost ? 'playgama' : 'mock');
    const api: GameBridgeStorage = {
      get provider() {
        return getProvider();
      },
      get: (key: string) => Promise.resolve((pre.get as (k: string) => Promise<string | null>)(key)),
      set: (key: string, value: string) => Promise.resolve((pre.set as (k: string, v: string) => Promise<SdkResult>)(key, value)),
      remove: (key: string) => Promise.resolve((pre.remove as (k: string) => Promise<SdkResult>)(key)),
      clear: () => Promise.resolve((pre.clear as () => Promise<SdkResult>)()),
      getJson: <T>(key: string, fallback: T) => {
        if (typeof pre.getJson === 'function') {
          return Promise.resolve((pre.getJson as <V>(k: string, fb: V) => Promise<V>)(key, fallback));
        }
        return api.get(key).then((raw) => {
          if (raw === null) return fallback;
          try { return JSON.parse(raw) as T; } catch { return fallback; }
        });
      },
      setJson: (key: string, value: unknown) => {
        if (typeof pre.setJson === 'function') {
          return Promise.resolve((pre.setJson as (k: string, v: unknown) => Promise<SdkResult>)(key, value));
        }
        let serialized: string;
        try {
          serialized = JSON.stringify(value);
        } catch {
          return Promise.resolve({ ok: false, provider: getProvider(), code: 'SERIALIZE_FAILED' });
        }
        if (typeof serialized !== 'string') {
          return Promise.resolve({ ok: false, provider: getProvider(), code: 'SERIALIZE_FAILED' });
        }
        return api.set(key, serialized);
      },
    };
    return api;
  }
  return null;
}

interface MiniGameStorageHost {
  getStorageSync?(key: string): unknown;
  setStorageSync?(key: string, data: string): void;
  removeStorageSync?(key: string): void;
  getStorageInfoSync?(): { keys?: string[] };
}

interface YouTubeGameHost {
  loadData?(): Promise<string>;
  saveData?(data: string): Promise<void>;
}

export function createStorageModule(options: StorageModuleOptions = {}): SdkModule<'storage', GameBridgeStorage> {
  const prefix = (options.namespace ?? 'og:').trim() || 'og:';

  return {
    name: 'storage',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      if (options.namespace === undefined) {
        const preinstalled = findPreinstalledBridgeStorage(ctx.host);
        if (preinstalled) {
          return { api: preinstalled };
        }
      }
      const memory = new Map<string, string>();

      // Resolve host backend once per setup.
      const host = ctx.host;
      let provider = 'memory';
      let miniHost: MiniGameStorageHost | null = null;
      let ytGame: YouTubeGameHost | null = null;
      let webStorage: Storage | null = null;

      if (ctx.env.host === 'openpaas' || ctx.env.host === 'wechat' || ctx.env.host === 'douyin') {
        const key = ctx.env.host === 'openpaas' ? 'sud' : ctx.env.host === 'douyin' ? 'tt' : 'wx';
        const candidate = host[key];
        if (isObject(candidate) && typeof candidate.getStorageSync === 'function' && typeof candidate.setStorageSync === 'function') {
          miniHost = candidate as MiniGameStorageHost;
          provider = ctx.env.host;
        }
      } else if (ctx.env.host === 'youtube' && isObject(host.ytgame) && isObject(host.ytgame.game)) {
        const g = host.ytgame.game as YouTubeGameHost;
        if (typeof g.loadData === 'function' && typeof g.saveData === 'function') {
          ytGame = g;
          provider = 'youtube';
        }
      }

      if (!miniHost && !ytGame && isObject(host.localStorage)) {
        try {
          const candidate = host.localStorage as unknown as Storage;
          const probeKey = `${prefix}__probe__`;
          candidate.setItem(probeKey, '1');
          candidate.removeItem(probeKey);
          webStorage = candidate;
          provider = 'web';
        } catch {
          webStorage = null;
        }
      }

      // YouTube Playables requires loadData() before the first saveData() to prevent overwriting cloud state.
      // The full cloud document is kept verbatim so unrelated host/other-namespace keys and
      // non-string values survive every save (only `prefix`-prefixed string keys are mirrored to memory).
      let ytHydrated = false;
      let ytLoadPromise: Promise<void> | null = null;
      let ytSaveChain: Promise<void> = Promise.resolve();
      const ytCloud = new Map<string, unknown>();

      /** Mirrors `prefix`-prefixed string cloud entries into the in-memory string store. */
      function mirrorYouTubeCloud(): void {
        memory.clear();
        for (const [key, value] of ytCloud.entries()) {
          if (typeof key === 'string' && key.startsWith(prefix) && typeof value === 'string') {
            memory.set(key.slice(prefix.length), value);
          }
        }
      }

      async function ensureYouTubeHydrated(): Promise<void> {
        if (!ytGame || ytHydrated) return;
        if (!ytLoadPromise) {
          ytLoadPromise = (async () => {
            try {
              const raw = await ytGame.loadData?.();
              ytCloud.clear();
              if (typeof raw === 'string' && raw.trim()) {
                const parsed = JSON.parse(raw) as unknown;
                if (isObject(parsed)) {
                  for (const [k, v] of Object.entries(parsed)) ytCloud.set(k, v);
                }
              }
              mirrorYouTubeCloud();
              ytHydrated = true;
            } catch {
              // Keep ytHydrated false on transient read failure so writes never clobber cloud data.
              ytLoadPromise = null;
              throw new Error('YOUTUBE_LOAD_FAILED');
            }
          })();
        }
        return ytLoadPromise;
      }

      function utf8ByteLength(text: string): number {
        if (typeof TextEncoder === 'function') {
          return new TextEncoder().encode(text).byteLength;
        }
        let bytes = 0;
        for (let i = 0; i < text.length; i += 1) {
          const code = text.charCodeAt(i);
          if (code < 0x80) bytes += 1;
          else if (code < 0x800) bytes += 2;
          else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; i += 1; }
          else bytes += 3;
        }
        return bytes;
      }

      function persistYouTubeMutation(mutate: (target: Map<string, unknown>) => void): Promise<SdkResult> {
        if (!ytGame) return Promise.resolve({ ok: false, provider, code: 'STORAGE_UNAVAILABLE' });
        const task = ytSaveChain.then(async (): Promise<SdkResult> => {
          try {
            // Always hydrate cloud state before mutating a candidate copy so failed saves
            // never leak unpersisted changes into memory or subsequent writes.
            await ensureYouTubeHydrated();
            const candidate = new Map<string, unknown>(ytCloud);
            mutate(candidate);
            const obj: Record<string, unknown> = {};
            for (const [k, v] of candidate.entries()) obj[k] = v;
            const serialized = JSON.stringify(obj);
            if (utf8ByteLength(serialized) > YOUTUBE_MAX_SAVE_BYTES) {
              return { ok: false, provider, code: 'QUOTA_EXCEEDED', message: 'YouTube Playables saveData exceeds 3 MiB limit' };
            }
            await ytGame.saveData?.(serialized);
            ytCloud.clear();
            for (const [k, v] of candidate.entries()) ytCloud.set(k, v);
            mirrorYouTubeCloud();
            return { ok: true, provider };
          } catch (err) {
            return {
              ok: false,
              provider,
              code: 'STORAGE_WRITE_FAILED',
              message: err instanceof Error ? err.message : String(err),
            };
          }
        });
        ytSaveChain = task.then(() => undefined, () => undefined);
        return task;
      }

      function cleanKey(raw: string): string | null {
        if (typeof raw !== 'string') return null;
        const trimmed = raw.trim();
        return trimmed ? trimmed : null;
      }

      const api: GameBridgeStorage = {
        get provider() {
          return provider;
        },

        async get(key: string): Promise<string | null> {
          const clean = cleanKey(key);
          if (!clean) return null;
          if (miniHost) {
            try {
              const val = miniHost.getStorageSync?.(`${prefix}${clean}`);
              if (typeof val === 'string' && val.length > 0) return val;
              if (val === '' && memory.has(clean)) return '';
              return null;
            } catch {
              return memory.get(clean) ?? null;
            }
          }
          if (ytGame) {
            try {
              await ensureYouTubeHydrated();
            } catch {
              // Fall back to whatever is in memory.
            }
            return memory.get(clean) ?? null;
          }
          if (webStorage) {
            try {
              return webStorage.getItem(`${prefix}${clean}`);
            } catch {
              return memory.get(clean) ?? null;
            }
          }
          return memory.get(clean) ?? null;
        },

        async set(key: string, value: string): Promise<SdkResult> {
          const clean = cleanKey(key);
          if (!clean || typeof value !== 'string') {
            return { ok: false, provider, code: 'INVALID_ARGUMENT' };
          }
          if (ytGame) {
            const res = await persistYouTubeMutation((target) => { target.set(`${prefix}${clean}`, value); });
            if (res.ok) ctx.emit('storage', 'set', { key: clean, provider });
            return res;
          }
          memory.set(clean, value);
          if (miniHost) {
            try {
              miniHost.setStorageSync?.(`${prefix}${clean}`, value);
              ctx.emit('storage', 'set', { key: clean, provider });
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          if (webStorage) {
            try {
              webStorage.setItem(`${prefix}${clean}`, value);
              ctx.emit('storage', 'set', { key: clean, provider });
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'QUOTA_EXCEEDED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          ctx.emit('storage', 'set', { key: clean, provider });
          return { ok: true, provider };
        },

        async remove(key: string): Promise<SdkResult> {
          const clean = cleanKey(key);
          if (!clean) return { ok: false, provider, code: 'INVALID_ARGUMENT' };
          if (ytGame) {
            return persistYouTubeMutation((target) => { target.delete(`${prefix}${clean}`); });
          }
          memory.delete(clean);
          if (miniHost) {
            try {
              miniHost.removeStorageSync?.(`${prefix}${clean}`);
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          if (webStorage) {
            try {
              webStorage.removeItem(`${prefix}${clean}`);
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          return { ok: true, provider };
        },

        async clear(): Promise<SdkResult> {
          if (ytGame) {
            // Delete only this SDK's namespaced keys so unrelated host and other-namespace
            // entries in the YouTube cloud document are never wiped.
            return persistYouTubeMutation((target) => {
              for (const key of [...target.keys()]) {
                if (typeof key === 'string' && key.startsWith(prefix)) target.delete(key);
              }
            });
          }
          memory.clear();
          if (miniHost) {
            try {
              const info = miniHost.getStorageInfoSync?.();
              const keys = Array.isArray(info?.keys) ? info.keys : [];
              for (const k of keys) {
                if (typeof k === 'string' && k.startsWith(prefix)) {
                  miniHost.removeStorageSync?.(k);
                }
              }
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          if (webStorage) {
            try {
              const toRemove: string[] = [];
              for (let i = 0; i < webStorage.length; i += 1) {
                const k = webStorage.key(i);
                if (k && k.startsWith(prefix)) toRemove.push(k);
              }
              for (const k of toRemove) webStorage.removeItem(k);
              return { ok: true, provider };
            } catch (err) {
              return { ok: false, provider, code: 'STORAGE_WRITE_FAILED', message: err instanceof Error ? err.message : String(err) };
            }
          }
          return { ok: true, provider };
        },

        async getJson<T>(key: string, fallback: T): Promise<T> {
          const raw = await api.get(key);
          if (raw === null) return fallback;
          try {
            return JSON.parse(raw) as T;
          } catch {
            return fallback;
          }
        },

        async setJson(key: string, value: unknown): Promise<SdkResult> {
          let serialized: string;
          try {
            serialized = JSON.stringify(value);
          } catch {
            return { ok: false, provider, code: 'SERIALIZE_FAILED' };
          }
          if (typeof serialized !== 'string') {
            return { ok: false, provider, code: 'SERIALIZE_FAILED' };
          }
          return api.set(key, serialized);
        },
      };

      return { api };
    },
  };
}
