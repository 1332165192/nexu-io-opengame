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
  make('newest', { publishedAt: '2026-11-30' }),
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

it('groups cards under a heading per day', () => {
  const days = [...document.querySelectorAll('.om-game-community-day')].map(node => [
    node.querySelector('time')!.getAttribute('datetime'),
    node.querySelectorAll('[data-community-item]').length,
  ]);
  expect(days).toEqual([['2026-11-30', 1], ['2026-11-10', 1], ['2026-11-03', 1]]);
});

it('marks self-reported amounts and links every card to its original', () => {
  const card = document.querySelector('[data-community-item="newest"]')!;
  expect(card.textContent).toContain('Self-reported');
  expect(card.textContent).toContain('1.2K likes');
  const link = card.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('https://example.com/newest');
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
