import {
  communityHeat,
  communityTopics,
  isDisplayableCommunityItem,
  type CommunityFeedItem,
  type CommunityFeedType,
  type CommunityHotTopic,
} from './gameCommunityFeedData';

// Same rule as communityCover in gameCommunityExplore (kept here so the two modules do not import each other).
const hasCover = (item: CommunityFeedItem) => Boolean(item.images?.[0] && /^https:\/\//.test(item.images[0]));

export const COMMUNITY_RANK_VERSION = 'score-v1';

export const COMMUNITY_RANKING = {
  halfLife: { trend: 7, platform: 10, earnings: 14, howto: 30 },
  evergreenHalfLife: 60,
  freshnessFloor: 0.08,
  engagementWeight: 0.6,
  noEngagementPercentile: { official: 0.5, evergreen: 0.5, hot: 0.3 },
  imageBonus: 0.15,
  earningsNumberBonus: 0.25,
  primaryBonus: 0.1,
  reportedBonus: -0.1,
  languageWeight: { match: 1.0, other: 1.0, unreadable: 1.0 },
  regionMatch: 1.3,
  followedPlatform: 1.3,
  followedTopic: 1.3,
  seenPenalty: 0.5,
  typeWeight: { earnings: 1.15, trend: 1.1, howto: 1.0, platform: 0.9 },
  diversityWindow: 10,
  caps: { source: 1, topic: 2, platform: 3, type: 4 },
  diversityDecay: 0.55,
  adjacentTypePenalty: 0.5,
  minTypes: ['earnings', 'platform', 'howto', 'trend'],
  firstScreenSize: 10,
  feedPoolSize: 80,
  boardPoolSize: 60,
  newEntryDays: 3,
  newEntryBoost: 1.2,
  newEntryFirstScreenCap: 2,
  minimumSiteEngagementCount: 5,
  hotPostHalfLife: 10,
  hotPostCaps: { source: 1, topic: 2 },
  topicMinimumCount: 2,
  topicTopCount: 3,
  topicRecentDays: 14,
  topicLogOffset: 2,
  exploreCaps: { source: 1, topic: 1, platform: 3, type: 3 },
  relatedTopicCount: 3,
} as const;

export type CommunityReader = {
  region: string | null;
  followedPlatforms: ReadonlySet<string>;
  followedTopics: ReadonlySet<string>;
  seen: ReadonlySet<string> | null;
  now: Date;
};

const DAY_MS = 86_400_000;
const chineseZones = new Set(['Shanghai', 'Chongqing', 'Harbin', 'Urumqi', 'Hong_Kong', 'Macau', 'Taipei']);
const americanZones = new Set([
  'New_York', 'Chicago', 'Denver', 'Phoenix', 'Los_Angeles', 'Anchorage', 'Detroit', 'Boise',
  'Adak', 'Atka', 'Fort_Wayne', 'Indianapolis', 'Knox_IN', 'Louisville', 'Menominee',
  'Metlakatla', 'Nome', 'Sitka', 'Yakutat', 'Juneau', 'Shiprock',
]);

/** Best-effort region inference; unrelated American time zones must not become US readers. */
export function communityReaderRegion(timeZone?: string): string | null {
  try {
    const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone.startsWith('Asia/') && chineseZones.has(zone.slice(5))) return 'cn';
    if (zone === 'Pacific/Honolulu' || zone.startsWith('US/')
      || (zone.startsWith('America/') && (americanZones.has(zone.slice(8))
        || /^America\/(Indiana|Kentucky|North_Dakota)\//.test(zone)))) return 'us';
    if (zone === 'Asia/Seoul') return 'kr';
    if (zone === 'Asia/Tokyo') return 'jp';
    if (zone === 'Europe/London') return 'uk';
    if (zone === 'Europe/Istanbul') return 'tr';
    if (zone.startsWith('Europe/')) return 'eu';
    return null;
  } catch {
    return null;
  }
}

const socialHosts = new Set([
  'x.com', 'twitter.com', 'reddit.com', 'news.ycombinator.com', 'v2ex.com',
  'bilibili.com', 'store.steampowered.com', 'taptap.cn',
]);

/** Social authors/boards share a source; other publications share their domain. */
export function communitySourceKey(item: CommunityFeedItem): string {
  const host = item.sourceUrl.replace(/^https:\/\/(www\.)?/, '').split('/')[0];
  return socialHosts.has(host) ? item.sourceName.split(/[·（(@]/)[0].trim().toLowerCase() : host;
}

const siteGroup = (item: CommunityFeedItem): string => item.sourceSite === 'hackernews' ? 'hn' : item.sourceSite;

function engagementPercentiles(items: readonly CommunityFeedItem[]): (item: CommunityFeedItem) => number {
  const bySite = new Map<string, number[]>();
  const all: number[] = [];
  for (const item of items) {
    const heat = communityHeat(item);
    if (heat <= 0) continue;
    const site = siteGroup(item);
    const pool = bySite.get(site) ?? [];
    pool.push(heat);
    bySite.set(site, pool);
    all.push(heat);
  }
  return item => {
    const heat = communityHeat(item);
    if (heat <= 0) return COMMUNITY_RANKING.noEngagementPercentile[item.signal];
    const site = bySite.get(siteGroup(item)) ?? [];
    const pool = site.length < COMMUNITY_RANKING.minimumSiteEngagementCount ? all : site;
    if (!pool.length) return COMMUNITY_RANKING.noEngagementPercentile[item.signal];
    let below = 0;
    let equal = 0;
    for (const value of pool) {
      if (value < heat) below += 1;
      if (value === heat) equal += 1;
    }
    return (below + 0.5 * equal) / pool.length;
  };
}

/** Midrank percentile of original engagement, pooled globally for sites with fewer than five measured posts. */
export function communityEngagementPercentile(item: CommunityFeedItem, items: readonly CommunityFeedItem[]): number {
  return engagementPercentiles(items.filter(isDisplayableCommunityItem))(item);
}

function age(date: string, reader: CommunityReader): number {
  return Math.max(0, Math.floor((reader.now.getTime() - Date.parse(date)) / DAY_MS));
}

function freshness(item: CommunityFeedItem, reader: CommunityReader, floor: number): number {
  const halfLife = item.signal === 'evergreen' ? COMMUNITY_RANKING.evergreenHalfLife : COMMUNITY_RANKING.halfLife[item.type];
  return Math.max(floor, 0.5 ** (age(item.publishedAt, reader) / halfLife));
}

const numberInTitle = /(\$|¥|￥|€|£|\d[\d,.]*\s*(万|亿|k|K|M|million|美元|元|%|倍|份|款|人|次))/;

function quality(item: CommunityFeedItem, percentile: (item: CommunityFeedItem) => number): number {
  return 1 + COMMUNITY_RANKING.engagementWeight * percentile(item)
    + (item.images?.length ? COMMUNITY_RANKING.imageBonus : 0)
    + (item.type === 'earnings' && numberInTitle.test(`${item.title['zh-CN']} ${item.title.en}`) ? COMMUNITY_RANKING.earningsNumberBonus : 0)
    + (item.sourceType === 'reported' ? COMMUNITY_RANKING.reportedBonus : COMMUNITY_RANKING.primaryBonus);
}

function regionMatch(item: CommunityFeedItem, reader: CommunityReader): number {
  return reader.region !== null && item.region === reader.region ? COMMUNITY_RANKING.regionMatch : 1;
}

function readerMatch(item: CommunityFeedItem, reader: CommunityReader, includeSeen = true): number {
  return COMMUNITY_RANKING.languageWeight.match * regionMatch(item, reader)
    * (reader.followedPlatforms.has(item.gamePlatform) ? COMMUNITY_RANKING.followedPlatform : 1)
    * (item.topicId && reader.followedTopics.has(item.topicId) ? COMMUNITY_RANKING.followedTopic : 1)
    * (includeSeen && reader.seen?.has(item.id) ? COMMUNITY_RANKING.seenPenalty : 1);
}

// The reference boards and related posts use the base score. Only the main feed adds type and intake boosts.
function scorer(items: readonly CommunityFeedItem[], reader: CommunityReader, floor = 0, includeSeen = true) {
  const percentile = engagementPercentiles(items);
  return (item: CommunityFeedItem): number => quality(item, percentile) * freshness(item, reader, floor) * readerMatch(item, reader, includeSeen);
}

type Scored = { item: CommunityFeedItem; score: number; newEntry?: boolean };
type Caps = Partial<Record<'source' | 'topic' | 'platform' | 'type', number>>;

function compareItems(a: CommunityFeedItem, b: CommunityFeedItem): number {
  return b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id);
}

function compareScores(a: Scored, b: Scored): number {
  return b.score - a.score || compareItems(a.item, b.item);
}

function keys(item: CommunityFeedItem): Record<keyof Caps, string> {
  return { source: communitySourceKey(item), topic: item.topicId || `none-${item.id}`, platform: item.gamePlatform, type: item.type };
}

/** Soft caps intentionally allow repeats when the remaining alternatives score too poorly. */
function diversify(scored: Scored[], limit: number, caps: Caps, options: {
  initial?: Scored[];
  minTypes?: readonly CommunityFeedType[];
  screenSize?: number;
  newEntryBoost?: boolean;
} = {}): Scored[] {
  const pool = [...scored];
  const out = [...(options.initial ?? [])];
  const initialLength = out.length;
  const screenSize = options.screenSize ?? COMMUNITY_RANKING.firstScreenSize;
  let boostedOnScreen = 0;
  while (pool.length && out.length - initialLength < limit) {
    const recent = out.slice(-(COMMUNITY_RANKING.diversityWindow - 1));
    const missing = (options.minTypes ?? []).filter(type => !out.some(row => row.item.type === type));
    const mustFillTypes = out.length < screenSize && missing.length && screenSize - out.length <= missing.length;
    const candidates = mustFillTypes ? pool.filter(row => missing.includes(row.item.type)) : pool;
    const adjusted = (row: Scored): number => {
      let penalty = 0;
      const rowKeys = keys(row.item);
      for (const dimension of Object.keys(caps) as (keyof Caps)[]) {
        const count = recent.filter(other => keys(other.item)[dimension] === rowKeys[dimension]).length;
        const cap = caps[dimension]!;
        if (count >= cap) penalty += count - cap + 1;
      }
      if (out.at(-1)?.item.type === row.item.type) penalty += COMMUNITY_RANKING.adjacentTypePenalty;
      const boost = options.newEntryBoost && row.newEntry
        && (out.length >= screenSize || boostedOnScreen < COMMUNITY_RANKING.newEntryFirstScreenCap);
      return row.score * (boost ? COMMUNITY_RANKING.newEntryBoost : 1) * COMMUNITY_RANKING.diversityDecay ** penalty;
    };
    let best: Scored | undefined;
    let bestScore = -Infinity;
    for (const row of candidates.length ? candidates : pool) {
      const score = adjusted(row);
      if (!best || score > bestScore || (score === bestScore && compareItems(row.item, best.item) < 0)) {
        best = row;
        bestScore = score;
      }
    }
    const selected = best!;
    if (options.newEntryBoost && selected.newEntry && out.length < screenSize
      && boostedOnScreen < COMMUNITY_RANKING.newEntryFirstScreenCap) boostedOnScreen += 1;
    pool.splice(pool.indexOf(selected), 1);
    out.push(selected);
  }
  return out;
}

function isNewEntry(item: CommunityFeedItem, reader: CommunityReader): boolean {
  if (!item.addedAt || reader.seen?.has(item.id)) return false;
  const elapsed = reader.now.getTime() - Date.parse(item.addedAt);
  return elapsed >= 0 && elapsed <= COMMUNITY_RANKING.newEntryDays * DAY_MS;
}

/** `limit` is the first-screen type-coverage budget, never a truncation of the returned feed. */
export function rankCommunityFeed(items: readonly CommunityFeedItem[], reader: CommunityReader,
  options: { typeFilter?: CommunityFeedType | null; limit?: number } = {}): CommunityFeedItem[] {
  const shown = items.filter(isDisplayableCommunityItem);
  const candidates = shown.filter(item => !options.typeFilter || item.type === options.typeFilter);
  const today = reader.now.toISOString().slice(0, 10);
  const globalPin = shown.filter(item => item.pin && /^\d{4}-\d{2}-\d{2}$/.test(item.pin.until) && item.pin.until >= today)
    .sort((a, b) => b.pin!.until.localeCompare(a.pin!.until) || a.id.localeCompare(b.id))[0];
  const pin = globalPin && candidates.includes(globalPin) ? globalPin : undefined;
  const score = scorer(shown, reader, options.typeFilter ? COMMUNITY_RANKING.freshnessFloor : 0);
  const scored = candidates.filter(item => item.id !== pin?.id).map(item => ({
    item,
    score: score(item) * (options.typeFilter ? 1 : COMMUNITY_RANKING.typeWeight[item.type]),
    newEntry: isNewEntry(item, reader),
  }));
  const withBoost = (row: Scored): Scored => ({ ...row, score: row.score * (row.newEntry ? COMMUNITY_RANKING.newEntryBoost : 1) });
  scored.sort((a, b) => compareScores(withBoost(a), withBoost(b)));
  const screenSize = Math.max(0, Math.floor(options.limit ?? COMMUNITY_RANKING.firstScreenSize));
  const caps: Caps = { ...COMMUNITY_RANKING.caps };
  if (options.typeFilter) delete caps.type;
  const ranked = diversify(scored.slice(0, COMMUNITY_RANKING.feedPoolSize), COMMUNITY_RANKING.feedPoolSize, caps, {
    initial: pin ? [{ item: pin, score: Infinity }] : [],
    minTypes: options.typeFilter ? [] : COMMUNITY_RANKING.minTypes,
    screenSize,
    newEntryBoost: true,
  }).concat(scored.slice(COMMUNITY_RANKING.feedPoolSize)).map(row => row.item);
  if (options.typeFilter && !ranked.slice(0, COMMUNITY_RANKING.firstScreenSize).some(item => item.featured)) {
    const featured = [...scored].filter(row => row.item.featured).sort((a, b) => compareScores(withBoost(a), withBoost(b)))[0]?.item;
    if (featured) {
      ranked.splice(ranked.indexOf(featured), 1);
      ranked.splice(Math.min(COMMUNITY_RANKING.firstScreenSize - 1, ranked.length), 0, featured);
    }
  }
  return ranked;
}

function inWindow(items: CommunityFeedItem[], days: number): CommunityFeedItem[] {
  const newest = items.reduce((latest, item) => item.publishedAt > latest ? item.publishedAt : latest, '');
  if (!newest) return [];
  const since = new Date(Date.parse(newest) - days * DAY_MS).toISOString().slice(0, 10);
  return items.filter(item => item.publishedAt >= since);
}

export function rankCommunityHotPosts(items: readonly CommunityFeedItem[], reader: CommunityReader, days: number, limit: number): CommunityFeedItem[] {
  const shown = items.filter(isDisplayableCommunityItem);
  const percentile = engagementPercentiles(shown);
  const scored = inWindow(shown, days).filter(item => communityHeat(item) > 0).map(item => ({
    item, score: percentile(item) * 0.5 ** (age(item.publishedAt, reader) / COMMUNITY_RANKING.hotPostHalfLife) * regionMatch(item, reader),
  })).sort(compareScores);
  return diversify(scored.slice(0, COMMUNITY_RANKING.boardPoolSize), limit, COMMUNITY_RANKING.hotPostCaps).map(row => row.item);
}

export function rankCommunityHotTopics(items: readonly CommunityFeedItem[], reader: CommunityReader, days: number, limit: number): CommunityHotTopic[] {
  const shown = items.filter(isDisplayableCommunityItem);
  const score = scorer(shown, reader, 0, false);
  const groups = new Map<string, CommunityFeedItem[]>();
  for (const item of inWindow(shown, days)) {
    if (!item.topicId || !communityTopics[item.topicId]) continue;
    const group = groups.get(item.topicId) ?? [];
    group.push(item);
    groups.set(item.topicId, group);
  }
  return [...groups.entries()].filter(([, group]) => group.length >= COMMUNITY_RANKING.topicMinimumCount).map(([id, group]) => {
    const ranked = group.map(item => ({ item, score: score(item) })).sort(compareScores);
    const top = ranked.slice(0, COMMUNITY_RANKING.topicTopCount);
    const recent = group.filter(item => age(item.publishedAt, reader) <= COMMUNITY_RANKING.topicRecentDays).length;
    return {
      id, heat: top.reduce((sum, row) => sum + row.score, 0) / top.length * Math.log(COMMUNITY_RANKING.topicLogOffset + recent),
      count: group.length, lead: ranked[0].item,
      image: ranked.find(row => row.item.images?.length)?.item.images?.[0] ?? null,
    };
  }).sort((a, b) => b.heat - a.heat || b.count - a.count || a.id.localeCompare(b.id)).slice(0, Math.max(0, limit));
}

export function rankCommunityExploreCards(items: readonly CommunityFeedItem[], reader: CommunityReader, limit = 8): { item: CommunityFeedItem; rank: number }[] {
  const shown = items.filter(isDisplayableCommunityItem);
  const score = scorer(shown, reader);
  const scored = shown.filter(item => hasCover(item)).map(item => ({ item, score: score(item) })).sort(compareScores);
  return diversify(scored.slice(0, COMMUNITY_RANKING.boardPoolSize), limit, COMMUNITY_RANKING.exploreCaps)
    .map((row, index) => ({ item: row.item, rank: index + 1 }));
}

export function rankRelatedCommunityPosts(item: CommunityFeedItem, items: readonly CommunityFeedItem[], reader: CommunityReader, limit = 5): CommunityFeedItem[] {
  const shown = items.filter(isDisplayableCommunityItem);
  const others = shown.filter(other => other.id !== item.id
    && ((item.topicId && other.topicId === item.topicId) || other.gamePlatform === item.gamePlatform));
  const unseen = others.filter(other => !reader.seen?.has(other.id));
  const candidates = unseen.length ? unseen : others;
  const score = scorer(shown, reader, COMMUNITY_RANKING.freshnessFloor);
  const ranked = candidates.map(item => ({ item, score: score(item) })).sort(compareScores).map(row => row.item);
  const sameTopic = ranked.filter(other => item.topicId && other.topicId === item.topicId);
  const samePlatform = ranked.filter(other => other.gamePlatform === item.gamePlatform && !sameTopic.includes(other));
  const howto = samePlatform.filter(other => other.type === 'howto');
  const rest = samePlatform.filter(other => other.type !== 'howto');
  const out = sameTopic.slice(0, Math.min(COMMUNITY_RANKING.relatedTopicCount, Math.max(0, limit)));
  if (out.length < limit && !out.some(other => other.type !== item.type)) {
    const different = [...howto, ...rest].find(other => other.type !== item.type);
    if (different) out.push(different);
  }
  for (const other of [...sameTopic.slice(COMMUNITY_RANKING.relatedTopicCount), ...howto, ...rest]) {
    if (out.length >= limit) break;
    if (!out.includes(other)) out.push(other);
  }
  return out;
}
