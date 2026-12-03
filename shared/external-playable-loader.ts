import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  emptyExternalPlayableCatalog,
  isAllowedExternalCoverUrl,
  isSafeExternalUrl,
  parseExternalPlayableCatalog,
  type ExternalPlayableCatalog,
  type ExternalPlayableProvider,
} from './external-playable-feed.ts';
import { runtimeEnv } from './runtime-env.ts';

const externalPlayableFeedPath = fileURLToPath(new URL('./external-playable-games.json', import.meta.url));
const EXTERNAL_FEED_REMOTE_TTL_MS = 5 * 60 * 1000;
const EXTERNAL_FEED_LOCAL_TTL_MS = 30 * 1000;
// A remote feed that just failed keeps the verified local snapshot in charge for a short window, so
// feed and cover requests never re-wait on the 5 s fetch timeout while the remote stays down.
const EXTERNAL_FEED_REMOTE_FAILURE_TTL_MS = 60 * 1000;
const EXTERNAL_FEED_MAX_BYTES = 1024 * 1024;
export const EXTERNAL_COVER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const EXTERNAL_COVER_MAX_ENTRIES = 64;
export const EXTERNAL_COVER_MAX_BYTES = 512 * 1024;
const EXTERNAL_COVER_ALLOWED_MIMES = new Set(['image/webp', 'image/avif', 'image/png', 'image/jpeg', 'image/gif']);

let cachedRemoteExternalFeed: { url: string; expiresAt: number; catalog: ExternalPlayableCatalog } | null = null;
let cachedRemoteFeedFailure: { url: string; expiresAt: number } | null = null;
let cachedLocalExternalFeed: { expiresAt: number; catalog: ExternalPlayableCatalog } | null = null;
let inflightExternalFeedLoad: { key: string; promise: Promise<ExternalPlayableCatalog> } | null = null;

type ExternalCoverCacheEntry = { data: Buffer; contentType: string; expiresAt: number };

/**
 * Bounded in-memory LRU cache with TTL expiry cleanup for external cover proxy responses.
 */
export class BoundedExternalCoverCache {
  private readonly entries = new Map<string, ExternalCoverCacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = EXTERNAL_COVER_MAX_ENTRIES, ttlMs = EXTERNAL_COVER_CACHE_TTL_MS) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.ttlMs = Math.max(1, Math.floor(ttlMs));
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get(key: string, now = Date.now()): { data: Buffer; contentType: string } | null {
    const cached = this.entries.get(key);
    if (!cached) return null;
    if (cached.expiresAt <= now) {
      // Remove stale expired entry immediately so dead buffers never linger on re-fetch failure.
      this.entries.delete(key);
      return null;
    }
    // Refresh insertion order so eviction follows true LRU recency instead of FIFO.
    this.entries.delete(key);
    this.entries.set(key, cached);
    return { data: cached.data, contentType: cached.contentType };
  }

  set(key: string, value: { data: Buffer; contentType: string }, now = Date.now()): void {
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      for (const [entryKey, entry] of this.entries) {
        if (entry.expiresAt <= now) this.entries.delete(entryKey);
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      data: value.data,
      contentType: value.contentType,
      expiresAt: now + this.ttlMs,
    });
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

const externalCoverCache = new BoundedExternalCoverCache();
const externalCoverInflight = new Map<string, Promise<{ data: Buffer; contentType: string } | null>>();
let externalCoverWarmStartedFor = '';

async function readBoundedResponseBody(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return total > 0 ? Buffer.concat(chunks, total) : null;
}

async function fetchExternalCoverByUrl(
  id: string,
  provider: ExternalPlayableProvider,
  coverUrl: string,
): Promise<{ data: Buffer; contentType: string } | null> {
  if (!isAllowedExternalCoverUrl(coverUrl, provider)) return null;
  const cacheKey = `${id}\0${coverUrl}`;
  const cached = externalCoverCache.get(cacheKey);
  if (cached) return cached;
  const inflight = externalCoverInflight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const response = await fetch(coverUrl, {
        headers: { Accept: 'image/webp,image/avif,image/png,image/jpeg,image/gif' },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      const contentType = (response.headers.get('content-type')?.split(';')[0]?.trim() || '').toLowerCase();
      if (!EXTERNAL_COVER_ALLOWED_MIMES.has(contentType)) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      const data = await readBoundedResponseBody(response, EXTERNAL_COVER_MAX_BYTES);
      if (!data) return null;
      externalCoverCache.set(cacheKey, { data, contentType });
      return { data, contentType };
    } catch {
      return null;
    } finally {
      externalCoverInflight.delete(cacheKey);
    }
  })();

  externalCoverInflight.set(cacheKey, task);
  return task;
}

/**
 * Lazily pre-warm the top verified external game covers with low concurrency (3 at a time)
 * so slow overseas image CDNs never throttle the browser into rendering empty black thumbnails.
 */
export function prewarmExternalCovers(catalog: ExternalPlayableCatalog): void {
  if (!catalog.games.length || externalCoverWarmStartedFor === catalog.generatedAt) return;
  if (process.argv.some(arg => arg.endsWith('.test.ts') || arg === '--test')) return;
  externalCoverWarmStartedFor = catalog.generatedAt;
  const targets = catalog.games
    .slice(0, 12)
    .filter(item => isAllowedExternalCoverUrl(item.coverUrl, item.provider));
  let idx = 0;
  const worker = async () => {
    while (idx < targets.length) {
      const item = targets[idx++];
      if (item?.coverUrl) await fetchExternalCoverByUrl(item.id, item.provider, item.coverUrl);
    }
  };
  void Promise.all(Array.from({ length: 3 }, () => worker())).catch(() => {});
}

/**
 * Load a single allowlisted external game cover by verified feed ID (zero SSRF / SVG XSS surface).
 */
export async function loadExternalPlayableCover(id: string): Promise<{ data: Buffer; contentType: string } | null> {
  const catalog = await loadExternalPlayableFeed();
  const entry = catalog.games.find(item => item.id === id);
  if (!entry || !isAllowedExternalCoverUrl(entry.coverUrl, entry.provider)) return null;
  return fetchExternalCoverByUrl(entry.id, entry.provider, entry.coverUrl);
}

/**
 * Load the standalone external playable H5 feed (never mixed into `templates.game` source archives).
 * Prefers `APP_EXTERNAL_FEED_URL` (HTTPS only, no redirects, bounded body, 5-minute TTL cache),
 * deduplicates concurrent loads, and falls back cleanly to `shared/external-playable-games.json`.
 * A failed remote attempt is negatively cached for a minute so the fallback stays instant.
 */
export async function loadExternalPlayableFeed(): Promise<ExternalPlayableCatalog> {
  const remoteUrl = runtimeEnv.get('externalFeedUrl') ?? '';
  const validRemoteUrl = isSafeExternalUrl(remoteUrl) ? remoteUrl : '';
  const now = Date.now();
  if (validRemoteUrl && cachedRemoteExternalFeed && cachedRemoteExternalFeed.url === validRemoteUrl && cachedRemoteExternalFeed.expiresAt > now) {
    return cachedRemoteExternalFeed.catalog;
  }
  // Stay on the local snapshot while the remote URL is inside its negative-cache window.
  const remoteCoolingDown = Boolean(
    validRemoteUrl
    && cachedRemoteFeedFailure
    && cachedRemoteFeedFailure.url === validRemoteUrl
    && cachedRemoteFeedFailure.expiresAt > now,
  );
  if (!validRemoteUrl || remoteCoolingDown) {
    if (cachedLocalExternalFeed && cachedLocalExternalFeed.expiresAt > now) {
      return cachedLocalExternalFeed.catalog;
    }
  }
  const loadKey = validRemoteUrl && !remoteCoolingDown ? validRemoteUrl : '__local__';
  if (inflightExternalFeedLoad && inflightExternalFeedLoad.key === loadKey) {
    return inflightExternalFeedLoad.promise;
  }

  const promise = (async () => {
    if (validRemoteUrl && !remoteCoolingDown) {
      try {
        const response = await fetch(validRemoteUrl, {
          headers: { Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        if (response.ok) {
          const rawBody = await readBoundedResponseBody(response, EXTERNAL_FEED_MAX_BYTES);
          const parsed = rawBody ? parseExternalPlayableCatalog(JSON.parse(rawBody.toString('utf8'))) : null;
          if (parsed) {
            cachedRemoteExternalFeed = { url: validRemoteUrl, expiresAt: Date.now() + EXTERNAL_FEED_REMOTE_TTL_MS, catalog: parsed };
            cachedRemoteFeedFailure = null;
            return parsed;
          }
        }
      } catch {
        /* Fall back to local verified snapshot when remote feed is unreachable. */
      }
      cachedRemoteFeedFailure = { url: validRemoteUrl, expiresAt: Date.now() + EXTERNAL_FEED_REMOTE_FAILURE_TTL_MS };
    }
    if (cachedLocalExternalFeed && cachedLocalExternalFeed.expiresAt > Date.now()) {
      return cachedLocalExternalFeed.catalog;
    }
    try {
      const raw = await readFile(externalPlayableFeedPath, 'utf8');
      const parsed = parseExternalPlayableCatalog(JSON.parse(raw)) ?? emptyExternalPlayableCatalog();
      cachedLocalExternalFeed = { expiresAt: Date.now() + EXTERNAL_FEED_LOCAL_TTL_MS, catalog: parsed };
      return parsed;
    } catch {
      return emptyExternalPlayableCatalog();
    }
  })().finally(() => {
    if (inflightExternalFeedLoad?.promise === promise) inflightExternalFeedLoad = null;
  });

  inflightExternalFeedLoad = { key: loadKey, promise };
  return promise;
}
