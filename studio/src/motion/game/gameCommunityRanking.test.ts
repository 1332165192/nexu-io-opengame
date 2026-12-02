import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import feedData from './game-community-feed.json';
import { communityCover } from './gameCommunityExplore';
import { type CommunityFeedItem } from './gameCommunityFeedData';
import {
  COMMUNITY_RANK_VERSION,
  communityEngagementPercentile,
  communityReaderRegion,
  communitySourceKey,
  rankCommunityExploreCards,
  rankCommunityFeed,
  rankCommunityHotPosts,
  rankCommunityHotTopics,
  rankRelatedCommunityPosts,
  type CommunityReader,
} from './gameCommunityRanking';

const shipped = feedData as CommunityFeedItem[];
const reader = (patch: Partial<CommunityReader> = {}): CommunityReader => ({
  region: 'cn', followedPlatforms: new Set(), followedTopics: new Set(), seen: null,
  now: new Date('2026-12-02T00:00:00Z'), ...patch,
});
const item = (patch: Partial<CommunityFeedItem> = {}): CommunityFeedItem => ({
  id: 'sample', type: 'earnings', title: { en: 'A title', 'zh-CN': '标题' },
  summary: { en: 'A summary', 'zh-CN': '摘要' }, sourceUrl: 'https://example.com/post',
  sourceName: 'Example', sourceSite: 'blog', sourceType: 'primary', lang: 'en', region: 'us',
  gamePlatform: 'web', publishedAt: '2026-12-02', signal: 'hot', engagement: null,
  selfReported: false, verified: true, ...patch,
});
const measured = (id: string, likes: number, patch: Partial<CommunityFeedItem> = {}): CommunityFeedItem => item({
  id, engagement: { likes, comments: null, views: null, readAt: '2026-12-02' }, ...patch,
});
const ids = (items: CommunityFeedItem[]): string[] => items.map(entry => entry.id);

describe('community ranking', () => {
  it('ships score-v1 and balances the bundled first screen for a CN reader', () => {
    expect(COMMUNITY_RANK_VERSION).toBe('score-v1');
    const ranked = rankCommunityFeed(shipped, reader());
    const first = ranked.slice(0, 10);
    expect(ranked).toHaveLength(shipped.length);
    expect(new Set(first.map(communitySourceKey)).size).toBe(10);
    expect(new Set(first.map(entry => entry.type))).toEqual(new Set(['earnings', 'platform', 'howto', 'trend']));
    expect(first.filter(entry => entry.region === 'cn').length).toBeGreaterThanOrEqual(5);
    expect(['ko', 'ja']).not.toContain(first[0].lang);
  });

  it('ignores display-only counts and never imports seeded Like helpers', () => {
    const source = readFileSync(new URL('./gameCommunityRanking.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/communityDemoLikes|communityLikeBase/);
    const displayCounts = shipped.map((entry, index) => ({ ...entry, displayLikes: 1000000 - index }));
    expect(ids(rankCommunityFeed(displayCounts, reader()))).toEqual(ids(rankCommunityFeed(shipped, reader())));
  });

  it('uses author prefixes on social hosts and domains on other sites', () => {
    for (const host of ['www.reddit.com', 'x.com', 'twitter.com', 'news.ycombinator.com', 'v2ex.com', 'bilibili.com', 'store.steampowered.com', 'www.taptap.cn']) {
      expect(communitySourceKey(item({ sourceUrl: `https://${host}/post`, sourceName: 'Author · original' }))).toBe('author');
    }
    expect(communitySourceKey(item({ sourceUrl: 'https://www.example.com/post', sourceName: 'Someone' }))).toBe('example.com');
    for (const suffix of ['（bio）', '(bio)', '@handle']) {
      expect(communitySourceKey(item({ sourceUrl: 'https://x.com/post', sourceName: `Author ${suffix}` }))).toBe('author');
    }
  });

  it('uses midrank percentiles, merges HN aliases and falls back to all measured posts below five', () => {
    const hn = [10, 20, 20, 40, 50].map((likes, index) => measured(`hn-${index}`, likes, { sourceSite: index % 2 ? 'hn' : 'hackernews' }));
    const other = measured('other', 10000, { sourceSite: 'x' });
    expect(communityEngagementPercentile(hn[1], [...hn, other])).toBe(0.4);
    expect(communityEngagementPercentile(other, [...hn, other])).toBe(5.5 / 6);
    expect(communityEngagementPercentile(item({ signal: 'official' }), hn)).toBe(0.5);
    expect(communityEngagementPercentile(item({ signal: 'evergreen' }), hn)).toBe(0.5);
    expect(communityEngagementPercentile(item(), hn)).toBe(0.3);
  });

  it('honours one unexpired pin through its final day, breaking equal expiry by id', () => {
    const entries = [
      item({ id: 'normal' }), item({ id: 'expired', pin: { until: '2026-12-01' } }),
      item({ id: 'today', pin: { until: '2026-12-02' } }),
      item({ id: 'z-latest', pin: { until: '2026-12-05' } }),
      item({ id: 'a-latest', pin: { until: '2026-12-05', reason: 'Announcement' } }),
    ];
    expect(ids(rankCommunityFeed(entries, reader())).slice(0, 2)).toEqual(['a-latest', 'expired']);
    expect(ids(rankCommunityFeed(entries.slice(0, 3), reader()))[0]).toBe('today');
    expect(ids(rankCommunityFeed(entries.slice(0, 2), reader()))[0]).toBe('expired');
    expect(ids(rankCommunityFeed(entries.slice(0, 2), reader({ now: new Date('2026-12-03') })))).toEqual(['expired', 'normal']);
    const expiredOnly = [item({ id: 'z-expired', pin: { until: '2026-12-01' } }), item({ id: 'a-normal' })];
    expect(ids(rankCommunityFeed(expiredOnly, reader()))).toEqual(['a-normal', 'z-expired']);
  });

  it('promotes the best category highlight without dropping or duplicating posts', () => {
    const entries = Array.from({ length: 16 }, (_, index) => item({ id: `item-${index.toString().padStart(2, '0')}` }));
    entries.push(item({ id: 'featured-old', featured: true, publishedAt: '2020-01-01', sourceType: 'reported' }));
    entries.push(item({ id: 'featured-best', featured: true, publishedAt: '2020-01-01', images: ['https://example.com/image'] }));
    entries.push(item({ id: 'other-type', type: 'howto' }));
    const ranked = rankCommunityFeed(entries, reader(), { typeFilter: 'earnings', limit: 5 });
    expect(ranked[9].id).toBe('featured-best');
    expect(ranked).toHaveLength(entries.length - 1);
    expect(new Set(ids(ranked)).size).toBe(ranked.length);
    expect(ranked.every(entry => entry.type === 'earnings')).toBe(true);
  });

  it('selects the global pin before category filtering and counts it toward first-screen type coverage', () => {
    const entries = [
      item({ id: 'global', type: 'platform', pin: { until: '2026-12-10' } }),
      item({ id: 'z-category-pin', pin: { until: '2026-12-05' } }), item({ id: 'a' }),
      item({ id: 'howto', type: 'howto' }), item({ id: 'trend', type: 'trend' }),
    ];
    expect(rankCommunityFeed(entries, reader(), { typeFilter: 'earnings' })[0].id).toBe('a');
    const ranked = rankCommunityFeed(entries, reader(), { limit: 4 });
    expect(ranked[0].id).toBe('global');
    expect(new Set(ranked.slice(0, 4).map(entry => entry.type)).size).toBe(4);
  });

  it('returns the complete feed and appends posts below the top eighty in score order', () => {
    const entries = Array.from({ length: 100 }, (_, index) => item({
      id: `post-${index.toString().padStart(3, '0')}`, sourceUrl: `https://source-${index}.com/post`,
    }));
    const ranked = rankCommunityFeed([...entries].reverse(), reader(), { limit: 3 });
    expect(ranked).toHaveLength(100);
    expect(ids(ranked.slice(80))).toEqual(ids(entries.slice(80)));
    expect(new Set(ids(ranked)).size).toBe(100);
  });

  it('applies seen, platform follows, topic follows and region only to the appropriate reader', () => {
    const pair = [item({ id: 'a' }), item({ id: 'b' })];
    expect(ids(rankCommunityFeed(pair, reader({ seen: new Set(['a']) })))).toEqual(['b', 'a']);
    const platforms = [item({ id: 'a', gamePlatform: 'web' }), item({ id: 'b', gamePlatform: 'steam' })];
    expect(ids(rankCommunityFeed(platforms, reader({ followedPlatforms: new Set(['steam']) })))[0]).toBe('b');
    const topics = [item({ id: 'a' }), item({ id: 'b', topicId: 'steam-rules' })];
    expect(ids(rankCommunityFeed(topics, reader({ followedTopics: new Set(['steam-rules']) })))[0]).toBe('b');
    const regions = [item({ id: 'a-us' }), item({ id: 'b-cn', region: 'cn' })];
    expect(ids(rankCommunityFeed(regions, reader()))[0]).toBe('b-cn');
    expect(ids(rankCommunityFeed(regions, reader({ region: 'us' })))[0]).toBe('a-us');
  });

  it('boosts at most two new entries on the first screen and only within three days when unseen', () => {
    const old = Array.from({ length: 10 }, (_, index) => item({ id: `a-old-${index}` }));
    const recent = Array.from({ length: 4 }, (_, index) => item({ id: `z-new-${index}`, addedAt: '2026-11-29' }));
    const ranked = rankCommunityFeed([...old, ...recent], reader());
    expect(ids(ranked).slice(0, 2)).toEqual(['z-new-0', 'z-new-1']);
    expect(ranked.slice(0, 10).filter(entry => entry.addedAt)).toHaveLength(2);
    expect(rankCommunityFeed([old[0], item({ id: 'z-too-old', addedAt: '2026-11-28' })], reader())[0].id).toBe(old[0].id);
    expect(rankCommunityFeed([old[0], item({ id: 'z-future', addedAt: '2026-12-03' })], reader())[0].id).toBe(old[0].id);
    expect(rankCommunityFeed([old[0], recent[0]], reader({ seen: new Set([recent[0].id]) }))[0].id).toBe(old[0].id);
  });

  it('uses floor age, clamps future posts, and preserves the category freshness floor', () => {
    const recent = item({ id: 'z-recent', publishedAt: '2026-12-02' });
    const future = item({ id: 'a-future', publishedAt: '2026-12-03' });
    expect(rankCommunityFeed([recent, future], reader())[0].id).toBe('a-future');
    const evergreen = item({ id: 'a-evergreen', signal: 'evergreen', publishedAt: '2026-11-02' });
    const hot = item({ id: 'b-hot', publishedAt: '2026-11-02' });
    expect(rankCommunityFeed([hot, evergreen], reader())[0].id).toBe('a-evergreen');
    const old = item({ id: 'a-old', publishedAt: '2020-01-01' });
    const older = item({ id: 'b-older', publishedAt: '2010-01-01', images: ['https://example.com/image'] });
    expect(rankCommunityFeed([older, old], reader())[0].id).toBe('a-old');
    expect(rankCommunityFeed([older, old], reader(), { typeFilter: 'earnings' })[0].id).toBe('b-older');
    const halfDay = reader({ now: new Date('2026-12-02T12:00:00Z') });
    expect(ids(rankCommunityFeed(shipped, halfDay))).toEqual(ids(rankCommunityFeed(shipped, reader())));
  });

  it('does not mutate inputs and is deterministic for reversed input and score ties', () => {
    const input = [item({ id: 'z' }), item({ id: 'a' }), item({ id: 'hidden', verified: false })];
    const snapshot = JSON.stringify(input);
    expect(ids(rankCommunityFeed(input, reader(), { limit: 1 }))).toEqual(['a', 'z']);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(ids(rankCommunityFeed([...shipped].reverse(), reader()))).toEqual(ids(rankCommunityFeed(shipped, reader())));
    expect(rankCommunityFeed([], reader())).toEqual([]);
  });

  it('ranks only measured hot posts, diversifies sources and anchors the window to the newest post', () => {
    const entries = [
      measured('a', 50), measured('b', 50),
      measured('c', 50, { sourceUrl: 'https://other.com/post' }),
      measured('old', 999999, { publishedAt: '2026-10-01' }), item({ id: 'quiet' }),
    ];
    expect(ids(rankCommunityHotPosts(entries, reader(), 7, 2))).toEqual(['a', 'c']);
    expect(ids(rankCommunityHotPosts(entries, reader({ now: new Date('2027-01-01') }), 7, 2))).toEqual(['a', 'c']);
    expect(rankCommunityHotPosts([item()], reader(), 30, 8)).toEqual([]);
    const ranked = rankCommunityHotPosts(shipped, reader(), 30, 8);
    expect(ranked.every(entry => !!entry.engagement)).toBe(true);
    expect(ranked.slice(1).every((entry, index) => communitySourceKey(entry) !== communitySourceKey(ranked[index]))).toBe(true);
  });

  it('uses only region matching on the hot-post board', () => {
    const entries = [measured('a', 10, { gamePlatform: 'steam' }), measured('b', 10, { region: 'cn' })];
    expect(rankCommunityHotPosts(entries, reader({ seen: new Set(['b']), followedPlatforms: new Set(['steam']) }), 30, 1)[0].id).toBe('b');
  });

  it('requires two in-window posts per known topic and ignores seen penalties on topic scores', () => {
    const entries = [item({ id: 'a', topicId: 'steam-rules' }), item({ id: 'b', topicId: 'steam-rules', images: ['https://example.com/a.jpg'] }),
      item({ id: 'single', topicId: 'ai-as-gameplay' }), item({ id: 'old', topicId: 'ai-as-gameplay', publishedAt: '2026-01-01' }),
      item({ id: 'unknown', topicId: 'unknown' })];
    const topics = rankCommunityHotTopics(entries, reader(), 30, 6);
    expect(topics).toHaveLength(1);
    expect(topics[0]).toMatchObject({ id: 'steam-rules', count: 2, lead: { id: 'b' }, image: 'https://example.com/a.jpg' });
    expect(topics[0].heat).toBeCloseTo(((1.28 + 1.43) / 2) * Math.log(4));
    expect(rankCommunityHotTopics(entries, reader({ now: new Date('2026-12-02T12:00:00Z') }), 30, 6)).toEqual(topics);
    expect(rankCommunityHotTopics(entries, reader({ seen: new Set(['a', 'b']) }), 30, 6)).toEqual(topics);
  });

  it('averages only the top three topic scores and counts recent posts using reader.now', () => {
    const entries = Array.from({ length: 4 }, (_, index) => item({ id: `post-${index}`, topicId: 'steam-rules' }));
    expect(rankCommunityHotTopics(entries, reader(), 30, 6)[0].heat).toBeCloseTo(1.28 * Math.log(6));
    const later = reader({ now: new Date('2026-12-22') });
    expect(rankCommunityHotTopics(entries, later, 30, 6)[0].heat).toBeCloseTo(1.28 * 0.5 ** (20 / 14) * Math.log(2));
  });

  it('shows image-backed Explore cards in all languages with consecutive ranks', () => {
    const cards = rankCommunityExploreCards(shipped, reader());
    expect(cards).toHaveLength(8);
    expect(cards.every(card => communityCover(card.item))).toBe(true);
    expect(cards.some(card => card.item.lang === 'zh')).toBe(true);
    expect(cards.map(card => card.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rankCommunityExploreCards([item()], reader())).toEqual([]);
  });

  it('relates by topic, adds a different type with how-to priority and filters seen posts', () => {
    const anchor = item({ id: 'self', gamePlatform: 'steam', topicId: 'steam-rules' });
    const entries = [anchor, ...['a', 'b', 'c', 'd'].map(id => item({ id, gamePlatform: 'steam', topicId: 'steam-rules' })),
      item({ id: 'howto', gamePlatform: 'steam', type: 'howto', publishedAt: '2020-01-01' }),
      item({ id: 'platform', gamePlatform: 'steam', type: 'platform' })];
    expect(ids(rankRelatedCommunityPosts(anchor, entries, reader()))).toEqual(['a', 'b', 'c', 'howto', 'd']);
    expect(ids(rankRelatedCommunityPosts(anchor, entries, reader({ seen: new Set(['a']) })))).not.toContain('a');
    expect(ids(rankRelatedCommunityPosts(anchor, entries, reader({ seen: new Set(ids(entries)) })))).toEqual(['a', 'b', 'c', 'howto', 'd']);
    expect(ids(rankRelatedCommunityPosts(anchor, [...entries, item({ id: 'unrelated', gamePlatform: 'wechat' })], reader({ seen: new Set(ids(entries)) })))).toEqual(['a', 'b', 'c', 'howto', 'd']);
    const actual = rankCommunityFeed(shipped, reader())[0];
    const related = rankRelatedCommunityPosts(actual, shipped, reader());
    expect(ids(related)).not.toContain(actual.id);
    expect(related.some(entry => entry.type !== actual.type)).toBe(true);
    expect(rankRelatedCommunityPosts(anchor, entries, reader(), 0)).toEqual([]);
  });
});

describe('community reader region', () => {
  it.each([
    ...['Shanghai', 'Chongqing', 'Harbin', 'Urumqi', 'Hong_Kong', 'Macau', 'Taipei'].map(city => [`Asia/${city}`, 'cn']),
    ...['New_York', 'Chicago', 'Denver', 'Phoenix', 'Los_Angeles', 'Anchorage', 'Detroit', 'Indiana/Indianapolis', 'Kentucky/Louisville', 'Boise', 'North_Dakota/Center', 'Adak'].map(city => [`America/${city}`, 'us']),
    ['Pacific/Honolulu', 'us'], ['Asia/Seoul', 'kr'], ['Asia/Tokyo', 'jp'], ['Europe/London', 'uk'],
    ['Europe/Istanbul', 'tr'], ['Europe/Paris', 'eu'], ['Europe/Berlin', 'eu'], ['UTC', null],
    ['America/Toronto', null], ['America/Sao_Paulo', null], ['Australia/Sydney', null], ['invalid', null],
  ])('maps %s to %s', (zone, region) => {
    expect(communityReaderRegion(zone!)).toBe(region);
  });

  it('defaults to the Intl time zone and tolerates Intl failures', () => {
    const formatter = vi.spyOn(Intl, 'DateTimeFormat');
    try {
      formatter.mockReturnValue({ resolvedOptions: () => ({ timeZone: 'Asia/Shanghai' }) } as Intl.DateTimeFormat);
      expect(communityReaderRegion()).toBe('cn');
      formatter.mockImplementation(() => { throw new Error('Intl unavailable'); });
      expect(communityReaderRegion()).toBeNull();
      expect(communityReaderRegion('Asia/Tokyo')).toBe('jp');
    } finally {
      formatter.mockRestore();
    }
  });
});
