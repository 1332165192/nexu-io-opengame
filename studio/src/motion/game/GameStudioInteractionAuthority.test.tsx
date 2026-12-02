// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { setPrivateSwrIdentity } from '../swrCache';
import { GameStudio } from './GameStudio';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TRAILER_GAME_ID = 'trailer-authority-fixture';
const OTHER_GAME_ID = 'plain-authority-fixture';
const UPDATED_AT = '2026-11-20T00:00:00.000Z';

/** A catalogue card with a trailer job still running, so the studio polls it in the background. */
function trailerGame(): GameCard {
  return {
    id: TRAILER_GAME_ID,
    title: 'Trailer Authority Fixture',
    description: 'A card whose trailer job is still recording.',
    genre: 'shooter',
    style: 'pixel',
    setting: 'space',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: null,
    // Resolving the playable page fails, so the project view mounts without an iframe.
    playUrl: 'bundled:trailer-authority-fixture',
    plays: 3,
    likes: 0,
    dislikes: 0,
    reaction: 1,
    favorite: true,
    source: 'community',
    remixOf: null,
    controls: '',
    trailer: { status: 'recording', progress: 0, updatedAt: UPDATED_AT },
    createdAt: UPDATED_AT,
    updatedAt: UPDATED_AT,
  };
}

function otherGame(): GameCard {
  return { ...trailerGame(), id: OTHER_GAME_ID, title: 'Plain Authority Fixture', trailer: undefined };
}

const viewerSummary = (overrides: Record<string, unknown> = {}) => ({
  id: TRAILER_GAME_ID,
  gameId: TRAILER_GAME_ID,
  source: 'community',
  reaction: 0,
  favorite: false,
  likes: 0,
  dislikes: 0,
  favorites: 0,
  plays: 3,
  ...overrides,
});

const interactionsRequests = (requests: readonly string[]) =>
  requests.filter((url) => url.includes('/games/interactions'));

const favoriteButton = () =>
  document.querySelector<HTMLButtonElement>(
    '[aria-label="Add to favorites"], [aria-label="Remove from favorites"]',
  );

const flush = async () => {
  for (let step = 0; step < 8; step += 1) await Promise.resolve();
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  history.replaceState(history.state, '', '/');
  vi.useRealTimers();
  setCachedCloudDisklessMode(null);
  setPrivateSwrIdentity(null);
  vi.unstubAllGlobals();
});

describe('GameStudio cloud interaction authority', () => {
  it('keeps a trailer update out of the viewer overlay after an account switch', async () => {
    vi.useFakeTimers();
    const requests: string[] = [];
    // Account A liked and favorited the game; account B has no interaction state at all, and its
    // hydration attempt fails, so nothing about this game is settled for B.
    let accountSwitched = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requests.push(url);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        if (url.includes('/games/interactions')) {
          if (!url.includes(encodeURIComponent(TRAILER_GAME_ID))) return json({ items: {} });
          return accountSwitched
            ? json({ error: 'unavailable' }, 500)
            : json({
                items: {
                  [TRAILER_GAME_ID]: viewerSummary({ reaction: 1, favorite: true, favorites: 1 }),
                },
              });
        }
        if (/\/games\/[^/]+\/play$/.test(url)) {
          // A play ping answers with the current account's viewer state.
          return url.includes(TRAILER_GAME_ID)
            ? json(viewerSummary({ reaction: 1, favorite: true, favorites: 1, plays: 4 }))
            : json({ ...viewerSummary({ plays: 4 }), id: OTHER_GAME_ID, gameId: OTHER_GAME_ID });
        }
        if (/\/games\/[^/]+\/trailer$/.test(url)) {
          return json({ status: 'recording', progress: 0.5, updatedAt: UPDATED_AT });
        }
        if (/\/games$/.test(url)) return json({ games: [trailerGame(), otherGame()] });
        return json({});
      }),
    );

    const openGame = async (id: string) => {
      history.replaceState(history.state, '', `/?game=${encodeURIComponent(id)}`);
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
        await flush();
      });
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={TRAILER_GAME_ID} />
        </I18nProvider>,
      );
      await flush();
    });
    // Account A sees its own like and favorite.
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');

    // Re-open the game after hydration, so the trailer poll captures the hydrated card — the state a
    // long-running job really holds when the account changes underneath it.
    await openGame(OTHER_GAME_ID);
    await openGame(TRAILER_GAME_ID);
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');

    // Account switches to B: the overlay is cleared and B's hydration fails.
    accountSwitched = true;
    await act(async () => {
      window.dispatchEvent(new Event('motion:account-changed'));
      await flush();
    });
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');
    const afterSwitch = interactionsRequests(requests).length;

    // The trailer poll runs from a closure captured before the switch.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');
    // A trailer job is not an interaction answer, so it must not settle the game as hydrated either.
    expect(interactionsRequests(requests).length).toBe(afterSwitch);

    // The next catalogue refresh still sees the game as unhydrated and retries it.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(interactionsRequests(requests).length).toBe(afterSwitch + 1);
    expect(interactionsRequests(requests).at(-1)).toContain(encodeURIComponent(TRAILER_GAME_ID));
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');
  });
});
