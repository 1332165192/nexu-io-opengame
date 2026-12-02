// The Community tab of Discover templates: a dated feed of public posts that people who make games follow —
// who earned what with which small game, platform programs and rules, publishing how-tos and what is trending.
// Every item is an index entry: our own short title and summary plus a link to the original. Full text is
// never copied, and an item is shown only after someone read the source and checked the facts in its title.
//
// TODO(backend): serve these from `GET /motion-api/games/community-feed` (same fields, newest first, with
// `type`, `gamePlatform` and `region` query filters) so the daily collection job can add and retire items
// without a Studio release. Until then the bundled list below is the whole data source.
import type { GameCard } from '../../../../shared/game-contract';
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
  /**
   * What the post says, in our own words: up to six short points per language. Shown when the post is opened, so a
   * reader gets the substance here and goes to the original for the rest.
   */
  keyPoints?: { en: string[]; 'zh-CN': string[] } | null;
  /** One short sentence quoted from the original (200 characters at most), in its own language, shown with the source's name. */
  excerpt?: { text: string; lang: string } | null;
  /** The author's or publisher's avatar on the source site, when the collection step read one. */
  sourceAvatar?: string | null;
  /** Up to four pictures from the original post, shown as its preview and loaded from the source's own host. */
  images?: string[];
  /** The hot topic this item belongs to (a key of `communityTopics`). */
  topicId?: string | null;
  /** When the item entered this feed (YYYY-MM-DD). Shown as the feed's last update; the order follows `publishedAt`. */
  addedAt?: string;
};

export const COMMUNITY_FEED_TYPES: CommunityFeedType[] = ['earnings', 'platform', 'howto', 'trend'];

const allItems = feedData as CommunityFeedItem[];

/** Whether an item may be shown: it needs a link to the original and a confirmed read of it. */
export function isDisplayableCommunityItem(item: CommunityFeedItem): boolean {
  return /^https:\/\//.test(item.sourceUrl) && item.verified === true && /^\d{4}-\d{2}-\d{2}$/.test(item.publishedAt);
}

export type CommunityFeedFilters = {
  type: CommunityFeedType | 'all';
  gamePlatform: string;
  region: string;
  /** One hot topic, or `all`. */
  topicId?: string;
  /** When set, only items from these communities (the reader's followed list). */
  following?: ReadonlySet<string> | null;
};

export const defaultCommunityFilters: CommunityFeedFilters = { type: 'all', gamePlatform: 'all', region: 'all', topicId: 'all', following: null };

/** Displayable items matching the filters, newest first; equal dates keep catalogue order. */
export function communityFeed(filters: CommunityFeedFilters = defaultCommunityFilters, items: CommunityFeedItem[] = allItems): CommunityFeedItem[] {
  return items
    .filter(isDisplayableCommunityItem)
    .filter(item => filters.type === 'all' || item.type === filters.type)
    .filter(item => filters.gamePlatform === 'all' || item.gamePlatform === filters.gamePlatform)
    .filter(item => filters.region === 'all' || item.region === filters.region)
    .filter(item => !filters.topicId || filters.topicId === 'all' || item.topicId === filters.topicId)
    .filter(item => !filters.following || filters.following.has(item.gamePlatform))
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

/** Hot topics: an editorial grouping of items about the same thing. Labels are content, written in two languages. */
export const communityTopics: Record<string, { en: string; 'zh-CN': string }> = {
  'steam-rules': { en: 'Steam review queue and new rules', 'zh-CN': 'Steam 审核排队与新规' },
  'ai-built-overnight': { en: 'Games built with AI overnight', 'zh-CN': 'AI 一晚做出一款游戏' },
  'wechat-minigame-money': { en: 'What WeChat Mini Games really earn', 'zh-CN': '微信小游戏到底能赚多少' },
  'ai-as-gameplay': { en: 'When the AI is the gameplay', 'zh-CN': '把 AI 做成玩法' },
  'roblox-creator-updates': { en: 'New Roblox creator tools', 'zh-CN': 'Roblox 创作者新功能' },
  'web-game-homes': { en: 'New homes for web games', 'zh-CN': '网页小游戏的新去处' },
  'china-licence-filing': { en: 'Licences and filing in China', 'zh-CN': '国内版号与备案' },
  'steam-launch-week-numbers': { en: 'Steam launch-week numbers', 'zh-CN': 'Steam 首周卖了多少' },
  'browser-toys-on-hn': { en: 'Browser toys that hit Hacker News', 'zh-CN': '冲上 HN 的网页小玩具' },
  'ai-made-games-reality': { en: 'What AI-made games actually earn', 'zh-CN': 'AI 做的游戏实际赚多少' },
  'engine-and-tool-updates': { en: 'Engine and tool updates', 'zh-CN': '引擎与工具更新' },
  'steam-demo-wishlist-data': { en: 'Steam demo and wishlist data', 'zh-CN': 'Steam 试玩与愿望单数据' },
  'ai-clone-wave': { en: 'AI clones of unreleased games', 'zh-CN': '游戏还没发售就被 AI 仿做' },
  'mini-game-platform-rules': { en: 'Mini-game platform rules', 'zh-CN': '小游戏平台规则' },
  'apps-in-toss-games': { en: 'Mini games inside Korea\'s Toss app', 'zh-CN': '韩国 Toss 里的小游戏' },
  'douyin-minigame-money': { en: 'What Douyin mini games pay', 'zh-CN': '抖音小游戏怎么分钱' },
  'taptap-ai-maker-jams': { en: 'TapTap\'s AI maker and game jams', 'zh-CN': 'TapTap 制造与创作赛' },
  'game-jams': { en: 'Game jams and contests', 'zh-CN': 'Game Jam 与创作赛' },
  'app-store-rules': { en: 'New app store rules', 'zh-CN': '应用商店新规' },
  'daily-web-puzzles': { en: 'Daily web puzzles', 'zh-CN': '每日一题网页小游戏' },
};

/** A heat index for how much a post was discussed where it was published: comments x30, likes x10, views /100. An index, not a count. */
export function communityHeat(item: CommunityFeedItem): number {
  const e = item.engagement;
  if (!e) return 0;
  return (e.comments ?? 0) * 30 + (e.likes ?? 0) * 10 + Math.round((e.views ?? 0) / 100);
}

export type CommunityHotTopic = { id: string; heat: number; count: number; lead: CommunityFeedItem; image: string | null };

/**
 * Topics ranked by the summed engagement of their items published in the `days` days up to the newest post. The lead item is the
 * most discussed one; the picture is the first any item of the topic carries.
 */
export function communityHotTopics(items: CommunityFeedItem[] = allItems, until?: Date, days = 30, limit = 6): CommunityHotTopic[] {
  const shown = items.filter(isDisplayableCommunityItem);
  // The window ends at the newest post, so a feed that has not been refreshed for a while still shows its topics.
  const since = communityWindowStart(shown, days, until);
  const topics = new Map<string, CommunityFeedItem[]>();
  for (const item of shown) {
    if (!item.topicId || !communityTopics[item.topicId] || item.publishedAt < since) continue;
    topics.set(item.topicId, [...(topics.get(item.topicId) ?? []), item]);
  }
  return [...topics.entries()]
    .map(([id, group]) => {
      const ranked = [...group].sort((a, b) => communityHeat(b) - communityHeat(a) || b.publishedAt.localeCompare(a.publishedAt));
      return {
        id,
        heat: group.reduce((sum, item) => sum + communityHeat(item), 0),
        count: group.length,
        lead: ranked[0],
        image: ranked.find(item => item.images?.length)?.images?.[0] ?? null,
      };
    })
    .sort((a, b) => b.heat - a.heat || b.count - a.count || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** The start of the board window: `days` days before the newest post (or before `until`). */
function communityWindowStart(shown: CommunityFeedItem[], days: number, until?: Date): string {
  const newest = shown.reduce((latest, item) => (item.publishedAt > latest ? item.publishedAt : latest), '');
  const end = until ?? (newest ? new Date(`${newest}T00:00:00Z`) : new Date());
  return new Date(end.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Posts ranked by how much they were discussed where they were published, within the same window as the topics. */
export function communityHotPosts(items: CommunityFeedItem[] = allItems, until?: Date, days = 30, limit = 8): CommunityFeedItem[] {
  const shown = items.filter(isDisplayableCommunityItem);
  const since = communityWindowStart(shown, days, until);
  return shown
    .filter(item => item.publishedAt >= since && communityHeat(item) > 0)
    .sort((a, b) => communityHeat(b) - communityHeat(a) || b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export type CommunitySummary = { id: CommunityFeedGamePlatform; count: number };

/** Communities are the game platforms items are about, most items first. */
export function communityList(items: CommunityFeedItem[] = allItems): CommunitySummary[] {
  return communityFeedFacet('gamePlatform', items)
    .filter(id => id !== 'multi')
    .map(id => ({ id: id as CommunityFeedGamePlatform, count: items.filter(item => isDisplayableCommunityItem(item) && item.gamePlatform === id).length }));
}

export const COMMUNITY_FOLLOW_KEY = 'openmotion.game.community.following';

/**
 * Communities this browser follows.
 * TODO(backend): keep the list on the account (`GET/PUT /motion-api/games/community-follows`) so it follows the
 * reader across devices and can drive notifications. Until then it lives in this browser only.
 */
export function readFollowedCommunities(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(COMMUNITY_FOLLOW_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id in communityGamePlatformLabels) : []);
  } catch {
    return new Set();
  }
}

export function writeFollowedCommunities(ids: ReadonlySet<string>): void {
  try { globalThis.localStorage?.setItem(COMMUNITY_FOLLOW_KEY, JSON.stringify([...ids])); } catch { /* Private mode: follows last for this page only. */ }
}

/** A short date for a card header; the year appears only when it is not the current one. */
export function formatCommunityDate(date: string, locale: string, now = new Date()): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC', month: 'short', day: 'numeric',
      ...(parsed.getUTCFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }),
    }).format(parsed);
  } catch {
    return date;
  }
}

/** The title a reader sees, in their language (English and Simplified Chinese for now). */
export function communityTitle(item: CommunityFeedItem, lang: 'en' | 'zh-CN'): string {
  return item.title[lang];
}

/**
 * Reaction counts a post starts with, taken from what the original post really received: its comments show under
 * the flame. Its likes start the Like count (see `communityLikeBase`). Nothing is invented; the rest start at zero.
 */
export function communityReactionBase(item: CommunityFeedItem, seed = communityDemoLikesEnabled()): Partial<Record<CommunityReactionId, number>> {
  if (!seed) return {};
  // Seeded reaction counts (product decision, 2026-12-02): about a tenth of the post's Like count in all, spread over
  // the six reactions with a stable per-post mix. Not real reactions.
  const hashOf = (key: string) => {
    let hash = 2166136261;
    for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    return hash;
  };
  const likes = communityLikeBase(item, seed);
  const total = Math.max(1, Math.round((likes / 10) * (0.6 + 0.8 * ((hashOf(item.id) % 1000) / 1000))));
  const weights = COMMUNITY_REACTIONS.map(reaction => 1 + (hashOf(`${item.id}:${reaction.id}`) % 9));
  const sum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map(weight => Math.floor((total * weight) / sum));
  let rest = total - counts.reduce((a, b) => a + b, 0);
  for (let index = 0; rest > 0; index = (index + 1) % counts.length, rest--) counts[weights.indexOf(Math.max(...weights))] += 1;
  const out: Partial<Record<CommunityReactionId, number>> = {};
  COMMUNITY_REACTIONS.forEach((reaction, index) => { if (counts[index] > 0) out[reaction.id] = counts[index]; });
  return out;
}

const LIKE_KEY = 'openmotion.game.community.liked';

/**
 * Posts this browser liked on OpenGame (separate from the counts read on the original post).
 * TODO(backend): record likes on the account and return per-item totals (`POST/DELETE
 * /motion-api/games/community-feed/:id/like`), so a like counts for everyone. Until then it is this browser's own mark.
 */
export function readLikedCommunityItems(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(LIKE_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeLikedCommunityItems(ids: ReadonlySet<string>): void {
  try { globalThis.localStorage?.setItem(LIKE_KEY, JSON.stringify([...ids])); } catch { /* Private mode: likes last for this page only. */ }
}

const PENDING_TAB_KEY = 'openmotion.game.community.openTab';

/** Ask the game page to open on the Community tab the next time it shows its templates (used by entries elsewhere). */
export function requestCommunityTab(): void {
  try { globalThis.sessionStorage?.setItem(PENDING_TAB_KEY, '1'); } catch { /* Without storage the entry opens the game page on its default tab. */ }
}

let communityTabRequestedAt = 0;

/**
 * Whether an entry asked for the Community tab. The request is taken out of storage at once, and the answer stays
 * true for a few seconds: the game page's effect runs more than once while it settles, and every run must agree.
 */
export function consumeCommunityTabRequest(now = Date.now()): boolean {
  try {
    if (globalThis.sessionStorage?.getItem(PENDING_TAB_KEY) === '1') {
      globalThis.sessionStorage.removeItem(PENDING_TAB_KEY);
      communityTabRequestedAt = now;
    }
  } catch { /* Without storage there is no request to honour. */ }
  return now - communityTabRequestedAt < 8000;
}

/** Posts to read next: the same topic first, then the same game platform, newest first within each. */
export function relatedCommunityPosts(item: CommunityFeedItem, items: CommunityFeedItem[] = allItems, limit = 5): CommunityFeedItem[] {
  const others = communityFeed(undefined, items).filter(other => other.id !== item.id);
  const sameTopic = item.topicId ? others.filter(other => other.topicId === item.topicId) : [];
  const samePlatform = others.filter(other => other.gamePlatform === item.gamePlatform && !sameTopic.includes(other));
  return [...sameTopic, ...samePlatform].slice(0, limit);
}

// Mini-game platforms that are played in portrait; a post about them suggests portrait games first.
const portraitPlatforms: ReadonlySet<string> = new Set(['wechat', 'douyin', 'mobile', 'telegram']);

/** Playable games to offer beside a post: the same genre first, then games that fit the platform, then the most played. */
export function relatedCommunityGames(item: CommunityFeedItem, games: GameCard[], limit = 3): GameCard[] {
  const score = (game: GameCard) =>
    (item.genre && game.genre === item.genre ? 4 : 0)
    + (portraitPlatforms.has(item.gamePlatform) === (game.orientation === 'portrait') ? 1 : 0);
  return games
    .map((game, index) => ({ game, index, score: score(game) }))
    .sort((a, b) => b.score - a.score || (b.game.plays ?? 0) - (a.game.plays ?? 0) || a.index - b.index)
    .slice(0, limit)
    .map(entry => entry.game);
}

/** Quick reactions a reader can leave on a post. Ids are what tracking and storage use; the emoji is display only. */
export const COMMUNITY_REACTIONS = [
  { id: 'love', emoji: '💖', label: 'Love it' },
  { id: 'unicorn', emoji: '🦄', label: 'One of a kind' },
  { id: 'mindblown', emoji: '🤯', label: 'Mind blown' },
  { id: 'hands', emoji: '🙌', label: 'Well done' },
  { id: 'fire', emoji: '🔥', label: 'On fire' },
  { id: 'money', emoji: '💰', label: 'Money maker' },
] as const;
export type CommunityReactionId = typeof COMMUNITY_REACTIONS[number]['id'];

const REACTION_KEY = 'openmotion.game.community.reactions';
const reactionIds: ReadonlySet<string> = new Set(COMMUNITY_REACTIONS.map(reaction => reaction.id));

/**
 * This browser's reactions, by post id.
 * TODO(backend): store reactions on the account and return per-post totals (`PUT
 * /motion-api/games/community-feed/:id/reactions`), so they count for everyone. Until then only the reader's own show.
 */
export function readCommunityReactions(): Record<string, CommunityReactionId[]> {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(REACTION_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, CommunityReactionId[]> = {};
    for (const [id, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) out[id] = list.filter((entry): entry is CommunityReactionId => typeof entry === 'string' && reactionIds.has(entry));
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCommunityReactions(reactions: Record<string, CommunityReactionId[]>): void {
  try { globalThis.localStorage?.setItem(REACTION_KEY, JSON.stringify(reactions)); } catch { /* Private mode: reactions last for this page only. */ }
}

const TOPIC_FOLLOW_KEY = 'openmotion.game.community.followedTopics';

/** Topics this browser follows. Stored like followed communities, with the same account endpoint still to come. */
export function readFollowedTopics(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(TOPIC_FOLLOW_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id in communityTopics) : []);
  } catch {
    return new Set();
  }
}

export function writeFollowedTopics(ids: ReadonlySet<string>): void {
  try { globalThis.localStorage?.setItem(TOPIC_FOLLOW_KEY, JSON.stringify([...ids])); } catch { /* Private mode: follows last for this page only. */ }
}

/** The picture shown for a post's source: the avatar collected with it, otherwise the source site's own icon. */
export function communitySourceIcon(item: CommunityFeedItem): string | null {
  if (item.sourceAvatar && /^https:\/\//.test(item.sourceAvatar)) return item.sourceAvatar;
  try {
    return `${new URL(item.sourceUrl).origin}/favicon.ico`;
  } catch {
    return null;
  }
}

const PENDING_ENTRY_KEY = 'openmotion.game.community.openTarget';

/** What an entry elsewhere asked the Community tab to show first: one post's detail, or the feed filtered to one topic. */
export type CommunityEntryTarget = { postId: string } | { topicId: string };

/** Fired whenever an entry asks for the Community tab, so a feed that stays mounted can follow the new request. */
export const COMMUNITY_ENTRY_EVENT = 'openmotion:community-entry';

function announceCommunityEntry(): void {
  try { globalThis.dispatchEvent?.(new Event(COMMUNITY_ENTRY_EVENT)); } catch { /* No window outside the browser. */ }
}

function requestCommunityEntry(target: CommunityEntryTarget): void {
  requestCommunityTab();
  try { globalThis.sessionStorage?.setItem(PENDING_ENTRY_KEY, JSON.stringify(target)); } catch { /* Without storage the entry opens the tab on its feed. */ }
  announceCommunityEntry();
}

/** Ask the game page to open on the Community tab with this post's detail showing. */
export function requestCommunityPost(postId: string): void {
  requestCommunityEntry({ postId });
}

/** Ask the game page to open on the Community tab filtered to this hot topic. */
export function requestCommunityTopic(topicId: string): void {
  requestCommunityEntry({ topicId });
}

let communityEntryTarget: CommunityEntryTarget | null = null;
let communityEntryRequestedAt = 0;

/**
 * The post or topic an entry asked for, or null. Like the tab request, it is taken out of storage at once and the
 * answer stays the same for a few seconds, so a feed that mounts more than once while the page settles agrees with
 * itself. Ids that are not in the feed are dropped.
 */
export function consumeCommunityEntryTarget(now = Date.now(), items: CommunityFeedItem[] = allItems): CommunityEntryTarget | null {
  try {
    const raw = globalThis.sessionStorage?.getItem(PENDING_ENTRY_KEY);
    if (raw) {
      globalThis.sessionStorage.removeItem(PENDING_ENTRY_KEY);
      const parsed = JSON.parse(raw) as { postId?: unknown; topicId?: unknown } | null;
      const postId = typeof parsed?.postId === 'string' ? parsed.postId : null;
      const topicId = typeof parsed?.topicId === 'string' ? parsed.topicId : null;
      if (postId && items.some(item => item.id === postId && isDisplayableCommunityItem(item))) communityEntryTarget = { postId };
      else if (topicId && topicId in communityTopics) communityEntryTarget = { topicId };
      else communityEntryTarget = null;
      communityEntryRequestedAt = now;
    }
  } catch { /* Without storage, or with a damaged value, there is no target to honour. */ }
  return communityEntryTarget && now - communityEntryRequestedAt < 4000 ? communityEntryTarget : null;
}

/** Forget any post or topic an earlier entry asked for, so a plain entry opens the tab on its feed. */
export function clearCommunityEntryTarget(): void {
  communityEntryTarget = null;
  try { globalThis.sessionStorage?.removeItem(PENDING_ENTRY_KEY); } catch { /* Nothing stored without storage. */ }
}

/** A plain entry to the tab (View all): drop any earlier post or topic and tell a mounted feed to show its list. */
export function requestCommunityFeed(): void {
  clearCommunityEntryTarget();
  requestCommunityTab();
  announceCommunityEntry();
}

/**
 * Seeded Like counts (product decision, 2026-12-02): a post without likes read from its original starts from a
 * generated count between a few hundred and a few thousand, higher for posts discussed more on their original site.
 * These are not real likes. Remove the seed once the server returns real per-post totals; `?community=real` shows
 * the unseeded counts for checking.
 */
export const COMMUNITY_SEED_LIKES = true;

export function communityDemoLikesEnabled(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('community') === 'real' ? false : COMMUNITY_SEED_LIKES;
}

/** A stable seeded Like count: 200–3,000, scaled by the post's heat. Same post, same number. Not a real count. */
export function communityDemoLikes(item: CommunityFeedItem): number {
  let hash = 2166136261;
  for (const char of item.id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  const jitter = (hash % 1000) / 1000;
  const heat = Math.min(1, Math.log10(1 + communityHeat(item)) / 5);
  return Math.round(200 + (300 + 2500 * heat) * (0.55 + 0.45 * jitter));
}

/** The Like count a post starts with: the likes its original post really received, or zero when it showed none. */
export function communityLikeBase(item: CommunityFeedItem, demo = communityDemoLikesEnabled()): number {
  const likes = item.engagement?.likes;
  if (typeof likes === 'number' && likes > 0) return likes;
  return demo ? communityDemoLikes(item) : 0;
}
