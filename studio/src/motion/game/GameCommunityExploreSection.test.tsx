// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { trackMotion } from '../tracking';
import { GameCommunityExploreSection } from './GameCommunityExploreSection';
import { consumeCommunityEntryTarget, consumeCommunityTabRequest } from './gameCommunityFeedData';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({
  useI18n: () => ({
    t: (text: string, vars?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars?.[key] ?? '')),
    locale: 'en',
  }),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(trackMotion).mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

function render(onOpen = vi.fn()) {
  act(() => root.render(<GameCommunityExploreSection onOpen={onOpen} />));
  return onOpen;
}

it('previews real posts as a lead with a picture beside a ranked list, plus hot topics', () => {
  render();
  const section = host.querySelector('[data-game-community-explore]')!;
  expect(section.querySelector('h2')?.textContent).toBe('What people who make games are reading');
  const lead = section.querySelector('.om-explore-community-lead')!;
  const img = lead.querySelector('img')!;
  expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(img.getAttribute('loading')).toBe('lazy');
  expect(section.querySelectorAll('.om-explore-community-row').length).toBeGreaterThan(2);
  expect(section.querySelectorAll('[data-community-topic]').length).toBeGreaterThan(0);
  expect(section.querySelectorAll('[role="tab"]').length).toBeGreaterThan(1);
});

it('opens a post on the Community tab with its detail and reports the post without its title or link', async () => {
  const onOpen = render();
  const row = host.querySelector<HTMLButtonElement>('.om-explore-community-row')!;
  const postId = row.dataset.communityPost!;
  act(() => row.click());
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(consumeCommunityTabRequest()).toBe(true);
  expect(consumeCommunityEntryTarget()).toEqual({ postId });
  await flush();
  const [event, properties] = vi.mocked(trackMotion).mock.calls.at(-1)!;
  expect(event).toBe('ui_click');
  expect(properties).toMatchObject({ page_name: 'explore', area: 'explore_featured', element: 'open_post', news_item_id: postId });
  expect(properties).toHaveProperty('news_source_type');
  expect(JSON.stringify(properties)).not.toMatch(/https?:|Title/);
  expect(validProperties(studioEvents, event, properties)).toBe(true);
});

it('opens a topic filter and the whole community as separate, valid reports', async () => {
  const onOpen = render();
  const topic = host.querySelector<HTMLButtonElement>('[data-community-topic]')!;
  act(() => topic.click());
  expect(consumeCommunityEntryTarget()).toEqual({ topicId: topic.dataset.communityTopic });
  act(() => host.querySelector<HTMLButtonElement>('[data-community-view-all]')!.click());
  expect(onOpen).toHaveBeenCalledTimes(2);
  // A plain entry right after a topic entry opens the feed, not the earlier topic.
  expect(consumeCommunityEntryTarget()).toBeNull();
  await flush();
  const rows = vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties }));
  expect(rows.map(row => (row.properties as { element: string }).element)).toEqual(['open_news_topic', 'open_studio']);
  for (const row of rows) expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);
});
