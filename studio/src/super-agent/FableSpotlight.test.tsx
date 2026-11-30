// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { trackMotion } from '../motion/tracking';
import { FableSpotlight, FableTopicStrip } from './FableSpotlight';

let plan: string | undefined;
vi.mock('../motion/AccountSettings', () => ({
  useAccountSummary: () => ({ account: plan ? { state: 'signed-in', plan } : { state: 'signed-out' } }),
}));
vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('../motion/entitlementAttribution', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/entitlementAttribution')>()),
  useCheckoutReturnRefresh: () => vi.fn(),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const games = [
  { id: 'a', title: 'A', cover: '/a.jpg' },
  { id: 'b', title: 'B', cover: '/b.jpg' },
  { id: 'c', title: 'C', cover: null },
];
let root: Root;
let container: HTMLDivElement;
const onBrowse = vi.fn();
const onStart = vi.fn();
const render = async () => {
  await act(async () => root.render(
    <I18nProvider><FableSpotlight games={games} count={51} onBrowse={onBrowse} onStartWithFable={onStart} /></I18nProvider>,
  ));
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('FableSpotlight', () => {
  it('keeps a game-market entry readable briefly so a remounting market still applies it', async () => {
    vi.useFakeTimers();
    try {
      const { readGameMarketEntry, requestGameMarketEntry } = await import('./gameMarketEntry');
      requestGameMarketEntry({ topic: 'fable' });
      expect(readGameMarketEntry()?.entry).toEqual({ topic: 'fable' });
      expect(readGameMarketEntry()?.entry).toEqual({ topic: 'fable' });
      vi.advanceTimersByTime(4001);
      expect(readGameMarketEntry()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends free and signed-out users to Pricing, attributed to the Fable 5.2 spotlight', async () => {
    plan = 'free';
    await render();
    const link = container.querySelector<HTMLAnchorElement>('a.om-sa-fable-primary')!;
    expect(link).toBeTruthy();
    expect(container.querySelector('button.om-sa-fable-primary')).toBeNull();
    const url = new URL(link.href);
    expect(url.pathname).toMatch(/\/pricing\/$/);
    expect(url.searchParams.get('od_entry_source')).toBe('fable52_spotlight');
    expect(url.searchParams.get('od_placement_id')).toBe('gui__studio__explore__all');
    await act(async () => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ page_name: 'explore', area: 'campaign_banner', element: 'claim_offer', hook_id: 'fable52_spotlight' }));
    expect(onStart).not.toHaveBeenCalled();
  });

  it('lets Pro and Max users start in the composer instead of Pricing', async () => {
    for (const current of ['pro', 'max']) {
      plan = current;
      await render();
      expect(container.querySelector('a.om-sa-fable-primary')).toBeNull();
      await act(async () => container.querySelector<HTMLButtonElement>('button.om-sa-fable-primary')!.click());
    }
    expect(onStart).toHaveBeenCalledTimes(2);
    expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ element: 'start_use', hook_id: 'fable52_spotlight' }));
  });

  it('opens the Fable 5.2 filter and shows only games with covers on the wall', async () => {
    plan = undefined;
    await render();
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-fable-secondary')!.click());
    expect(onBrowse).toHaveBeenCalledTimes(1);
    expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ element: 'category_select', hook_id: 'fable52_spotlight' }));
    // Two covered games, each row repeated twice for the seamless marquee.
    expect(container.querySelectorAll('.om-sa-fable-wall img')).toHaveLength(4);
    expect(container.textContent).toContain('51');
  });

  it('topic strip offers the paid route and exits the topic', async () => {
    plan = 'plus';
    const onExit = vi.fn();
    await act(async () => root.render(
      <I18nProvider><FableTopicStrip count={63} onExit={onExit} onStartWithFable={onStart} /></I18nProvider>,
    ));
    expect(container.textContent).toContain('63');
    const link = container.querySelector<HTMLAnchorElement>('a.om-sa-fable-strip-cta')!;
    expect(new URL(link.href).searchParams.get('od_entry_source')).toBe('fable52_spotlight');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-fable-strip-exit')!.click());
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', area: 'game_market', element: 'filter_clear', hook_id: 'fable52_spotlight' }));
  });
});
