// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { I18nProvider } from '../../i18n/I18n';
import { GameFeedFramePool } from './GameFeedFramePool';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeGame(id: string, overrides: Partial<GameCard> = {}): GameCard {
  return {
    id,
    title: `Game ${id}`,
    description: 'Fast arcade action.',
    genre: 'casual',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    tags: ['TOP赚钱'],
    cover: `cover-${id}.webp`,
    playUrl: `/api/games/${id}/play/index.html`,
    plays: 100,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Tap to play',
    createdAt: '2026-11-25T00:00:00.000Z',
    updatedAt: '2026-11-25T00:00:00.000Z',
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ url: null }), { status: 200 })),
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('GameFeedFramePool', () => {
  it('mounts active solo first, staggers warm slots, mutes background frames, and promotes at 0ms', async () => {
    const active = makeGame('beach-soccer-pro', { orientation: 'landscape' });
    const next1 = makeGame('knit-yarn-unravel', { orientation: 'portrait' });
    const next2 = makeGame('hero-rescue-2', { orientation: 'landscape' });
    const prevExternal = makeGame('community-voxel-musou', {
      source: 'community',
      playUrl: 'https://voxel-musou.vercel.app',
      external: {
        url: 'https://voxel-musou.vercel.app',
        author: '@BubuStd',
        postUrl: 'https://x.com/BubuStd/status/1',
        model: 'Opus',
        embeddable: true,
      },
    });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={active}
            nextGame={next1}
            nextGames={[next1, next2]}
            previousGame={prevExternal}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const activeSlot = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]',
    )!;
    expect(activeSlot.getAttribute('data-slot-state')).toBe('active');
    expect(activeSlot.getAttribute('data-orientation')).toBe('landscape');
    // Cold start: warm slots must not contend with active game before it is ready or 1200ms fallback passes.
    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="knit-yarn-unravel"]')).toBeNull();
    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="hero-rescue-2"]')).toBeNull();

    const activeIframe = activeSlot.querySelector('iframe')!;
    expect(activeIframe.getAttribute('src')).toContain('/motion-api/games/beach-soccer-pro/play/index.html');
    expect(activeIframe.getAttribute('src')).not.toContain('audioStartMuted=1');

    // Cover artwork shows immediately at 0ms, while loading pill waits 220ms grace period.
    const posterImg = activeSlot.querySelector<HTMLImageElement>('.om-gf-poster-img');
    expect(posterImg?.getAttribute('src')).toContain('/motion-api/games/beach-soccer-pro/play/cover-beach-soccer-pro.webp');
    expect(activeSlot.querySelector('.om-gf-poster-loading')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(activeSlot.querySelector('.om-gf-poster-loading')?.textContent).toContain('Loading…');

    // Active finishes loading -> next1 warms immediately without waiting for 1200ms fallback; next2 waits +450ms.
    await act(async () => {
      activeIframe.dispatchEvent(new Event('load'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const warmSlot1 = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="knit-yarn-unravel"]',
    )!;
    expect(warmSlot1).not.toBeNull();
    expect(warmSlot1.getAttribute('data-slot-state')).toBe('warm');
    expect(warmSlot1.getAttribute('data-orientation')).toBe('portrait');
    const warmIframe1 = warmSlot1.querySelector('iframe')!;
    expect(warmIframe1.getAttribute('src')).toContain('/motion-api/games/knit-yarn-unravel/play/index.html');
    expect(warmIframe1.getAttribute('src')).toContain('audioStartMuted=1');
    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="hero-rescue-2"]')).toBeNull();

    // Advance 460ms -> next2 warms silently; external previous game is still skipped.
    await act(async () => {
      vi.advanceTimersByTime(460);
      await Promise.resolve();
      await Promise.resolve();
    });
    const warmSlot2 = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="hero-rescue-2"]',
    )!;
    expect(warmSlot2).not.toBeNull();
    expect(warmSlot2.getAttribute('data-slot-state')).toBe('warm');
    expect(
      container.querySelector('.om-gf-frame-card[data-slot-game-id="community-voxel-musou"]'),
    ).toBeNull();

    // Promoting warm -> active reuses the exact same DOM <iframe> node and keeps previous active warm as prev.
    const upcoming = makeGame('stickman-sniper-pro', { orientation: 'landscape' });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={next1}
            nextGame={next2}
            nextGames={[next2, upcoming]}
            previousGame={active}
            transitionDirection="down"
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const promotedSlot = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="knit-yarn-unravel"]',
    )!;
    expect(promotedSlot.getAttribute('data-slot-state')).toBe('active');
    expect(promotedSlot.querySelector('iframe')).toBe(warmIframe1);
    expect(
      container.querySelector('.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]')?.getAttribute('data-slot-state'),
    ).toBe('warm');
  });

  it('unlocks stage-1 warm slot via 1200ms fallback when an active game is still loading', async () => {
    const active = makeGame('idle-big-boss', { orientation: 'portrait' });
    const next1 = makeGame('beach-soccer-pro', { orientation: 'landscape' });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={active}
            nextGame={next1}
            nextGames={[next1]}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(1220);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      container.querySelector('.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]')?.getAttribute('data-slot-state'),
    ).toBe('warm');
  });
});
