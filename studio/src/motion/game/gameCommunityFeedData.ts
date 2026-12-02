// The Community tab of Discover templates: a dated feed of public posts that people who make games follow —
// who earned what with which small game, platform programs and rules, publishing how-tos and what is trending.
// Every item is an index entry: our own short title and summary plus a link to the original. Full text is
// never copied, and an item is shown only after someone read the source and checked the facts in its title.
//
// TODO(backend): serve these from `GET /motion-api/games/community-feed` (same fields, newest first, with
// `type`, `gamePlatform` and `region` query filters) so the daily collection job can add and retire items
// without a Studio release. Until then the bundled list below is the whole data source.
import feedData from './game-community-feed.json';

export type CommunityFeedType = 'earnings' | 'platform' | 'howto' | 'trend';
export type CommunityFeedSourceType = 'primary' | 'official' | 'reported';
export type CommunityFeedSignal = 'hot' | 'official' | 'evergreen';
export type CommunityFeedGamePlatform =
  | 'wechat' | 'douyin' | 'taptap' | 'telegram' | 'itch' | 'steam' | 'web' | 'roblox' | 'poki' | 'crazygames'
  | 'youtube' | 'discord' | 'mobile' | 'multi';

/** One feed item. Field names match the planned API response. */
export type CommunityFeedItem = {
  id: string;
  type: CommunityFeedType;
  /** Our own wording, never the original headline copied over. */
  title: { en: string; 'zh-CN': string };
  summary: { en: string; 'zh-CN': string };
  sourceUrl: string;
  sourceName: string;
  /** Where the original lives (x, reddit, bilibili, official, ...). Display only. */
  sourceSite: string;
  /** primary: the person it is about; official: the platform itself; reported: someone else's account of it. */
  sourceType: CommunityFeedSourceType;
  /** Language of the original, as a BCP 47 primary tag. */
  lang: string;
  /** Where the author or programme is based: `global`, or a lower-case region code. */
  region: string;
  /** The game platform the item is about. */
  gamePlatform: CommunityFeedGamePlatform;
  genre?: string | null;
  /** When the original was published (YYYY-MM-DD). */
  publishedAt: string;
  /** Why it was admitted: hot on its platform, published by the platform, or a long-cited reference. */
  signal: CommunityFeedSignal;
  /** Counts read on the original on `readAt`; null when the source does not show one. */
  engagement?: { likes: number | null; views: number | null; comments: number | null; readAt: string } | null;
  /** True when an amount in the title is only the author's own claim. */
  selfReported: boolean;
  /** True only after someone read the source and confirmed the facts in the title. */
  verified: boolean;
  /** When the item entered this feed (YYYY-MM-DD). Shown as the feed's last update; the order follows `publishedAt`. */
  addedAt?: string;
};

export const COMMUNITY_FEED_TYPES: CommunityFeedType[] = ['earnings', 'platform', 'howto', 'trend'];

const allItems = feedData as CommunityFeedItem[];

/** Whether an item may be shown: it needs a link to the original and a confirmed read of it. */
export function isDisplayableCommunityItem(item: CommunityFeedItem): boolean {
  return /^https:\/\//.test(item.sourceUrl) && item.verified === true && /^\d{4}-\d{2}-\d{2}$/.test(item.publishedAt);
}

export type CommunityFeedFilters = { type: CommunityFeedType | 'all'; gamePlatform: string; region: string };

export const defaultCommunityFilters: CommunityFeedFilters = { type: 'all', gamePlatform: 'all', region: 'all' };

/** Displayable items matching the filters, newest first; equal dates keep catalogue order. */
export function communityFeed(filters: CommunityFeedFilters = defaultCommunityFilters, items: CommunityFeedItem[] = allItems): CommunityFeedItem[] {
  return items
    .filter(isDisplayableCommunityItem)
    .filter(item => filters.type === 'all' || item.type === filters.type)
    .filter(item => filters.gamePlatform === 'all' || item.gamePlatform === filters.gamePlatform)
    .filter(item => filters.region === 'all' || item.region === filters.region)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt) || a.index - b.index)
    .map(entry => entry.item);
}

/** Values of one field that occur in displayable items, most common first, so a filter never offers an empty choice. */
export function communityFeedFacet(field: 'gamePlatform' | 'region', items: CommunityFeedItem[] = allItems): string[] {
  const counts = new Map<string, number>();
  for (const item of items.filter(isDisplayableCommunityItem)) counts.set(item[field], (counts.get(item[field]) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value]) => value);
}

export function communityFeedTypeCounts(items: CommunityFeedItem[] = allItems): Record<CommunityFeedType | 'all', number> {
  const shown = items.filter(isDisplayableCommunityItem);
  const counts = { all: shown.length, earnings: 0, platform: 0, howto: 0, trend: 0 };
  for (const item of shown) counts[item.type] += 1;
  return counts;
}

/** The largest count the source showed, with the label it belongs to; null when it showed none. */
export function communityEngagement(item: CommunityFeedItem): { kind: 'views' | 'likes' | 'comments'; value: number } | null {
  const e = item.engagement;
  if (!e) return null;
  if (typeof e.views === 'number' && e.views > 0) return { kind: 'views', value: e.views };
  if (typeof e.likes === 'number' && e.likes > 0) return { kind: 'likes', value: e.likes };
  if (typeof e.comments === 'number' && e.comments > 0) return { kind: 'comments', value: e.comments };
  return null;
}

export function formatCommunityCount(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  } catch {
    return String(value);
  }
}

/** Display names of the game platforms. Product names are not translated. */
export const communityGamePlatformLabels: Record<CommunityFeedGamePlatform, string> = {
  wechat: 'WeChat Mini Games',
  douyin: 'Douyin Mini Games',
  taptap: 'TapTap',
  telegram: 'Telegram',
  itch: 'itch.io',
  steam: 'Steam',
  web: 'Web',
  roblox: 'Roblox',
  poki: 'Poki',
  crazygames: 'CrazyGames',
  youtube: 'YouTube Playables',
  discord: 'Discord Activities',
  mobile: 'App stores',
  multi: 'Several platforms',
};

/** Region labels as translation keys; unknown codes fall back to the upper-cased code. */
export const communityRegionLabels: Record<string, string> = {
  global: 'Global',
  cn: 'China',
  us: 'United States',
  jp: 'Japan',
  kr: 'South Korea',
  sea: 'Southeast Asia',
  tr: 'Türkiye',
  eu: 'Europe',
  in: 'India',
  br: 'Brazil',
  uk: 'United Kingdom',
  ng: 'Nigeria',
};

/** Consecutive items published on the same day, in feed order, so the list reads as a timeline. */
export function groupCommunityFeedByDay(items: CommunityFeedItem[]): { date: string; items: CommunityFeedItem[] }[] {
  const groups: { date: string; items: CommunityFeedItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.date === item.publishedAt) last.items.push(item);
    else groups.push({ date: item.publishedAt, items: [item] });
  }
  return groups;
}

/** A day heading in the reader's language; the year appears only when it is not the current one. */
export function formatCommunityDay(date: string, locale: string, now = new Date()): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC', month: 'short', day: 'numeric',
      ...(parsed.getUTCFullYear() === now.getFullYear() ? { weekday: 'short' as const } : { year: 'numeric' as const }),
    }).format(parsed);
  } catch {
    return date;
  }
}

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

/** The latest `addedAt` among displayable items; null when none carries one. */
export function newestCommunityAddedAt(items: CommunityFeedItem[] = allItems): string | null {
  let newest: string | null = null;
  for (const item of items.filter(isDisplayableCommunityItem)) {
    if (item.addedAt && dayPattern.test(item.addedAt) && (!newest || item.addedAt > newest)) newest = item.addedAt;
  }
  return newest;
}

const SEEN_KEY = 'openmotion.game.community.seenIds';

/** Ids this browser had already been shown when the tab was last opened; null on a first visit or without storage. */
export function readCommunitySeenIds(): Set<string> | null {
  try {
    const raw = globalThis.localStorage?.getItem(SEEN_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === 'string')) : null;
  } catch {
    return null;
  }
}

/** Remember the current feed as seen. Only ids in the feed are kept, so the record never outgrows it. */
export function writeCommunitySeenIds(items: CommunityFeedItem[] = allItems): void {
  try {
    globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify(items.filter(isDisplayableCommunityItem).map(item => item.id)));
  } catch { /* Private mode: the marks simply do not persist. */ }
}

/** Ids not shown on the last visit. A first visit marks nothing: everything would be new, which says nothing. */
export function newCommunityItemIds(seen: Set<string> | null, items: CommunityFeedItem[] = allItems): Set<string> {
  const ids = new Set<string>();
  if (!seen) return ids;
  for (const item of items.filter(isDisplayableCommunityItem)) if (!seen.has(item.id)) ids.add(item.id);
  return ids;
}

/** Whether the tab should show its "new" dot: it was never opened, or it holds items the last visit did not. */
export function hasUnseenCommunityItems(items: CommunityFeedItem[] = allItems, seen: Set<string> | null = readCommunitySeenIds()): boolean {
  const shown = items.filter(isDisplayableCommunityItem);
  if (shown.length === 0) return false;
  return !seen || shown.some(item => !seen.has(item.id));
}
