// Dynamic client store, pure client-side filtering/pagination, and IP-free creation mapper
// for OpenGame's live market trend board (`game-trend-board.json`) and live market trends
// snapshot (`game-market-trends.json`) backed by Cloudflare R2 via local Studio proxy endpoints.
import { useEffect, useSyncExternalStore } from 'react';
import type { GameGenre } from '../../../../shared/game-contract';
import {
  emptyProductTrendBoardCatalog,
  parseProductTrendBoardCatalog,
  TREND_BOARD_TIERS,
  type ProductTrendBoardCatalog,
  type ProductTrendBoardItem,
  type ProductTrendBoardTier,
} from '../../../../shared/trend-board-feed';
import {
  bundledMarketTrendsSnapshot,
  MECHANIC_DESCRIPTORS,
  opportunityPromptForLocale,
  parseMarketTrendsSnapshot,
  type MarketTrendRegion,
  type MarketTrendsSnapshot,
  type MechanicId,
} from './gameMarketTrends';

export {
  emptyProductTrendBoardCatalog,
  parseProductTrendBoardCatalog,
  TREND_BOARD_TIERS,
  type ProductTrendBoardCatalog,
  type ProductTrendBoardItem,
  type ProductTrendBoardTier,
};

export const TREND_BOARD_FEED_ENDPOINT = '/motion-api/games/trend-board';
export const MARKET_TRENDS_FEED_ENDPOINT = '/motion-api/games/market-trends';
export const DEFAULT_TREND_BOARD_PAGE_SIZE = 20;

const CLIENT_FEED_TTL_MS = 5 * 60 * 1000;
const CLIENT_FEED_RETRY_TTL_MS = 30 * 1000;

export const TREND_BOARD_REGION_OPTIONS = ['all', 'cn', 'us-eu', 'jp-kr', 'global-h5'] as const;
export type TrendBoardRegionFilter = (typeof TREND_BOARD_REGION_OPTIONS)[number];

export const TREND_BOARD_REGION_LABELS: Record<TrendBoardRegionFilter, string> = {
  all: 'All regions',
  cn: 'China',
  'us-eu': 'US & Europe',
  'jp-kr': 'Japan & Korea',
  'global-h5': 'Global H5',
};

const PLATFORM_LABELS: Record<string, string> = {
  poki: 'Poki',
  crazygames: 'CrazyGames',
  playgama: 'Playgama',
  gamedistribution: 'GameDistribution',
  onlinegames: 'OnlineGames',
  famobi: 'Famobi',
  'ios-us': 'App Store US',
  'ios-cn': 'App Store CN',
  'ios-jp': 'App Store JP',
  'ios-kr': 'App Store KR',
  'google-play': 'Google Play',
  wechat: 'WeChat',
  douyin: 'Douyin',
  taptap: 'TapTap',
  itch: 'itch.io',
};

const MECHANIC_TO_GAME_GENRE: Record<MechanicId, GameGenre> = {
  'stone-gacha': 'casual',
  'organizing-unpack': 'casual',
  'parking-sort': 'racing',
  'screw-puzzle': 'casual',
  'match-merge': 'casual',
  'roguelike-td': 'shooter',
  simulation: 'casual',
  'puzzle-casual': 'casual',
  'action-arcade': 'racing',
  'rpg-idle': 'platformer',
  'word-trivia': 'story',
  'slg-sim': 'strategy',
};

/** Broad genre labels for external trend-board games (distinct from narrow opportunity template titles). */
export const TREND_BOARD_GENRE_LABELS: Record<MechanicId, string> = {
  'puzzle-casual': 'Casual & Puzzle',
  'action-arcade': 'Action & Arcade',
  simulation: 'Simulation',
  'match-merge': 'Match & Merge',
  'roguelike-td': 'Tower Defense & Roguelike',
  'rpg-idle': 'RPG & Idle',
  'word-trivia': 'Trivia & Board',
  'slg-sim': 'Strategy & War',
  'screw-puzzle': 'Screw Puzzle',
  'parking-sort': 'Traffic & Sort',
  'organizing-unpack': 'Cozy Organizing',
  'stone-gacha': 'Blind Box & Appraisal',
};

const CURATED_MECHANIC_KEYWORDS = new Map<MechanicId, readonly string[]>(
  [...bundledMarketTrendsSnapshot.regions.global, ...bundledMarketTrendsSnapshot.opportunities]
    .map(entry => [entry.mechanicId, entry.seoKeywords] as const),
);

const LANDSCAPE_DEFAULT_PLATFORMS = new Set(['poki', 'crazygames', 'playgama', 'gamedistribution', 'onlinegames']);

export function formatTrendPlatformLabel(platform: string): string {
  const key = platform.trim().toLowerCase();
  if (!key) return 'Web';
  if (PLATFORM_LABELS[key]) return PLATFORM_LABELS[key];
  return key
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function mapMarketRegionToTrendBoardRegion(region: MarketTrendRegion): TrendBoardRegionFilter {
  switch (region) {
    case 'global': return 'all';
    case 'cn': return 'cn';
    case 'us': return 'us-eu';
    case 'jp-kr': return 'jp-kr';
    case 'h5': return 'global-h5';
  }
}

export function itemMatchesRegionFilter(item: ProductTrendBoardItem, region: TrendBoardRegionFilter): boolean {
  if (region === 'all') return true;
  const regions = item.regions;
  switch (region) {
    case 'cn':
      return regions.some(r => r === 'cn' || r === 'china');
    case 'us-eu':
      return regions.some(r => r === 'us-eu' || r === 'us' || r === 'eu');
    case 'jp-kr':
      return regions.some(r => r === 'jp-kr' || r === 'jp' || r === 'kr');
    case 'global-h5':
      return regions.some(r => r === 'global-h5' || r === 'h5');
  }
}

export function resolveTrendBoardMechanicId(item: ProductTrendBoardItem): MechanicId {
  const candidates = [
    ...(item.tags.genre ?? []),
    ...(item.tags.mechanic ?? []),
  ];
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(MECHANIC_DESCRIPTORS, candidate)) {
      return candidate as MechanicId;
    }
  }
  return 'puzzle-casual';
}

export function trendBoardItemToOpportunity(
  item: ProductTrendBoardItem,
  locale: string,
): {
  mechanicId: MechanicId;
  title: string;
  gameGenre: GameGenre;
  orientation: 'portrait' | 'landscape';
  prompt: string;
  seoKeywords: string[];
} {
  const mechanicId = resolveTrendBoardMechanicId(item);
  const descriptor = MECHANIC_DESCRIPTORS[mechanicId];
  const gameGenre = MECHANIC_TO_GAME_GENRE[mechanicId] ?? 'casual';
  const orientation: 'portrait' | 'landscape' =
    LANDSCAPE_DEFAULT_PLATFORMS.has(item.primaryPlatform) && mechanicId === 'action-arcade'
      ? 'landscape'
      : 'portrait';

  // Use only curated, desensitized generic keywords from OpenGame's own mechanic catalog.
  // Never pass raw remote titles or untrusted third-party tag strings into auto-sent prompts.
  const curatedKeywords = [...(CURATED_MECHANIC_KEYWORDS.get(mechanicId) ?? [])].slice(0, 3);

  return {
    mechanicId,
    title: descriptor.title,
    gameGenre,
    orientation,
    prompt: opportunityPromptForLocale(mechanicId, locale, curatedKeywords),
    seoKeywords: curatedKeywords,
  };
}

export interface TrendBoardFilterState {
  tier: ProductTrendBoardTier | 'all';
  region: TrendBoardRegionFilter;
  query: string;
  page: number;
  pageSize?: number;
}

export interface RankedTrendBoardItem {
  rank: number;
  item: ProductTrendBoardItem;
}

export interface TrendBoardPageResult {
  totalItems: number;
  filteredCount: number;
  tierCounts: Record<ProductTrendBoardTier | 'all', number>;
  regionCounts: Record<TrendBoardRegionFilter, number>;
  page: number;
  pageSize: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  items: RankedTrendBoardItem[];
}

function itemMatchesQuery(item: ProductTrendBoardItem, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (item.title.toLowerCase().includes(normalizedQuery)) return true;
  if (item.canonicalId.toLowerCase().includes(normalizedQuery)) return true;
  if (item.primaryPlatform.toLowerCase().includes(normalizedQuery)) return true;
  if (formatTrendPlatformLabel(item.primaryPlatform).toLowerCase().includes(normalizedQuery)) return true;
  if (item.platforms.some(p => p.toLowerCase().includes(normalizedQuery))) return true;
  if (item.regions.some(r => r.toLowerCase().includes(normalizedQuery))) return true;
  const mechanicId = resolveTrendBoardMechanicId(item);
  const genreTitle = (TREND_BOARD_GENRE_LABELS[mechanicId] ?? '').toLowerCase();
  if (genreTitle && genreTitle.includes(normalizedQuery)) return true;
  const mechanicTitle = MECHANIC_DESCRIPTORS[mechanicId]?.title.toLowerCase() ?? '';
  if (mechanicTitle && mechanicTitle.includes(normalizedQuery)) return true;
  for (const values of Object.values(item.tags)) {
    if (values.some(tag => tag.toLowerCase().includes(normalizedQuery))) return true;
  }
  return false;
}

export function filterAndPaginateTrendBoard(
  items: readonly ProductTrendBoardItem[],
  filter: TrendBoardFilterState,
): TrendBoardPageResult {
  const pageSize = Math.max(1, Math.min(100, Math.trunc(filter.pageSize ?? DEFAULT_TREND_BOARD_PAGE_SIZE)));
  const normalizedQuery = filter.query.trim().toLowerCase();

  const ranked = items.map((item, index): RankedTrendBoardItem => ({ rank: index + 1, item }));
  const queryMatched = normalizedQuery
    ? ranked.filter(entry => itemMatchesQuery(entry.item, normalizedQuery))
    : ranked;

  const regionCounts: Record<TrendBoardRegionFilter, number> = {
    all: queryMatched.length,
    cn: 0,
    'us-eu': 0,
    'jp-kr': 0,
    'global-h5': 0,
  };
  for (const entry of queryMatched) {
    if (itemMatchesRegionFilter(entry.item, 'cn')) regionCounts.cn += 1;
    if (itemMatchesRegionFilter(entry.item, 'us-eu')) regionCounts['us-eu'] += 1;
    if (itemMatchesRegionFilter(entry.item, 'jp-kr')) regionCounts['jp-kr'] += 1;
    if (itemMatchesRegionFilter(entry.item, 'global-h5')) regionCounts['global-h5'] += 1;
  }

  const regionMatched = filter.region === 'all'
    ? queryMatched
    : queryMatched.filter(entry => itemMatchesRegionFilter(entry.item, filter.region));

  const tierCounts: Record<ProductTrendBoardTier | 'all', number> = {
    all: regionMatched.length,
    S: 0,
    A: 0,
    B: 0,
    C: 0,
  };
  for (const entry of regionMatched) {
    tierCounts[entry.item.tier] += 1;
  }

  const fullyFiltered = filter.tier === 'all'
    ? regionMatched
    : regionMatched.filter(entry => entry.item.tier === filter.tier);

  const filteredCount = fullyFiltered.length;
  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.trunc(filter.page) || 1));
  const startIndex = filteredCount === 0 ? 0 : (safePage - 1) * pageSize;
  const endIndex = Math.min(filteredCount, startIndex + pageSize);

  return {
    totalItems: items.length,
    filteredCount,
    tierCounts,
    regionCounts,
    page: safePage,
    pageSize,
    totalPages,
    startIndex,
    endIndex,
    items: fullyFiltered.slice(startIndex, endIndex),
  };
}

// ---------------------------------------------------------------------------
// Trend board client store (useSyncExternalStore)
// ---------------------------------------------------------------------------

export type TrendBoardLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface TrendBoardStoreSnapshot {
  catalog: ProductTrendBoardCatalog;
  status: TrendBoardLoadStatus;
}

let trendBoardState: TrendBoardStoreSnapshot = {
  catalog: emptyProductTrendBoardCatalog(),
  status: 'idle',
};
let trendBoardNextFetchAt = 0;
let trendBoardStoreEpoch = 0;
let trendBoardSeededForTest = false;
let inflightTrendBoardFetch: Promise<ProductTrendBoardCatalog> | null = null;
const trendBoardListeners = new Set<() => void>();

function emitTrendBoardChange() {
  for (const listener of trendBoardListeners) listener();
}

function subscribeTrendBoard(listener: () => void): () => void {
  trendBoardListeners.add(listener);
  return () => {
    trendBoardListeners.delete(listener);
  };
}

export function getProductTrendBoardSnapshot(): TrendBoardStoreSnapshot {
  return trendBoardState;
}

function canFetchRelativeEndpoint(endpointUrl: string, fetcher: typeof fetch): boolean {
  if (!endpointUrl.startsWith('/')) return true;
  // Allow explicit custom fetchers and Vitest mocked fetch functions in unit tests.
  if (fetcher !== globalThis.fetch) return true;
  if (typeof (fetcher as unknown as { mock?: unknown }).mock === 'object') return true;
  if (import.meta.env?.MODE === 'test') return false;
  if (typeof window !== 'undefined' && (!window.location?.origin || window.location.origin === 'null')) {
    return false;
  }
  return true;
}

export function canAutoFetchProductTrendBoard(): boolean {
  return !trendBoardSeededForTest && typeof fetch === 'function' && canFetchRelativeEndpoint(TREND_BOARD_FEED_ENDPOINT, fetch);
}

export async function fetchProductTrendBoardCatalog(
  endpointUrl = TREND_BOARD_FEED_ENDPOINT,
  fetcher: typeof fetch = fetch,
): Promise<ProductTrendBoardCatalog> {
  const isDefault = endpointUrl === TREND_BOARD_FEED_ENDPOINT && fetcher === fetch;
  if (isDefault) {
    if (trendBoardSeededForTest) return trendBoardState.catalog;
    if (trendBoardNextFetchAt > 0 && Date.now() < trendBoardNextFetchAt) {
      return trendBoardState.catalog;
    }
    if (inflightTrendBoardFetch) return inflightTrendBoardFetch;
  }
  if (typeof fetcher !== 'function' || !canFetchRelativeEndpoint(endpointUrl, fetcher)) {
    return isDefault ? trendBoardState.catalog : emptyProductTrendBoardCatalog();
  }

  const epoch = trendBoardStoreEpoch;
  if (isDefault && trendBoardState.status === 'idle') {
    trendBoardState = { ...trendBoardState, status: 'loading' };
    emitTrendBoardChange();
  }

  const task: Promise<ProductTrendBoardCatalog> = (async () => {
    try {
      const response = await fetcher(endpointUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok) {
        if (isDefault && epoch === trendBoardStoreEpoch) {
          trendBoardNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
          trendBoardState = { ...trendBoardState, status: 'error' };
          emitTrendBoardChange();
        }
        return isDefault ? trendBoardState.catalog : emptyProductTrendBoardCatalog();
      }
      const parsed = parseProductTrendBoardCatalog(await response.json());
      if (!parsed) {
        if (isDefault && epoch === trendBoardStoreEpoch) {
          trendBoardNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
          trendBoardState = { ...trendBoardState, status: 'error' };
          emitTrendBoardChange();
        }
        return isDefault ? trendBoardState.catalog : emptyProductTrendBoardCatalog();
      }
      if (isDefault && epoch === trendBoardStoreEpoch) {
        // Keep short retry window when server returned an empty fallback during transient outage.
        const ttl = parsed.items.length > 0 ? CLIENT_FEED_TTL_MS : CLIENT_FEED_RETRY_TTL_MS;
        trendBoardNextFetchAt = Date.now() + ttl;
        trendBoardState = { catalog: parsed, status: 'ready' };
        emitTrendBoardChange();
      }
      return parsed;
    } catch {
      if (isDefault && epoch === trendBoardStoreEpoch) {
        trendBoardNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
        trendBoardState = { ...trendBoardState, status: 'error' };
        emitTrendBoardChange();
      }
      return isDefault ? trendBoardState.catalog : emptyProductTrendBoardCatalog();
    }
  })().finally(() => {
    if (isDefault && inflightTrendBoardFetch === task) {
      inflightTrendBoardFetch = null;
    }
  });

  if (isDefault) inflightTrendBoardFetch = task;
  return task;
}

export function useProductTrendBoardCatalog(enabled = true): TrendBoardStoreSnapshot {
  const snapshot = useSyncExternalStore(
    subscribeTrendBoard,
    getProductTrendBoardSnapshot,
    getProductTrendBoardSnapshot,
  );
  useEffect(() => {
    if (!enabled) return;
    void fetchProductTrendBoardCatalog();
  }, [enabled]);
  return snapshot;
}

export function seedProductTrendBoardCatalogForTest(catalog: ProductTrendBoardCatalog | null): void {
  trendBoardStoreEpoch += 1;
  inflightTrendBoardFetch = null;
  if (catalog) {
    trendBoardSeededForTest = true;
    trendBoardNextFetchAt = Date.now() + CLIENT_FEED_TTL_MS;
    trendBoardState = { catalog, status: 'ready' };
  } else {
    trendBoardSeededForTest = false;
    trendBoardNextFetchAt = 0;
    trendBoardState = { catalog: emptyProductTrendBoardCatalog(), status: 'idle' };
  }
  emitTrendBoardChange();
}

// ---------------------------------------------------------------------------
// Live market trends snapshot hydration (useSyncExternalStore)
// ---------------------------------------------------------------------------

let liveMarketTrendsSnapshot: MarketTrendsSnapshot | null = null;
let marketTrendsNextFetchAt = 0;
let marketTrendsStoreEpoch = 0;
let marketTrendsSeededForTest = false;
let inflightMarketTrendsFetch: Promise<MarketTrendsSnapshot | null> | null = null;
const marketTrendsListeners = new Set<() => void>();

function emitMarketTrendsChange() {
  for (const listener of marketTrendsListeners) listener();
}

function subscribeMarketTrends(listener: () => void): () => void {
  marketTrendsListeners.add(listener);
  return () => {
    marketTrendsListeners.delete(listener);
  };
}

function getLiveMarketTrendsSnapshot(): MarketTrendsSnapshot | null {
  return liveMarketTrendsSnapshot;
}

export async function fetchLiveMarketTrendsSnapshot(
  endpointUrl = MARKET_TRENDS_FEED_ENDPOINT,
  fetcher: typeof fetch = fetch,
): Promise<MarketTrendsSnapshot | null> {
  const isDefault = endpointUrl === MARKET_TRENDS_FEED_ENDPOINT && fetcher === fetch;
  if (isDefault) {
    if (marketTrendsSeededForTest) return liveMarketTrendsSnapshot;
    if (marketTrendsNextFetchAt > 0 && Date.now() < marketTrendsNextFetchAt) {
      return liveMarketTrendsSnapshot;
    }
    if (inflightMarketTrendsFetch) return inflightMarketTrendsFetch;
  }
  if (typeof fetcher !== 'function' || !canFetchRelativeEndpoint(endpointUrl, fetcher)) {
    return isDefault ? liveMarketTrendsSnapshot : null;
  }

  const epoch = marketTrendsStoreEpoch;
  const task: Promise<MarketTrendsSnapshot | null> = (async () => {
    try {
      const response = await fetcher(endpointUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok || response.status === 204) {
        if (isDefault && epoch === marketTrendsStoreEpoch) {
          marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
        }
        return isDefault ? liveMarketTrendsSnapshot : null;
      }
      const parsed = parseMarketTrendsSnapshot(await response.json());
      if (!parsed) {
        if (isDefault && epoch === marketTrendsStoreEpoch) {
          marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
        }
        return isDefault ? liveMarketTrendsSnapshot : null;
      }
      if (isDefault && epoch === marketTrendsStoreEpoch) {
        marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_TTL_MS;
        liveMarketTrendsSnapshot = parsed;
        emitMarketTrendsChange();
      }
      return parsed;
    } catch {
      if (isDefault && epoch === marketTrendsStoreEpoch) {
        marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
      }
      return isDefault ? liveMarketTrendsSnapshot : null;
    }
  })().finally(() => {
    if (isDefault && inflightMarketTrendsFetch === task) {
      inflightMarketTrendsFetch = null;
    }
  });

  if (isDefault) inflightMarketTrendsFetch = task;
  return task;
}

/**
 * Renders the bundled snapshot immediately while silently hydrating the latest live R2 snapshot
 * from `/motion-api/games/market-trends` in the background.
 */
export function useLiveMarketTrendsSnapshot(
  fallbackSnapshot: MarketTrendsSnapshot,
  enabled = true,
): MarketTrendsSnapshot {
  const live = useSyncExternalStore(
    subscribeMarketTrends,
    getLiveMarketTrendsSnapshot,
    getLiveMarketTrendsSnapshot,
  );
  useEffect(() => {
    if (!enabled) return;
    void fetchLiveMarketTrendsSnapshot();
  }, [enabled]);
  return enabled && live ? live : fallbackSnapshot;
}

export function seedLiveMarketTrendsSnapshotForTest(snapshot: MarketTrendsSnapshot | null): void {
  marketTrendsStoreEpoch += 1;
  inflightMarketTrendsFetch = null;
  if (snapshot) {
    marketTrendsSeededForTest = true;
    marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_TTL_MS;
    liveMarketTrendsSnapshot = snapshot;
  } else {
    marketTrendsSeededForTest = false;
    marketTrendsNextFetchAt = 0;
    liveMarketTrendsSnapshot = null;
  }
  emitMarketTrendsChange();
}
