// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { trackMotion } from '../tracking';
import { GameCommunityFeed, type CommunityCreateRequest } from './GameCommunityFeed';
import type { CommunityFeedItem } from './gameCommunityFeedData';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({
  useI18n: () => ({
    t: (text: string, vars?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars?.[key] ?? '')),
    locale: 'en',
  }),
}));

const make = (id: string, patch: Partial<CommunityFeedItem> = {}): CommunityFeedItem => ({
  id,
  type: 'earnings',
  title: { en: `Title ${id}`, 'zh-CN': `标题 ${id}` },
  summary: { en: `Summary ${id}`, 'zh-CN': `摘要 ${id}` },
  sourceUrl: `https://example.com/${id}`,
  sourceName: 'Example',
  sourceSite: 'blog',
  sourceType: 'primary',
  lang: 'en',
  region: 'us',
  gamePlatform: 'web',
  publishedAt: '2026-11-20',
  signal: 'hot',
  engagement: { likes: 1200, views: null, comments: null, readAt: '2026-12-02' },
  selfReported: true,
  verified: true,
  ...patch,
});

const items = [
  make('older', { publishedAt: '2026-11-03' }),
  make('newest', { publishedAt: '2026-11-30', topicId: 'steam-rules', images: ['https://example.com/one.jpg', 'https://example.com/two.jpg'] }),
  make('policy', { type: 'platform', sourceType: 'official', gamePlatform: 'wechat', region: 'cn', publishedAt: '2026-11-10', selfReported: false, engagement: null }),
  make('unverified', { verified: false, publishedAt: '2026-12-01' }),
];

const packets = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties: properties as Record<string, unknown> }));
const cards = () => [...document.querySelectorAll('[data-community-item]')].map(node => node.getAttribute('data-community-item'));
const button = (text: string) => [...document.querySelectorAll('button')].find(node => node.textContent?.includes(text))!;
const click = (node: Element) => act(() => { node.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const created: CommunityCreateRequest[] = [];

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(trackMotion).mockClear();
  created.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(<GameCommunityFeed items={items} onCreate={request => created.push(request)} />); });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('lists verified items newest first and reports one tab view with the item count', () => {
  expect(cards()).toEqual(['newest', 'policy', 'older']);
  const views = packets().filter(row => row.event === 'surface_view');
  expect(views).toHaveLength(1);
  expect(views[0].properties).toMatchObject({ area: 'game_community', element: 'library', news_item_count: 3 });
});

it('marks self-reported amounts and links every card to its original', () => {
  const card = document.querySelector('[data-community-item="newest"]')!;
  expect(card.textContent).toContain('Self-reported');
  expect(card.textContent).toContain('1.2K');
  const link = card.querySelector('a.om-game-community-open')!;
  expect(link.getAttribute('href')).toBe('https://example.com/newest');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(document.querySelector('[data-community-item="policy"]')!.textContent).not.toContain('Self-reported');
});

it('filters by content type and reports the choice', () => {
  click(button('Platform programs'));
  expect(cards()).toEqual(['policy']);
  const filter = packets().find(row => row.properties.element === 'filter_option')!;
  expect(filter.properties).toMatchObject({ area: 'game_community', filter_value: 'type-platform' });
});

it('seeds the composer from an item without sending its text to tracking', () => {
  const card = document.querySelector('[data-community-item="policy"]')!;
  click([...card.querySelectorAll('button')].find(node => node.textContent?.includes('Make one like this'))!);
  expect(created).toHaveLength(1);
  expect(created[0].item.id).toBe('policy');
  expect(created[0].prompt).toContain('WeChat Mini Games');
  expect(created[0].prompt).toContain('Title policy');
  const packet = packets().find(row => row.properties.element === 'try_prompt')!;
  expect(packet.properties).toMatchObject({ area: 'game_community', news_item_id: 'policy', news_type: 'platform', news_source_type: 'official', position: 2 });
  expect(JSON.stringify(packet.properties)).not.toContain('Title policy');
});

it('reports opening the original with the item position', () => {
  click(document.querySelector('[data-community-item="older"] a')!);
  const packet = packets().find(row => row.properties.element === 'open_news_source')!;
  expect(packet.properties).toMatchObject({ news_item_id: 'older', news_type: 'earnings', news_source_type: 'primary', position: 3 });
});

it('sends only properties the tracking schema accepts', () => {
  click(button('Platform programs'));
  click(document.querySelector('[data-community-item="policy"] a')!);
  for (const row of packets()) {
    expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);
  }
});

it('shows a post\'s pictures as a link to the original, loaded without a referrer', () => {
  const gallery = document.querySelector('[data-community-item="newest"] .om-game-community-gallery')!;
  expect(gallery.getAttribute('href')).toBe('https://example.com/newest');
  const pictures = [...gallery.querySelectorAll('img')];
  expect(pictures.map(node => node.getAttribute('src'))).toEqual(['https://example.com/one.jpg', 'https://example.com/two.jpg']);
  expect(pictures.every(node => node.getAttribute('referrerpolicy') === 'no-referrer' && node.getAttribute('loading') === 'lazy')).toBe(true);
  expect(document.querySelector('[data-community-item="older"] .om-game-community-gallery')).toBeNull();
});

it('follows a community, keeps it for the next visit and narrows the feed to followed ones', () => {
  localStorage.removeItem('openmotion.game.community.following');
  click(button('Following'));
  expect(cards()).toEqual([]);
  expect(document.body.textContent).toContain('Follow a community to build your own feed.');
  const row = [...document.querySelectorAll('.om-game-community-follow-row')].find(node => node.textContent?.includes('WeChat Mini Games'))!;
  click(row.querySelector('.om-game-community-follow')!);
  expect(cards()).toEqual(['policy']);
  expect(JSON.parse(localStorage.getItem('openmotion.game.community.following')!)).toEqual(['wechat']);
  const packet = packets().find(row => row.properties.element === 'follow_community')!;
  expect(packet.properties).toMatchObject({ area: 'game_community', filter_value: 'wechat', selected: true });
  expect(validProperties(studioEvents, packet.event, packet.properties)).toBe(true);
  // A follow made in another tab is kept when this tab follows something else.
  localStorage.setItem('openmotion.game.community.following', JSON.stringify(['wechat', 'steam']));
  const web = [...document.querySelectorAll('.om-game-community-follow-row')].find(node => node.textContent?.includes('Web'))!;
  click(web.querySelector('.om-game-community-follow')!);
  expect(JSON.parse(localStorage.getItem('openmotion.game.community.following')!).sort()).toEqual(['steam', 'web', 'wechat']);
  localStorage.removeItem('openmotion.game.community.following');
});

it('picks a hot topic to narrow the feed and clears it from the chip', () => {
  click(button('Hot topics'));
  const topic = document.querySelector('.om-game-community-topic')!;
  expect(topic.textContent).toContain('Steam review queue and new rules');
  click(topic);
  expect(cards()).toEqual(['newest']);
  const packet = packets().find(row => row.properties.element === 'open_news_topic')!;
  expect(packet.properties).toMatchObject({ filter_value: 'steam-rules', position: 1 });
  expect(validProperties(studioEvents, packet.event, packet.properties)).toBe(true);
  click(document.querySelector('.om-game-community-topic-chip')!);
  expect(cards()).toEqual(['newest', 'policy', 'older']);
});

it('ranks hot posts beside the feed, links them to the original and switches to topics', () => {
  const rows = [...document.querySelectorAll('[data-board-post]')];
  expect(rows.map(node => node.getAttribute('data-board-post'))).toEqual(['newest', 'older']);
  expect(rows[0].getAttribute('href')).toBe('https://example.com/newest');
  expect(document.querySelector('.om-game-community-topic[aria-pressed]')).toBeNull();
  click(button('Hot topics'));
  expect(document.querySelectorAll('[data-board-post]')).toHaveLength(0);
  expect(document.querySelector('.om-game-community-topic')!.textContent).toContain('Steam review queue and new rules');
  const packet = packets().find(row => row.properties.element === 'filter_option' && row.properties.filter_value === 'board-topics')!;
  expect(validProperties(studioEvents, packet.event, packet.properties)).toBe(true);
});
