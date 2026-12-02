// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import rawExternalFeed from '../../../../shared/external-playable-games.json';
import type { GameCard } from '../../../../shared/game-contract';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { loadReportingTransport } from '../reporting';
import { trackMotion } from '../tracking';
import {
  getExternalPlayableGamesSnapshot,
  parseExternalPlayableCatalog,
  resetExternalCoverOriginHealthForTest,
  seedExternalPlayableCatalogForTest,
} from './externalPlayableGames';
import { bundledGames, communityGames, isMarketGame } from './gameCatalog';
import { bundledMarketTrendsSnapshot, type MarketTrendsSnapshot } from './gameMarketTrends';
import {
  seedLiveMarketTrendsSnapshotForTest,
  seedProductTrendBoardCatalogForTest,
  type ProductTrendBoardCatalog,
} from './gameTrendBoard';
import { GameLeaderboards, type OpportunitySelection } from './GameLeaderboards';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({
  useI18n: () => ({
    t: (text: string, values?: Record<string, string | number>) =>
      values ? text.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? `{${key}}`)) : text,
    locale: 'en',
  }),
}));

const parsedExternalFeed = parseExternalPlayableCatalog(rawExternalFeed)!;
const sampleTrendBoard: ProductTrendBoardCatalog = {
  schemaVersion: 1,
  generatedAt: '2026-12-02T12:00:00.000Z',
  snapshotDate: '2026-12-02',
  surface: 'trend_board',
  totalPublished: 2,
  items: [
    {
      canonicalId: 'slimekeyboardescape',
      title: 'Slime Keyboard Escape',
      tier: 'S',
      ageRating: 'all',
      trendScore7d: 71.5,
      trendScore1d: 39,
      rankDelta7d: 144,
      isNewEntry: false,
      pinnedRank: null,
      primaryPlatform: 'poki',
      platforms: ['poki'],
      regions: ['global-h5'],
      embedPlayable: false,
      iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/tb-slimekeyboardescape-1234567890.jpg',
      trendReason: '',
      tags: { genre: ['puzzle-casual'] },
    },
    {
      canonicalId: 'theftcity',
      title: 'Theft City',
      tier: 'S',
      ageRating: '12+',
      trendScore7d: 70.2,
      trendScore1d: 65.7,
      rankDelta7d: 76,
      isNewEntry: false,
      pinnedRank: null,
      primaryPlatform: 'poki',
      platforms: ['poki'],
      regions: ['global-h5'],
      embedPlayable: false,
      iconUrl: null,
      trendReason: '',
      tags: { genre: ['action-arcade'] },
    },
  ],
};

const observed = new Map<Element, (ratio: number) => void>();
let hidden = false;
const packets = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties: properties as Record<string, unknown> }));
const boardViews = () => packets().filter(row => row.event === 'surface_view' && row.properties.element === 'leaderboard');
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const header = (id: string) => document.querySelector(`[data-leaderboard-id="${id}"]`)!;
const intersect = (id: string, ratio: number) => act(() => { observed.get(header(id))!(ratio); });
const clickViewTab = async (viewId: 'trend_board' | 'h5_playable' | 'studio_templates') => {
  const btn = document.querySelector<HTMLButtonElement>(`[data-view-tab="${viewId}"]`)!;
  expect(btn).toBeTruthy();
  await act(async () => btn.click());
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const openedGames: GameCard[] = [];
const remixedGames: GameCard[] = [];
const createdOpportunities: OpportunitySelection[] = [];

beforeEach(async () => {
  resetExternalCoverOriginHealthForTest();
  seedExternalPlayableCatalogForTest(parsedExternalFeed);
  seedProductTrendBoardCatalogForTest(sampleTrendBoard);
  seedLiveMarketTrendsSnapshotForTest(null);
  observed.clear();
  hidden = false;
  openedGames.length = 0;
  remixedGames.length = 0;
  createdOpportunities.length = 0;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) { observed.set(target, ratio => this.callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio }])); }
    disconnect() {}
  });
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.useFakeTimers();
  await loadReportingTransport();
  vi.mocked(trackMotion).mockClear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  const games = [...communityGames, ...bundledGames].filter(isMarketGame);
  const externalGames = getExternalPlayableGamesSnapshot();
  await act(async () => root.render(
    <GameLeaderboards
      games={games}
      externalGames={externalGames}
      getTitle={game => game.title}
      onOpen={game => openedGames.push(game)}
      onRemix={game => remixedGames.push(game)}
      onCreateFromTrend={opp => createdOpportunities.push(opp)}
      defaultRegion="global"
    />,
  ));
});

afterEach(async () => {
  await act(async () => root.render(null));
  container.remove();
  seedExternalPlayableCatalogForTest(null);
  seedProductTrendBoardCatalogForTest(null);
  seedLiveMarketTrendsSnapshotForTest(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows exactly 3 top-level views (trend board, playable H5, studio templates) with zero stacked carousel clutter', async () => {
  expect(packets().filter(row => row.properties.element === 'library')).toHaveLength(1);
  expect(document.querySelector('.om-game-boards-scroll')).toBeNull();
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-view-tab]')];
  expect(tabs.map(t => t.getAttribute('data-view-tab'))).toEqual([
    'trend_board',
    'h5_playable',
    'studio_templates',
  ]);
  expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  // Single global region selector sits in the top toolbar (never duplicated inside the trend board).
  expect(document.querySelectorAll('.om-game-region-select')).toHaveLength(1);
  expect(document.querySelector('.om-trend-board-region-select')).toBeNull();
  // Only one board panel is rendered at a time.
  expect(document.querySelectorAll('[data-board]')).toHaveLength(1);
  expect(document.querySelector('[data-board="trend_board"]')).not.toBeNull();

  // Clicking Create original in the live trend board sends an IP-free opportunity under trend_board telemetry.
  const createBtn = document.querySelector<HTMLButtonElement>('[data-board="trend_board"] .om-trend-board-cta')!;
  await act(async () => createBtn.click());
  expect(createdOpportunities).toHaveLength(1);
  expect(createdOpportunities[0].prompt).toContain('original');
  expect(createdOpportunities[0].prompt).not.toContain('Slime Keyboard Escape');
  expect(packets().filter(row => row.event === 'ui_click')).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ area: 'game_leaderboard', element: 'try_prompt', leaderboard_id: 'trend_board', position: 1 }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('counts a board only after its header stays at least half visible for one second and respects page visibility', async () => {
  intersect('trend_board', 0.49); advance(1500);
  expect(boardViews()).toHaveLength(0);
  intersect('trend_board', 0.5); advance(999);
  expect(boardViews()).toHaveLength(0);
  advance(1);
  expect(boardViews()).toEqual([{ event: 'surface_view', properties: expect.objectContaining({ area: 'game_leaderboard', leaderboard_id: 'trend_board', leaderboard_data: 'live' }) }]);
  intersect('trend_board', 0); intersect('trend_board', 1); advance(2000);
  expect(boardViews()).toHaveLength(1);

  await clickViewTab('h5_playable');
  hidden = true;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  intersect('h5_playable', 1); advance(1500);
  expect(boardViews()).toHaveLength(1);
  hidden = false;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  advance(1000);
  expect(boardViews()).toHaveLength(2);
  expect(boardViews()[1]).toEqual({ event: 'surface_view', properties: expect.objectContaining({ leaderboard_id: 'h5_playable', leaderboard_data: 'live' }) });
});

it('opens verified single external H5 games directly in frame and never exposes Remix on any H5 row', async () => {
  await clickViewTab('h5_playable');
  const h5Actions = [...document.querySelectorAll<HTMLButtonElement>('[data-board="h5_playable"] .om-game-board-action')];
  expect(h5Actions.length).toBeGreaterThanOrEqual(5);
  for (const btn of h5Actions) {
    expect(btn.getAttribute('data-action')).toBe('play');
    expect(btn.textContent).toContain('Play now');
  }
  expect(document.querySelector('[data-board="h5_playable"] .om-game-board-action[data-action="remix"]')).toBeNull();

  const playgamaRow = document.querySelector('[data-board="h5_playable"] .om-game-board-row[data-provider="playgama"]')!;
  expect(playgamaRow).toBeTruthy();
  const actionBtn = playgamaRow.querySelector<HTMLButtonElement>('.om-game-board-action')!;
  await act(async () => actionBtn.click());
  expect(openedGames).toHaveLength(1);
  expect(openedGames[0].external?.embeddable).toBe(true);
  expect(remixedGames).toHaveLength(0);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('switches studio template sorts, prevents duplicate Remix double-clicks, and shows the public-sample footnote cleanly', async () => {
  await clickViewTab('studio_templates');
  expect(document.querySelector('[data-board="market_trends"]')).not.toBeNull();

  // Region select labels remain clean without raw sample-count suffixes, with footnote below.
  const regionButton = document.querySelector<HTMLButtonElement>('.om-game-region-select')!;
  expect(regionButton.textContent).toBe('All regions');
  expect(regionButton.textContent).not.toMatch(/\(\d/);
  expect(document.querySelector('.om-game-boards-footnote')?.textContent).toBe('Based on public chart samples');

  // Rapid double-click on Remix fires once.
  const firstRemix = document.querySelectorAll<HTMLButtonElement>('[data-board="market_trends"] .om-game-board-action')[0];
  await act(async () => {
    firstRemix.click();
    firstRemix.click();
  });
  expect(remixedGames).toHaveLength(1);
  expect(packets().filter(row => row.event === 'ui_click' && row.properties.element === 'remix_game')).toHaveLength(1);

  // Switching sort chip to Viral on social hides the regional footnote and opens a game on row click.
  const socialChip = document.querySelector<HTMLButtonElement>('[data-template-sort="social"]')!;
  await act(async () => socialChip.click());
  expect(document.querySelector('[data-board="social"]')).not.toBeNull();
  expect(document.querySelector('.om-game-boards-footnote')).toBeNull();
  const secondPlay = document.querySelectorAll<HTMLButtonElement>('[data-board="social"] .om-game-board-main')[1];
  await act(async () => secondPlay.click());
  expect(openedGames).toHaveLength(1);

  // Zero region samples omits the footnote even on market_trends.
  const games = [...communityGames, ...bundledGames].filter(isMarketGame);
  const externalGames = getExternalPlayableGamesSnapshot();
  const zeroSampleSnapshot: MarketTrendsSnapshot = {
    ...bundledMarketTrendsSnapshot,
    regionSamples: { global: 0, cn: 0, us: 0, 'jp-kr': 0, h5: 0 },
  };
  await act(async () => root.render(
    <GameLeaderboards
      games={games}
      externalGames={externalGames}
      getTitle={game => game.title}
      onOpen={game => openedGames.push(game)}
      onRemix={game => remixedGames.push(game)}
      trendsSnapshot={zeroSampleSnapshot}
      defaultRegion="global"
      defaultView="studio_templates"
    />,
  ));
  const trendsChip = document.querySelector<HTMLButtonElement>('[data-template-sort="market_trends"]')!;
  await act(async () => trendsChip.click());
  expect(document.querySelector('.om-game-boards-footnote')).toBeNull();
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('loads external H5 covers directly with no-referrer and circuit-breaks dead cover origins to proxy and local fallbacks', async () => {
  await clickViewTab('h5_playable');
  const externalCards = getExternalPlayableGamesSnapshot();
  expect(externalCards.length).toBeGreaterThanOrEqual(5);
  for (const card of externalCards) {
    expect(card.cover).toMatch(/^\/motion-api\/games\/external-cover\/ext-/);
  }
  const imgs = [...document.querySelectorAll<HTMLImageElement>('[data-board="h5_playable"] .om-game-board-thumb img')];
  expect(imgs.length).toBeGreaterThanOrEqual(5);
  for (const img of imgs) {
    expect(img.getAttribute('src')).toMatch(/^https:\/\/static\.playgama\.com\//);
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img.getAttribute('width')).toBe('52');
    expect(img.getAttribute('height')).toBe('52');
  }
  expect(imgs[0].getAttribute('loading')).toBe('eager');
  expect(imgs[6]?.getAttribute('loading')).toBe('lazy');

  act(() => {
    imgs[0].dispatchEvent(new Event('error'));
    imgs[1].dispatchEvent(new Event('error'));
    imgs[2].dispatchEvent(new Event('error'));
  });
  for (const img of imgs) {
    expect(img.getAttribute('src')).toMatch(/^\/motion-api\/games\/external-cover\/ext-/);
  }

  act(() => {
    imgs[0].dispatchEvent(new Event('error'));
    imgs[1].dispatchEvent(new Event('error'));
    imgs[2].dispatchEvent(new Event('error'));
  });
  const fallbackSrcs = imgs.map(img => img.getAttribute('src'));
  expect(fallbackSrcs.every(src => Boolean(src) && !src!.startsWith('https://') && !src!.startsWith('/motion-api/'))).toBe(true);
  expect(new Set(fallbackSrcs).size).toBeGreaterThan(1);
});

it('falls back cleanly to Playable H5 when live trend board is unavailable offline', async () => {
  seedProductTrendBoardCatalogForTest(null);
  const games = [...communityGames, ...bundledGames].filter(isMarketGame);
  const externalGames = getExternalPlayableGamesSnapshot();
  await act(async () => root.render(
    <GameLeaderboards
      games={games}
      externalGames={externalGames}
      getTitle={game => game.title}
      onOpen={game => openedGames.push(game)}
      onRemix={game => remixedGames.push(game)}
      defaultRegion="global"
    />,
  ));
  expect(document.querySelector('[data-board="h5_playable"]')).not.toBeNull();

  // Unavailable defaultView falls back cleanly to the first available view and supports arrow-key tab navigation.
  await act(async () => root.render(
    <GameLeaderboards
      games={games}
      externalGames={[]}
      getTitle={game => game.title}
      onOpen={game => openedGames.push(game)}
      onRemix={game => remixedGames.push(game)}
      defaultRegion="global"
      defaultView="h5_playable"
    />,
  ));
  const fallbackTab = document.querySelector<HTMLButtonElement>('[data-view-tab="studio_templates"]')!;
  expect(fallbackTab.getAttribute('aria-selected')).toBe('true');
  expect(fallbackTab.getAttribute('tabindex')).toBe('0');
  expect(document.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe('om-game-boards-tab-studio_templates');
});
