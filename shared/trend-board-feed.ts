// Shared contract and strict runtime validator for OpenGame's live market trend board feed
// and default hosted R2 feed locations.
//
// Separation boundary:
// 1. Live trend feeds are served from `https://releases.open-design.ai/open-game/feeds/*` through
//    local Studio proxy endpoints (`/motion-api/games/trend-board` & `/motion-api/games/market-trends`)
//    and are NEVER mixed into `templates.game` source archives or Explore's template masonry grid.
// 2. Every item is strictly validated before entering memory or UI state: blocked age ratings,
//    malformed tiers, duplicate IDs, oversized payloads, non-slug tags, and non-public/non-HTTPS
//    icon URLs are rejected.

export const DEFAULT_OPENGAME_FEED_ORIGIN = 'https://releases.open-design.ai/open-game/feeds';
export const DEFAULT_EXTERNAL_PLAYABLE_FEED_URL = `${DEFAULT_OPENGAME_FEED_ORIGIN}/external-playable-games.json`;
export const DEFAULT_MARKET_TRENDS_FEED_URL = `${DEFAULT_OPENGAME_FEED_ORIGIN}/game-market-trends.json`;
export const DEFAULT_TREND_BOARD_FEED_URL = `${DEFAULT_OPENGAME_FEED_ORIGIN}/game-trend-board.json`;

export const TREND_BOARD_TIERS = ['S', 'A', 'B', 'C'] as const;
export type ProductTrendBoardTier = (typeof TREND_BOARD_TIERS)[number];

export type ProductTrendBoardAgeRating = 'all' | '12+' | '16+';

export interface ProductTrendBoardItem {
  canonicalId: string;
  title: string;
  tier: ProductTrendBoardTier;
  ageRating: ProductTrendBoardAgeRating;
  trendScore7d: number;
  trendScore1d: number | null;
  rankDelta7d: number | null;
  isNewEntry: boolean;
  pinnedRank: number | null;
  primaryPlatform: string;
  platforms: string[];
  regions: string[];
  embedPlayable: boolean;
  iconUrl: string | null;
  trendReason: string;
  tags: Record<string, string[]>;
}

export interface ProductTrendBoardCatalog {
  schemaVersion: 1;
  generatedAt: string;
  snapshotDate: string;
  surface: 'trend_board';
  totalPublished: number;
  items: ProductTrendBoardItem[];
}

export const MAX_TREND_BOARD_ITEMS = 500;
const VALID_TIERS = new Set<string>(TREND_BOARD_TIERS);
const VALID_AGE_RATINGS = new Set<string>(['all', '12+', '16+']);
const SAFE_CANONICAL_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}._:\u2013\u2014-]{0,159}$/u;
const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_STRING_LENGTH = 240;
const MAX_TAG_AXES = 8;
const MAX_TAGS_PER_AXIS = 12;

function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    !lower
    || !lower.includes('.')
    || lower === 'localhost'
    || lower.endsWith('.localhost')
    || lower.endsWith('.local')
    || lower.endsWith('.internal')
    || lower.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (lower.includes(':')) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return (
    a === 0
    || a === 10
    || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224
  );
}

/**
 * Normalize and validate an external feed or icon URL: strictly public HTTPS with no embedded
 * credentials, non-default ports, single-label/loopback/internal hostnames, or non-public IP ranges.
 */
export function normalizeSafePublicHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    if (isPrivateOrLocalHost(parsed.hostname)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function isSafePublicHttpsUrl(value: unknown): value is string {
  return normalizeSafePublicHttpsUrl(value) !== null;
}

function normalizeSlugList(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const normalized = entry.trim().toLowerCase();
    if (!SAFE_SLUG_RE.test(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeTags(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  let axisCount = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().toLowerCase();
    if (
      !SAFE_SLUG_RE.test(cleanKey)
      || cleanKey === '__proto__'
      || cleanKey === 'constructor'
      || cleanKey === 'prototype'
    ) {
      continue;
    }
    const list = normalizeSlugList(value, MAX_TAGS_PER_AXIS);
    if (list.length === 0) continue;
    out[cleanKey] = list;
    axisCount += 1;
    if (axisCount >= MAX_TAG_AXES) break;
  }
  return out;
}

function roundScore(value: number): number {
  return Math.round(value * 10) / 10;
}

export function parseProductTrendBoardCatalog(payload: unknown): ProductTrendBoardCatalog | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const candidate = payload as Partial<ProductTrendBoardCatalog>;
  if (candidate.schemaVersion !== 1 || !Array.isArray(candidate.items)) return null;

  const seenIds = new Set<string>();
  const items: ProductTrendBoardItem[] = [];
  for (const raw of candidate.items) {
    if (items.length >= MAX_TREND_BOARD_ITEMS) break;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Partial<ProductTrendBoardItem>;
    const canonicalId = typeof entry.canonicalId === 'string' ? entry.canonicalId.trim() : '';
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, MAX_STRING_LENGTH) : '';
    const tier = typeof entry.tier === 'string' && VALID_TIERS.has(entry.tier)
      ? (entry.tier as ProductTrendBoardTier)
      : null;
    const ageRating = typeof entry.ageRating === 'string' && VALID_AGE_RATINGS.has(entry.ageRating)
      ? (entry.ageRating as ProductTrendBoardAgeRating)
      : null;
    if (!canonicalId || !SAFE_CANONICAL_ID_RE.test(canonicalId) || seenIds.has(canonicalId)) continue;
    if (!title || !tier || !ageRating) continue;

    seenIds.add(canonicalId);
    const platforms = normalizeSlugList(entry.platforms, 12);
    const primaryPlatformRaw = typeof entry.primaryPlatform === 'string'
      ? entry.primaryPlatform.trim().toLowerCase()
      : '';
    const primaryPlatform = SAFE_SLUG_RE.test(primaryPlatformRaw) ? primaryPlatformRaw : (platforms[0] || 'web');
    if (!platforms.includes(primaryPlatform) && platforms.length < 12) {
      platforms.unshift(primaryPlatform);
    }
    const regions = normalizeSlugList(entry.regions, 8);
    const rawScore7d = typeof entry.trendScore7d === 'number' && Number.isFinite(entry.trendScore7d)
      ? Math.max(0, Math.min(1000, entry.trendScore7d))
      : 0;
    const trendScore1d = typeof entry.trendScore1d === 'number' && Number.isFinite(entry.trendScore1d)
      ? roundScore(Math.max(0, Math.min(1000, entry.trendScore1d)))
      : null;
    const rankDelta7d = typeof entry.rankDelta7d === 'number' && Number.isFinite(entry.rankDelta7d)
      ? Math.max(-9999, Math.min(9999, Math.trunc(entry.rankDelta7d)))
      : null;
    const pinnedRank = typeof entry.pinnedRank === 'number' && Number.isInteger(entry.pinnedRank) && entry.pinnedRank > 0
      ? entry.pinnedRank
      : null;

    items.push({
      canonicalId,
      title,
      tier,
      ageRating,
      trendScore7d: roundScore(rawScore7d),
      trendScore1d,
      rankDelta7d,
      isNewEntry: Boolean(entry.isNewEntry),
      pinnedRank,
      primaryPlatform,
      platforms,
      regions,
      embedPlayable: Boolean(entry.embedPlayable),
      iconUrl: normalizeSafePublicHttpsUrl(entry.iconUrl),
      trendReason: typeof entry.trendReason === 'string' ? entry.trendReason.trim().slice(0, MAX_STRING_LENGTH) : '',
      tags: normalizeTags(entry.tags),
    });
  }

  const rawGeneratedAt = typeof candidate.generatedAt === 'string' ? candidate.generatedAt.trim().slice(0, 64) : '';
  const generatedAt = rawGeneratedAt || new Date(0).toISOString();
  const rawSnapshotDate = typeof candidate.snapshotDate === 'string' ? candidate.snapshotDate.trim() : '';
  const generatedDateFallback = rawGeneratedAt.slice(0, 10);
  const snapshotDate = /^\d{4}-\d{2}-\d{2}$/.test(rawSnapshotDate) && rawSnapshotDate !== '1970-01-01'
    ? rawSnapshotDate
    : (/^\d{4}-\d{2}-\d{2}$/.test(generatedDateFallback) && generatedDateFallback !== '1970-01-01'
      ? generatedDateFallback
      : '');
  const totalPublished = typeof candidate.totalPublished === 'number' && Number.isFinite(candidate.totalPublished) && candidate.totalPublished >= items.length
    ? Math.trunc(candidate.totalPublished)
    : items.length;

  return {
    schemaVersion: 1,
    generatedAt,
    snapshotDate,
    surface: 'trend_board',
    totalPublished,
    items,
  };
}

export function emptyProductTrendBoardCatalog(): ProductTrendBoardCatalog {
  return {
    schemaVersion: 1,
    generatedAt: new Date(0).toISOString(),
    snapshotDate: '',
    surface: 'trend_board',
    totalPublished: 0,
    items: [],
  };
}

/**
 * Lightweight structural validation for `game-market-trends.json` payloads fetched on the server
 * before caching or serving to Studio. Studio applies full mechanic-level normalization on top.
 */
export function isValidMarketTrendsFeedPayload(payload: unknown): payload is Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const candidate = payload as Record<string, unknown>;
  if (candidate.schemaVersion !== 1) return false;
  if (!candidate.regions || typeof candidate.regions !== 'object' || Array.isArray(candidate.regions)) return false;
  if (!candidate.regionSamples || typeof candidate.regionSamples !== 'object' || Array.isArray(candidate.regionSamples)) return false;
  if (!Array.isArray(candidate.opportunities)) return false;
  const globalTrends = (candidate.regions as Record<string, unknown>).global;
  return Array.isArray(globalTrends) && globalTrends.length > 0;
}
