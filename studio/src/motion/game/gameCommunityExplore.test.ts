// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { exploreCommunityBoard } from './gameCommunityExplore';
import { consumeCommunityEntryTarget, requestCommunityPost, requestCommunityTopic, type CommunityFeedItem } from './gameCommunityFeedData';

const make = (id: string, patch: Partial<CommunityFeedItem> = {}): CommunityFeedItem => ({
  id, type: 'trend', title: { en: id, 'zh-CN': id }, summary: { en: id, 'zh-CN': id },
  sourceUrl: `https://example.com/${id}`, sourceName: 'Example', sourceSite: 'blog', sourceType: 'primary', lang: 'en', region: 'us',
  gamePlatform: 'web', publishedAt: '2026-11-20', signal: 'hot', engagement: { likes: 10, views: null, comments: null, readAt: '2026-12-01' },
  selfReported: false, verified: true, ...patch,
});

afterEach(() => sessionStorage.clear());

it('leads with the best-ranked post that has a picture and keeps every true rank', () => {
  const items = [
    make('top', { engagement: { likes: 900, views: null, comments: null, readAt: '2026-12-01' } }),
    make('pictured', { engagement: { likes: 500, views: null, comments: null, readAt: '2026-12-01' }, images: ['https://example.com/a.jpg'] }),
    make('third'),
  ];
  const board = exploreCommunityBoard('hot', items)!;
  expect(board.lead).toMatchObject({ rank: 2, item: { id: 'pictured' } });
  expect(board.rest.map(entry => [entry.item.id, entry.rank])).toEqual([['top', 1], ['third', 3]]);
});

it('filters a type board and returns null when no post can lead it', () => {
  const items = [make('a', { type: 'earnings', images: ['https://example.com/a.jpg'] }), make('b', { type: 'howto' })];
  expect(exploreCommunityBoard('earnings', items)?.lead.item.id).toBe('a');
  expect(exploreCommunityBoard('howto', items)).toBeNull();
  expect(exploreCommunityBoard('platform', [make('c', { type: 'platform', images: ['http://insecure.example/a.jpg'] })])).toBeNull();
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
