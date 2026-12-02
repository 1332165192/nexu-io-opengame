import { describe, expect, it } from 'vitest';
import feedData from './game-community-feed.json';
import {
  COMMUNITY_FEED_TYPES,
  communityEngagement,
  communityFeed,
  communityFeedFacet,
  communityFeedTypeCounts,
  communityGamePlatformLabels,
  groupCommunityFeedByDay,
  hasUnseenCommunityItems,
  isDisplayableCommunityItem,
  newCommunityItemIds,
  newestCommunityAddedAt,
  type CommunityFeedItem,
} from './gameCommunityFeedData';

const shipped = feedData as CommunityFeedItem[];

const item = (patch: Partial<CommunityFeedItem>): CommunityFeedItem => ({
  id: 'sample-item',
  type: 'earnings',
  title: { en: 'A title', 'zh-CN': '标题' },
  summary: { en: 'A summary', 'zh-CN': '摘要' },
  sourceUrl: 'https://example.com/post',
  sourceName: 'Example',
  sourceSite: 'blog',
  sourceType: 'primary',
  lang: 'en',
  region: 'us',
  gamePlatform: 'web',
  publishedAt: '2026-11-20',
  signal: 'hot',
  engagement: null,
  selfReported: false,
  verified: true,
  ...patch,
});

describe('game community feed', () => {
  it('ships only verified items with an https source and every required field', () => {
    const ids = new Set<string>();
    for (const entry of shipped) {
      expect(entry.verified, entry.id).toBe(true);
      expect(entry.sourceUrl, entry.id).toMatch(/^https:\/\//);
      // The same bound tracking applies to `news_item_id`; a longer id would be shown but dropped from every event.
      expect(entry.id, entry.id).toMatch(/^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(ids.has(entry.id), entry.id).toBe(false);
      ids.add(entry.id);
      expect(COMMUNITY_FEED_TYPES, entry.id).toContain(entry.type);
      expect(['primary', 'official', 'reported'], entry.id).toContain(entry.sourceType);
      expect(['hot', 'official', 'evergreen'], entry.id).toContain(entry.signal);
      expect(Object.keys(communityGamePlatformLabels), entry.id).toContain(entry.gamePlatform);
      expect(entry.region, entry.id).toMatch(/^[a-z]{2,6}$/);
      expect(entry.publishedAt, entry.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(typeof entry.selfReported, entry.id).toBe('boolean');
      for (const text of [entry.title.en, entry.title['zh-CN'], entry.summary.en, entry.summary['zh-CN'], entry.sourceName]) {
        expect(text.trim().length, entry.id).toBeGreaterThan(0);
      }
      // Index entries only: a summary long enough to stand in for the original is a copy, not a pointer.
      expect(entry.summary.en.length, entry.id).toBeLessThanOrEqual(320);
      expect(entry.summary['zh-CN'].length, entry.id).toBeLessThanOrEqual(160);
    }
  });

  it('hides items without a confirmed read, an https link or a full date', () => {
    expect(isDisplayableCommunityItem(item({}))).toBe(true);
    expect(isDisplayableCommunityItem(item({ verified: false }))).toBe(false);
    expect(isDisplayableCommunityItem(item({ sourceUrl: 'http://example.com' }))).toBe(false);
    expect(isDisplayableCommunityItem(item({ publishedAt: '2026-11' }))).toBe(false);
  });

  it('orders newest first and keeps catalogue order for equal dates', () => {
    const items = [
      item({ id: 'a', publishedAt: '2026-11-01' }),
      item({ id: 'b', publishedAt: '2026-11-30' }),
      item({ id: 'c', publishedAt: '2026-11-30' }),
      item({ id: 'hidden', publishedAt: '2026-12-01', verified: false }),
    ];
    expect(communityFeed(undefined, items).map(entry => entry.id)).toEqual(['b', 'c', 'a']);
  });

  it('filters by type, game platform and region together', () => {
    const items = [
      item({ id: 'a', type: 'earnings', gamePlatform: 'web', region: 'us' }),
      item({ id: 'b', type: 'platform', gamePlatform: 'wechat', region: 'cn' }),
      item({ id: 'c', type: 'platform', gamePlatform: 'wechat', region: 'us' }),
    ];
    expect(communityFeed({ type: 'platform', gamePlatform: 'wechat', region: 'cn' }, items).map(entry => entry.id)).toEqual(['b']);
    expect(communityFeed({ type: 'all', gamePlatform: 'wechat', region: 'all' }, items).map(entry => entry.id)).toEqual(['b', 'c']);
    expect(communityFeed({ type: 'howto', gamePlatform: 'all', region: 'all' }, items)).toEqual([]);
  });

  it('offers only filter values that have displayable items, most common first', () => {
    const items = [
      item({ id: 'a', gamePlatform: 'web' }),
      item({ id: 'b', gamePlatform: 'wechat' }),
      item({ id: 'c', gamePlatform: 'wechat' }),
      item({ id: 'd', gamePlatform: 'steam', verified: false }),
    ];
    expect(communityFeedFacet('gamePlatform', items)).toEqual(['wechat', 'web']);
    expect(communityFeedTypeCounts(items)).toEqual({ all: 3, earnings: 3, platform: 0, howto: 0, trend: 0 });
  });

  it('shows the count the source displayed and nothing when it displayed none', () => {
    expect(communityEngagement(item({ engagement: null }))).toBeNull();
    expect(communityEngagement(item({ engagement: { likes: null, views: null, comments: null, readAt: '2026-12-02' } }))).toBeNull();
    expect(communityEngagement(item({ engagement: { likes: 12, views: 900, comments: 3, readAt: '2026-12-02' } }))).toEqual({ kind: 'views', value: 900 });
    expect(communityEngagement(item({ engagement: { likes: 12, views: null, comments: 3, readAt: '2026-12-02' } }))).toEqual({ kind: 'likes', value: 12 });
  });

  it('groups consecutive items of one day into a timeline row', () => {
    const feed = communityFeed(undefined, [
      item({ id: 'a', publishedAt: '2026-11-30' }),
      item({ id: 'b', publishedAt: '2026-11-28' }),
      item({ id: 'c', publishedAt: '2026-11-30' }),
    ]);
    expect(groupCommunityFeedByDay(feed).map(group => [group.date, group.items.map(entry => entry.id)])).toEqual([
      ['2026-11-30', ['a', 'c']],
      ['2026-11-28', ['b']],
    ]);
  });

  it('marks items the last visit did not show, including ones added later the same day, and nothing on a first visit', () => {
    const items = [
      item({ id: 'old', addedAt: '2026-12-02' }),
      item({ id: 'same-day', addedAt: '2026-12-02' }),
      item({ id: 'hidden', addedAt: '2026-12-05', verified: false }),
    ];
    expect(newestCommunityAddedAt(items)).toBe('2026-12-02');
    expect([...newCommunityItemIds(null, items)]).toEqual([]);
    expect([...newCommunityItemIds(new Set(['old']), items)]).toEqual(['same-day']);
    expect(hasUnseenCommunityItems(items, null)).toBe(true);
    expect(hasUnseenCommunityItems(items, new Set(['old']))).toBe(true);
    expect(hasUnseenCommunityItems(items, new Set(['old', 'same-day']))).toBe(false);
    expect(hasUnseenCommunityItems([item({ id: 'hidden', verified: false })], null)).toBe(false);
  });

  it('gives every shipped item the day it entered the feed', () => {
    for (const entry of shipped) expect(entry.addedAt, entry.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
