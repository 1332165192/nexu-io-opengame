// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { I18nProvider } from '../../i18n/I18n';
import { GameFeedStage } from './GameFeedStage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function sampleGame(overrides: Partial<GameCard> = {}): GameCard {
  return {
    id: 'feed-game-1',
    title: 'Feed Runner',
    description: 'Dash past obstacles in neon traffic.',
    genre: 'racing',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'portrait',
    status: 'published',
    tags: ['TOP赚钱'],
    cover: '/api/games/feed-game-1/play/cover.png',
    playUrl: '/api/games/feed-game-1/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'community',
    external: {
      url: 'https://example.com/game',
      author: '@runner',
      postUrl: 'https://x.com/runner/status/1',
      model: 'Opus',
      embeddable: true,
    },
    remixOf: null,
    controls: 'Swipe left or right',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('GameFeedStage', () => {
  it('switches Next and Previous via buttons, wheel on rail, and Alt+Arrow keys without hijacking bare arrows', async () => {
    const onNext = vi.fn();
    const onPrevious = vi.fn();
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            totalPoolCount={291}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            onNext={onNext}
            onPrevious={onPrevious}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Next game"]')!.click();
    });
    expect(onNext).toHaveBeenCalledTimes(1);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Previous game"]')!.click();
    });
    expect(onPrevious).toHaveBeenCalledTimes(1);

    // Plain ArrowDown belongs to gameplay and must NOT advance the feed.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(1);

    // Alt+ArrowDown / Alt+ArrowUp switch feed safely.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(2);
    expect(onPrevious).toHaveBeenCalledTimes(2);

    // Wheel on rail switches with cooldown.
    const rail = container.querySelector('.om-gf-rail')!;
    await act(async () => {
      rail.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(3);
    await act(async () => {
      rail.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(3);
  });

  it('toggles Like persistence, opens More menu and Game Info card, and dispatches Remix/Share/Replay', async () => {
    const onReplay = vi.fn();
    const onRemix = vi.fn();
    const onShare = vi.fn();
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            totalPoolCount={291}
            transitionDirection="down"
            iframeRef={iframeRef}
            canRemix
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={onReplay}
            onRemix={onRemix}
            onShare={onShare}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const initialLabel = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
    expect(initialLabel).toMatch(/^\d[\d,]*$/);
    const initialCount = Number(initialLabel.replaceAll(',', ''));

    const likeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Like"]')!;
    await act(async () => {
      likeBtn.click();
    });
    const likedBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')!;
    expect(likedBtn.getAttribute('aria-pressed')).toBe('true');

    const incrementedLabel = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
    expect(Number(incrementedLabel.replaceAll(',', ''))).toBe(initialCount + 1);
    const railBurst = likedBtn.querySelector('[data-game-like-burst]');
    expect(railBurst).not.toBeNull();
    expect(railBurst!.querySelector('.om-gf-like-ring')).not.toBeNull();
    expect(railBurst!.querySelector('.om-gf-like-plus')?.textContent).toBe('+1');
    expect(railBurst!.querySelectorAll('.om-gf-like-thumb-particle').length).toBe(4);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Remix"]')!.click();
      container.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!.click();
    });
    expect(onRemix).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);

    // Open More popover -> Game info & Replay
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    const menuItems = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')];
    expect(document.querySelector('.om-gf-more-menu')).not.toBeNull();
    const infoItem = menuItems.find(item => item.textContent?.includes('Game info'))!;
    expect(infoItem).toBeTruthy();

    await act(async () => {
      infoItem.click();
    });
    const infoRegion = container.querySelector<HTMLElement>('section[aria-label="Game info"]');
    expect(infoRegion).not.toBeNull();
    expect(infoRegion!.textContent).toContain('Swipe left or right');
    expect(infoRegion!.textContent).toContain('291 games in library');
    expect(infoRegion!.querySelector('.om-gf-info-pill-count')?.textContent).toBe(incrementedLabel);

    // Dislike clears Like cleanly, and clicking Info Like pill bursts inside the Info card without double counting
    const infoPills = [...infoRegion!.querySelectorAll<HTMLButtonElement>('button.om-gf-info-pill')];
    await act(async () => {
      infoPills[1].click();
    });
    expect(container.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(infoPills[1]?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      infoPills[0].click();
    });
    expect(infoPills[0].querySelector('[data-game-like-burst]')).not.toBeNull();
    expect(infoRegion!.querySelector('.om-gf-info-pill-count')?.textContent).toBe(incrementedLabel);

    // Replay menu item
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    const replayItem = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
      .find(item => item.textContent?.includes('Replay'))!;
    await act(async () => {
      replayItem.click();
    });
    expect(onReplay).toHaveBeenCalledTimes(1);
  });

  it('displays seeded numeric likes even when server likes is 0 and avoids double-counting on onGameUpdated', async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const initial = sampleGame({
      id: 'knit-yarn-unravel',
      source: 'template',
      external: undefined,
      likes: 0,
      reaction: 0,
      plays: 0,
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...initial, likes: 1, reaction: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const renderWithGame = async (g: GameCard) => {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={g}
              totalPoolCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix={false}
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title={g.title} src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });
    };

    try {
      await renderWithGame(initial);
      const startText = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
      expect(startText).toMatch(/^\d[\d,]*$/);
      const startCount = Number(startText.replaceAll(',', ''));

      await act(async () => {
        container.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Like"]')!.click();
      });
      const afterClickText = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
      expect(Number(afterClickText.replaceAll(',', ''))).toBe(startCount + 1);

      // Re-render with server-updated game (likes: 1, reaction: 1): count must NOT jump by +2.
      await renderWithGame({ ...initial, likes: 1, reaction: 1 });
      const afterSyncText = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
      expect(Number(afterSyncText.replaceAll(',', ''))).toBe(startCount + 1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
