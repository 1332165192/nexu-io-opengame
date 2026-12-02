// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { exploreCommunityCards } from './gameCommunityExplore';
import { consumeCommunityEntryTarget, requestCommunityPost, requestCommunityTopic, type CommunityFeedItem } from './gameCommunityFeedData';

const likes = (count: number) => ({ likes: count, views: null, comments: null, readAt: '2026-12-01' });
const make = (id: string, patch: Partial<CommunityFeedItem> = {}): CommunityFeedItem => ({
  id, type: 'trend', title: { en: id, 'zh-CN': id }, summary: { en: id, 'zh-CN': id },
  sourceUrl: `https://example.com/${id}`, sourceName: 'Example', sourceSite: 'blog', sourceType: 'primary', lang: 'en', region: 'us',
  gamePlatform: 'web', publishedAt: '2026-11-20', signal: 'hot', engagement: likes(10), images: [`https://example.com/${id}.jpg`],
  selfReported: false, verified: true, ...patch,
});

afterEach(() => sessionStorage.clear());

it('shows ranked posts with a secure picture in any language and numbers them in order', () => {
  const items = [
    make('top-chinese', { lang: 'zh', engagement: likes(900) }),
    make('no-picture', { engagement: likes(800), images: [] }),
    make('insecure', { engagement: likes(700), images: ['http://example.com/a.jpg'] }),
    make('fourth', { engagement: likes(600) }),
    make('fifth', { engagement: likes(500) }),
    make('cold', { engagement: null }),
  ];
  const reader = { region: null, followedPlatforms: new Set<string>(), followedTopics: new Set<string>(), seen: null, now: new Date('2026-12-02T00:00:00Z') };
  const cards = exploreCommunityCards(items, 8, reader);
  expect(cards.map(({ item }) => item.id).sort()).toEqual(['cold', 'fifth', 'fourth', 'top-chinese']);
  expect(cards.map(({ rank }) => rank)).toEqual([1, 2, 3, 4]);
  expect(cards[0].item.id).toBe('top-chinese');
  expect(exploreCommunityCards(items, 1, reader)).toHaveLength(1);
});

it('hands a post or topic to the Community tab once and drops ids it does not know', () => {
  const items = [make('known')];
  requestCommunityPost('known');
  expect(consumeCommunityEntryTarget(1_000, items)).toEqual({ postId: 'known' });
  expect(sessionStorage.getItem('openmotion.game.community.openTarget')).toBeNull();
  // A second mount while the page settles still sees it; later visits do not.
  expect(consumeCommunityEntryTarget(2_000, items)).toEqual({ postId: 'known' });
  expect(consumeCommunityEntryTarget(9_000, items)).toBeNull();
  requestCommunityPost('missing');
  expect(consumeCommunityEntryTarget(10_000, items)).toBeNull();
  requestCommunityTopic('steam-rules');
  expect(consumeCommunityEntryTarget(11_000, items)).toEqual({ topicId: 'steam-rules' });
  requestCommunityTopic('not-a-topic');
  expect(consumeCommunityEntryTarget(12_000, items)).toBeNull();
});
