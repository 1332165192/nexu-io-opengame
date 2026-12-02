// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { setPrivateSwrIdentity } from '../swrCache';
import { readGameAudioPref, writeGameAudioPref } from './gameAudioPref';
import { writeStoredGameReaction } from './gameReactions';
import { GameFeedStage, resolveViewerReaction } from './GameFeedStage';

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

  it('hides rail on viewport fullscreen and rotates bottom-right system nudge carousel (Like + GitHub)', async () => {
    vi.useFakeTimers();
    const iframeRef = createRef<HTMLIFrameElement>();
    const originalFullscreenDesc = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ orientation: 'landscape', reaction: 0, likes: 0 })}
              totalPoolCount={295}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });

      // Framed card matches landscape orientation inside wrapped stage area
      const frameCard = container.querySelector<HTMLElement>('.om-gf-stage-area .om-gf-frame-card');
      expect(frameCard?.getAttribute('data-orientation')).toBe('landscape');

      // Advance past 2200ms carousel reveal delay -> shows Like slide + 2 dots
      await act(async () => {
        vi.advanceTimersByTime(2300);
      });
      const carousel = container.querySelector<HTMLElement>('.om-gf-nudge-carousel');
      expect(carousel).not.toBeNull();
      expect(carousel?.getAttribute('data-tone')).toBe('like');
      expect(carousel?.textContent).toContain('Enjoying this game?');

      // Advance 5000ms -> rotates automatically to GitHub Star CTA
      await act(async () => {
        vi.advanceTimersByTime(5100);
      });
      expect(carousel?.getAttribute('data-tone')).toBe('github');
      const ghLink = carousel?.querySelector<HTMLAnchorElement>('a.om-gf-nudge-slide');
      expect(ghLink?.getAttribute('href')).toBe('https://github.com/nexu-io/openmotion');
      expect(ghLink?.textContent).toContain('Star us on GitHub');

      // Clicking Like dot switches back and clicking Like slide likes + collapses to GitHub only
      const dots = [...carousel!.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')];
      expect(dots).toHaveLength(2);
      await act(async () => {
        dots[0].click();
      });
      expect(carousel?.getAttribute('data-tone')).toBe('like');

      await act(async () => {
        carousel!.querySelector<HTMLButtonElement>('button.om-gf-nudge-slide')!.click();
      });
      expect(container.querySelector('.om-gf-rail button[aria-label="Liked"]')).not.toBeNull();
      expect(carousel?.getAttribute('data-tone')).toBe('github');
      expect(carousel!.querySelectorAll('.om-gf-nudge-dot')).toHaveLength(0);

      // Fullscreen requests `.om-gf-viewport` so the rail is outside fullscreen & shows Exit button
      const viewportEl = container.querySelector<HTMLElement>('.om-gf-viewport')!;
      const requestFullscreen = vi.fn(() => {
        Object.defineProperty(document, 'fullscreenElement', {
          configurable: true,
          value: viewportEl,
        });
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      });
      viewportEl.requestFullscreen = requestFullscreen;

      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
        await Promise.resolve();
      });
      const fsItem = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
        .find(item => item.textContent?.includes('Full screen'))!;
      await act(async () => {
        fsItem.click();
      });
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[data-game-feed-stage]')?.getAttribute('data-fullscreen')).toBe('true');
      expect(container.querySelector('.om-gf-fs-exit')).not.toBeNull();
    } finally {
      if (originalFullscreenDesc) {
        Object.defineProperty(document, 'fullscreenElement', originalFullscreenDesc);
      } else {
        delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
      }
      vi.useRealTimers();
    }
  });

  it('activates embedded WebView fallback fullscreen when native requestFullscreen rejects and exits on Escape or button', async () => {
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            totalPoolCount={295}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const viewportEl = container.querySelector<HTMLElement>('.om-gf-viewport')!;
    viewportEl.requestFullscreen = vi.fn(() => Promise.reject(new Error('Disallowed in embedded webview')));

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    const fsItem = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
      .find(item => item.textContent?.includes('Full screen'))!;
    await act(async () => {
      fsItem.click();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-game-feed-stage]')?.getAttribute('data-fullscreen')).toBe('true');
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBe('true');
    const exitBtn = container.querySelector<HTMLButtonElement>('.om-gf-fs-exit');
    expect(exitBtn).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[data-game-feed-stage]')?.getAttribute('data-fullscreen')).toBeNull();
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBeNull();

    // Re-enter via rejected requestFullscreen and exit via Exit button click
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    const fsItem2 = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
      .find(item => item.textContent?.includes('Full screen'))!;
    await act(async () => {
      fsItem2.click();
      await Promise.resolve();
    });
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBe('true');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-gf-fs-exit')!.click();
    });
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBeNull();
  });

  it('disables Previous button, Alt+ArrowUp, and wheel-up when canGoPrevious is false', async () => {
    const onNext = vi.fn();
    const onPrevious = vi.fn();
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            canGoPrevious={false}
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

    const prevBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Previous game"]')!;
    expect(prevBtn.disabled).toBe(true);

    await act(async () => {
      prevBtn.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
      container.querySelector('.om-gf-rail')!.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, bubbles: true }));
    });
    expect(onPrevious).not.toHaveBeenCalled();

    // Next still works normally.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Next game"]')!.click();
    });
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('shows external audio notice for cross-origin games and syncs controlled audioPref for local games', async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const onChangeAudioPref = vi.fn();

    // External community game (cross-origin iframe cannot be muted via postMessage)
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            totalPoolCount={291}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            audioPref={{ muted: false, volume: 0.7 }}
            onChangeAudioPref={onChangeAudioPref}
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-external')).not.toBeNull();
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-row')).toBeNull();

    // Local game shows interactive volume row and forwards mute toggle to shared onChangeAudioPref
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame({ id: 'local-arcade', source: 'template', external: undefined })}
            totalPoolCount={291}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            audioPref={{ muted: false, volume: 0.7 }}
            onChangeAudioPref={onChangeAudioPref}
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Local Arcade" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-row')).not.toBeNull();
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-external')).toBeNull();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.om-gf-more-menu button[aria-label="Mute"]')!.click();
    });
    expect(onChangeAudioPref).toHaveBeenCalledWith({ muted: true, volume: 0.7 });
  });

  it('keeps Enjoying nudge carousel hidden while warm-pool game is still loading and reveals it after load', async () => {
    vi.useFakeTimers();
    const happySettings = (window as Window & { happyDOM?: { settings?: { enableIframePageLoading?: boolean } } }).happyDOM?.settings;
    const prevIframeLoading = happySettings?.enableIframePageLoading;
    if (happySettings) happySettings.enableIframePageLoading = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: null }), { status: 200 })));

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ id: 'apex-drift-3d', source: 'template', external: undefined })}
              totalPoolCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              useWarmFramePool
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            />
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      // Even past 2200ms carousel delay, nudge must stay hidden while game has not finished loading.
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(container.querySelector('.om-gf-nudge-carousel')).toBeNull();

      // Once active iframe loads, nudge carousel reveals after the 2200ms settle delay.
      const iframe = container.querySelector<HTMLIFrameElement>('iframe')!;
      await act(async () => {
        iframe.dispatchEvent(new Event('load'));
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(2300);
      });
      expect(container.querySelector('.om-gf-nudge-carousel')?.textContent).toContain('Enjoying this game?');
    } finally {
      if (happySettings && prevIframeLoading !== undefined) {
        happySettings.enableIframePageLoading = prevIframeLoading;
      }
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-04: syncs community game likes in cloud mode and rolls back with a floating toast on API error without altering audio prefs', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    writeGameAudioPref({ muted: true, volume: 0.35 });

    const requests: Array<{ url: string; method: string; body?: string }> = [];
    let failNextReaction = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        requests.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
        if (url.includes('/cloud-api/games/interactions')) {
          return new Response(
            JSON.stringify({
              items: {
                'feed-game-1': {
                  id: 'feed-game-1',
                  gameId: 'feed-game-1',
                  source: 'community',
                  reaction: 0,
                  favorite: false,
                  likes: 12,
                  dislikes: 0,
                  favorites: 0,
                  plays: 120,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/cloud-api/games/feed-game-1/reaction')) {
          if (failNextReaction) {
            return new Response(JSON.stringify({ code: 'INTERNAL_ERROR', error: 'DB unavailable' }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              id: 'feed-game-1',
              gameId: 'feed-game-1',
              source: 'community',
              reaction: 1,
              favorite: false,
              likes: 13,
              dislikes: 0,
              favorites: 0,
              plays: 120,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      const onGameUpdated = vi.fn();

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame()}
              totalPoolCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
              onGameUpdated={onGameUpdated}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      // Clicking Like on a community game in cloud mode calls POST /cloud-api/games/:id/reaction with source='community'
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Like"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      const reactReq = requests.find(r => r.url.includes('/reaction'));
      expect(reactReq).toBeTruthy();
      expect(reactReq?.method).toBe('POST');
      expect(JSON.parse(reactReq!.body!)).toEqual({ value: 1, source: 'community' });
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');

      // When subsequent un-like fails with 500, optimistic state rolls back to Liked and shows a floating error toast
      failNextReaction = true;
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(document.body.textContent).toContain('Could not save reaction. Please try again.');
      expect(readGameAudioPref()).toEqual({ muted: true, volume: 0.35 });

      // When a reaction returns 401 (which clears activePrivateScope in motionApi), rollback must
      // still clear the user's scoped localStorage entry and show the sign-in toast.
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(JSON.stringify({ code: 'UNAUTHORIZED', error: 'Sign in required' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      );
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(document.body.textContent).toContain('Sign in to save your reaction.');
      expect(JSON.parse(localStorage.getItem('om.game-feed.reactions.v2:user-a:ws-a') ?? '{}')).toEqual({
        'feed-game-1': 'like',
      });
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-05: never shows a catalog card viewer state in cloud mode before account-scoped hydration', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity(null);
    // Hydration fails: without an authoritative answer the card's own `.state.json` fields must not surface.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/cloud-api/games/interactions')
          ? new Response(JSON.stringify({ code: 'INTERNAL_ERROR', error: 'hydration unavailable' }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            })
          : new Response(JSON.stringify({}), { status: 200 }),
      ),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ reaction: 1, favorite: true })}
              totalPoolCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container.querySelector('button[aria-label="Liked"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
      expect(container.querySelector('button[aria-label="Disliked"]')).toBeNull();
      // Nothing was written into unscoped guest storage for a signed-out cloud visitor.
      expect(localStorage.getItem('om.game-feed.reactions')).toBeNull();
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-06: replaces the previous account reaction with authoritative cloud state on account change', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    // Account A had liked this game on this browser.
    writeStoredGameReaction('feed-game-1', 'like');
    let serverReaction = 1;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/cloud-api/games/interactions')) {
          return new Response(
            JSON.stringify({
              items: {
                'feed-game-1': {
                  id: 'feed-game-1',
                  gameId: 'feed-game-1',
                  source: 'community',
                  reaction: serverReaction,
                  favorite: false,
                  likes: 12,
                  dislikes: 0,
                  favorites: 0,
                  plays: 120,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ reaction: 1 })}
              totalPoolCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');

      // Account B owns no reaction on the server: the previous account's like must disappear immediately.
      serverReaction = 0;
      setPrivateSwrIdentity({ userId: 'user-b', workspaceId: 'ws-b' });
      await act(async () => {
        window.dispatchEvent(new Event('motion:account-changed'));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-07: clears cached reactions when the account signs out, even if hydration then fails', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    writeStoredGameReaction('feed-game-1', 'like');
    let hydrationFails = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/cloud-api/games/interactions')) {
          if (hydrationFails) {
            return new Response(JSON.stringify({ code: 'UNAUTHORIZED', error: 'Sign in required' }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              items: {
                'feed-game-1': {
                  id: 'feed-game-1',
                  gameId: 'feed-game-1',
                  source: 'community',
                  reaction: 1,
                  favorite: false,
                  likes: 13,
                  dislikes: 0,
                  favorites: 0,
                  plays: 120,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ reaction: 1 })}
              totalPoolCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');

      // Signing out and failing to re-hydrate must not fall back to the catalog card's viewer state.
      hydrationFails = true;
      setPrivateSwrIdentity(null);
      await act(async () => {
        window.dispatchEvent(new Event('motion:account-changed'));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
      // The former account keeps its own scoped entry; it is simply never read again without that identity.
      expect(JSON.parse(localStorage.getItem('om.game-feed.reactions.v2:user-a:ws-a') ?? '{}')).toEqual({
        'feed-game-1': 'like',
      });
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });
  it('TC-SC-08: keeps the rail button and like count in sync when trustCardViewerState receives authoritative cloud updates', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    let resolvePendingHydration: (() => void) | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/cloud-api/games/interactions')) {
          return new Promise<Response>(resolve => {
            resolvePendingHydration = () =>
              resolve(
                new Response(
                  JSON.stringify({
                    items: {
                      'feed-game-1': {
                        id: 'feed-game-1',
                        gameId: 'feed-game-1',
                        source: 'template',
                        reaction: 0,
                        favorite: false,
                        likes: 12,
                        dislikes: 0,
                        favorites: 0,
                        plays: 120,
                      },
                    },
                  }),
                  { status: 200, headers: { 'content-type': 'application/json' } },
                ),
              );
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      const renderCard = async (overrides: Partial<GameCard>) => {
        await act(async () => {
          root.render(
            <I18nProvider initialLocale="en">
              <GameFeedStage
                game={sampleGame({ source: 'template', likes: 12, reaction: 0, ...overrides })}
                totalPoolCount={10}
                transitionDirection={null}
                iframeRef={iframeRef}
                canRemix
                trustCardViewerState
                onNext={() => {}}
                onPrevious={() => {}}
                onReplay={() => {}}
              >
                <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
              </GameFeedStage>
            </I18nProvider>,
          );
          await Promise.resolve();
          await Promise.resolve();
        });
      };

      const readRailCount = () =>
        Number(container.querySelector('[data-action="like"] .om-gf-rail-label')?.textContent?.trim());

      await renderCard({ likes: 12, reaction: 0 });
      const initialCount = readRailCount();
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('false');
      expect(resolvePendingHydration).not.toBeNull();

      // Simulate an authoritative Like settling in the sibling detail footer: card reaction & likes update.
      await renderCard({ likes: 13, reaction: 1 });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(readRailCount()).toBe(initialCount + 1);

      // The older in-flight hydration snapshot arrives with stale reaction=0 and must not revert the rail.
      await act(async () => {
        resolvePendingHydration?.();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(readRailCount()).toBe(initialCount + 1);

      // Clearing the like in the sibling detail footer unlights the rail and restores the count.
      await renderCard({ likes: 12, reaction: 0 });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('false');
      expect(readRailCount()).toBe(initialCount);
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-09: does not let a parent hydration re-seed cancel an in-flight feed reaction write', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    let resolveReact: (() => void) | null = null;
    const onGameUpdated = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/cloud-api/games/interactions')) {
          return new Response(JSON.stringify({ items: {} }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (/\/cloud-api\/games\/[^/]+\/reaction$/.test(url)) {
          return new Promise<Response>(resolve => {
            resolveReact = () =>
              resolve(
                new Response(
                  JSON.stringify({
                    id: 'feed-game-1',
                    gameId: 'feed-game-1',
                    source: 'template',
                    reaction: 1,
                    favorite: false,
                    likes: 13,
                    dislikes: 0,
                    favorites: 0,
                    plays: 120,
                  }),
                  { status: 200, headers: { 'content-type': 'application/json' } },
                ),
              );
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      const renderCard = async (overrides: Partial<GameCard>) => {
        await act(async () => {
          root.render(
            <I18nProvider initialLocale="en">
              <GameFeedStage
                game={sampleGame({ source: 'template', likes: 12, reaction: 0, ...overrides })}
                totalPoolCount={10}
                transitionDirection={null}
                iframeRef={iframeRef}
                canRemix
                trustCardViewerState
                onGameUpdated={onGameUpdated}
                onNext={() => {}}
                onPrevious={() => {}}
                onReplay={() => {}}
              >
                <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
              </GameFeedStage>
            </I18nProvider>,
          );
          await Promise.resolve();
          await Promise.resolve();
        });
      };

      const readRailCount = () =>
        Number(container.querySelector('[data-action="like"] .om-gf-rail-label')?.textContent?.trim());

      await renderCard({ likes: 12, reaction: 0 });
      const initialCount = readRailCount();

      // User clicks Like in the rail while the write request stays in flight.
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[data-variant="like"]')?.click();
        await Promise.resolve();
      });
      expect(resolveReact).not.toBeNull();

      // A pre-click parent hydration snapshot arrives and re-seeds the card with stale reaction: -1.
      await renderCard({ likes: 12, reaction: -1 });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('false');

      // The in-flight Like write settles on the server — it must NOT be dropped by the card re-seed.
      await act(async () => {
        resolveReact?.();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onGameUpdated).toHaveBeenCalledWith(expect.objectContaining({ id: 'feed-game-1', reaction: 1, likes: 13 }));
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(readRailCount()).toBe(initialCount + 1);
      expect(JSON.parse(localStorage.getItem('om.game-feed.reactions.v2:user-a:ws-a') ?? '{}')).toEqual({
        'feed-game-1': 'like',
      });
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });
});

describe('resolveViewerReaction', () => {
  it('never falls back to the catalog card reaction in cloud mode unless trustCardViewerState is enabled', () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity(null);
    // No identity scope: a raw catalog card's reaction must not leak into a signed-out cloud view.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, true)).toBeNull();
    // Neutralized/authoritative parent cards explicitly opt in via trustCardViewerState.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, true, true)).toBe('like');
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 0 }, true, true)).toBeNull();

    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    writeStoredGameReaction('feed-game-1', 'dislike');
    // The identity-scoped cache is the only pre-hydration source for untrusted cloud cards.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, true)).toBe('dislike');
    // Trusted authoritative cards win over stale localStorage entries (e.g. after footer clear).
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 0 }, true, true)).toBeNull();
    // Local mode still reads the device cache and may fall back to the card.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, false)).toBe('dislike');
    expect(resolveViewerReaction({ id: 'other-game', reaction: -1 }, false)).toBe('dislike');
    expect(resolveViewerReaction({ id: 'other-game', reaction: -1 }, true)).toBeNull();

    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
  });
});
