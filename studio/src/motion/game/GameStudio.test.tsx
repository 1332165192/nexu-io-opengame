// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard, GameCreated } from '../../../../shared/game-contract';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { currentProductId } from '../../../../shared/product-identity';
import { I18nProvider } from '../../i18n/I18n';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../WorkspaceChromeContext';
import {
  closeMonetizationGate,
  getMonetizationGateSnapshot,
} from '../monetization/monetizationGateBus';
import { detectGameMonetizationGate, GameStudio, isAuthRequiredError } from './GameStudio';

const mocks = vi.hoisted(() => ({
  catalog: vi.fn(),
  create: vi.fn(),
  remix: vi.fn(),
  play: vi.fn(),
  react: vi.fn(),
  favorite: vi.fn(),
  startTrailer: vi.fn(),
  trailer: vi.fn(),
  handoff: vi.fn(),
  playableUrl: vi.fn(),
  gatewayRequest: vi.fn(),
  webPublishGetStatus: vi.fn(),
  trackMotion: vi.fn(async () => 'queued'),
}));

vi.mock('./gameCatalog', async importOriginal => {
  const actual = await importOriginal<typeof import('./gameCatalog')>();
  return {
    ...actual,
    playableUrl: mocks.playableUrl,
    gameApi: {
      catalog: mocks.catalog,
      create: mocks.create,
      remix: mocks.remix,
      play: mocks.play,
      react: mocks.react,
      favorite: mocks.favorite,
      startTrailer: mocks.startTrailer,
      trailer: mocks.trailer,
      handoff: mocks.handoff,
    },
  };
});

vi.mock('../gatewayClient', async importOriginal => {
  const actual = await importOriginal<typeof import('../gatewayClient')>();
  return {
    ...actual,
    gatewayRequest: mocks.gatewayRequest,
  };
});

vi.mock('../../components/webPublishClient', async importOriginal => {
  const actual = await importOriginal<typeof import('../../components/webPublishClient')>();
  return {
    ...actual,
    webPublishClient: {
      ...actual.webPublishClient,
      getStatus: mocks.webPublishGetStatus,
    },
  };
});

vi.mock('../tracking', () => ({ trackMotion: mocks.trackMotion }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushUi(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function makeGame(overrides: Partial<GameCard> = {}): GameCard {
  return {
    id: 'neon-drifter',
    title: 'Neon Drifter',
    description: 'High-speed synthwave arcade racer.',
    genre: 'racing',
    style: '3d',
    setting: 'cyberpunk',
    multiplayer: false,
    maxPlayers: 1,
    status: 'published',
    cover: null,
    playUrl: '/api/games/neon-drifter/play/index.html',
    plays: 42,
    likes: 7,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    external: null,
    remixOf: null,
    controls: 'Arrow keys to steer',
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    ...overrides,
  };
}

function makeChrome(overrides: Partial<WorkspaceChrome> = {}): WorkspaceChrome {
  return {
    workspace: {} as WorkspaceChrome['workspace'],
    switchingDisabled: false,
    saveState: 'saved',
    openLibrary: vi.fn(),
    openConnections: vi.fn(),
    openModelSettings: vi.fn(),
    openProviderSettings: vi.fn(),
    openAccountSettings: vi.fn(),
    openSubscriptionSettings: vi.fn(),
    openHome: vi.fn(),
    openAssets: vi.fn(),
    openInSuperAgent: vi.fn(),
    assetsOpen: false,
    openSkills: vi.fn(),
    skillsOpen: false,
    toggleSidebar: vi.fn(),
    sidebarOpen: false,
    navigationCollapsed: false,
    registerEditor: vi.fn(),
    beforeViewChange: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('GameStudio error classifiers', () => {
  it('classifies 401, AUTH_REQUIRED, and session-expired errors while ignoring 5xx errors', () => {
    expect(isAuthRequiredError(Object.assign(new Error('Unauthorized'), { status: 401 }))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Sign in'), { code: 'AUTH_REQUIRED' }))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Expired'), { errorCode: 'SESSION_EXPIRED' }))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Retry'), { sessionExpired: true }))).toBe(true);
    expect(isAuthRequiredError(new Error('AUTH_REQUIRED: sign in to continue'))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Unauthorized'), { status: 503 }))).toBe(false);
    expect(isAuthRequiredError(new Error('Disk full'))).toBe(false);
  });

  it('classifies balance, quota, concurrency, and Free/Go plan entitlement errors for Game Studio', () => {
    expect(detectGameMonetizationGate(Object.assign(new Error('Insufficient credits'), { status: 402 }))).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    expect(detectGameMonetizationGate(Object.assign(new Error('Busy'), { code: 'CONCURRENCY_LIMIT' }), 'video')).toMatchObject({
      kind: 'concurrency',
      reason: 'concurrency_limit',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'video',
    });
    expect(detectGameMonetizationGate(Object.assign(new Error('Requires OpenDesign Plus'), { status: 403, code: 'PLAN_REQUIRED' }))).toMatchObject({
      kind: 'balance',
      reason: 'quota_exceeded',
      hookId: 'studio_free_gate',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    expect(detectGameMonetizationGate(Object.assign(new Error('Insufficient credits'), { status: 502 }))).toBeNull();
  });
});

describe('GameStudio monetization gates, 401 sign-in modal, and cloud share popover', () => {
  let root: Root;
  let container: HTMLDivElement;
  let clipboardWrite: ReturnType<typeof vi.fn>;
  let currentAccount: AccountSummary;
  let templateGame: GameCard;
  let myGame: GameCard;

  beforeEach(() => {
    vi.clearAllMocks();
    closeMonetizationGate();
    window.history.replaceState(null, '', '/studios/game');
    (window as unknown as { __OM_SOURCE_PRODUCT__?: string }).__OM_SOURCE_PRODUCT__ = 'opengame';

    templateGame = makeGame({ id: 'neon-drifter', title: 'Neon Drifter', source: 'template' });
    myGame = makeGame({ id: 'my-dungeon', title: 'My Dungeon', source: 'mine' });
    currentAccount = {
      state: 'signed-in',
      plan: 'free',
      user: { name: 'Alex', email: 'alex@example.com' },
      consoleUrl: 'https://open-design.ai',
    };

    mocks.catalog.mockResolvedValue({ games: [templateGame, myGame] });
    mocks.play.mockImplementation(async (id: string) => (id === myGame.id ? myGame : templateGame));
    mocks.playableUrl.mockImplementation(
      async (game: GameCard) => `http://localhost:54123/api/games/${game.id}/play/index.html`,
    );
    mocks.gatewayRequest.mockImplementation(async (path: string, method = 'GET') => {
      if (path.startsWith('settings/account') && method === 'GET') {
        return currentAccount;
      }
      if (path === 'settings/account/login' && method === 'POST') {
        currentAccount = {
          state: 'signed-in',
          plan: 'plus',
          user: { name: 'Alex', email: 'alex@example.com' },
          consoleUrl: 'https://open-design.ai',
        };
        return currentAccount;
      }
      return {};
    });
    mocks.webPublishGetStatus.mockImplementation(async (_kind: string, targetId: string) => ({
      targetKind: 'game',
      targetId,
      projectId: targetId,
      accountSignedIn: currentAccount.state === 'signed-in',
      accountState: currentAccount.state,
      freshness: 'unknown',
      fileCount: 4,
      totalBytes: 4096,
      bundledAssetCount: 1,
      publications: [],
      deployments: [],
      active: null,
    }));

    clipboardWrite = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html><html><body></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })),
    );

    if (typeof globalThis.IntersectionObserver === 'undefined') {
      class MockIntersectionObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    }
    if (typeof globalThis.ResizeObserver === 'undefined') {
      class MockResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal('ResizeObserver', MockResizeObserver);
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    closeMonetizationGate();
    delete (window as unknown as { __OM_SOURCE_PRODUCT__?: string }).__OM_SOURCE_PRODUCT__;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders StudioFreeGateCard with opengame-* attribution for Free accounts and opens MonetizationGateModal on 402/plan errors', async () => {
    const chrome = makeChrome();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const freeGate = container.querySelector('[data-testid="game-studio-free-gate"]');
    expect(freeGate).not.toBeNull();
    const pricingLink = freeGate!.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!;
    expect(pricingLink).not.toBeNull();
    const url = new URL(pricingLink.href);
    expect(url.searchParams.get('od_origin')).toBe(currentProductId());
    expect(url.searchParams.get('od_origin')).toBe('opengame');
    expect(url.searchParams.get('od_entry_source')).toBe('studio_free_gate');
    expect(url.searchParams.get('od_entry_id')).toMatch(/^opengame-[0-9a-f-]{36}$/i);
    expect(url.searchParams.get('od_placement_id')).toBe('gui__studio__game__all');
    expect(url.searchParams.has('utm_source')).toBe(false);

    // Manage subscription forwards to workspace subscription settings.
    const manageBtn = [...freeGate!.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
      btn.textContent?.includes('Manage subscription'),
    )!;
    await act(async () => {
      manageBtn.click();
    });
    expect(chrome.openSubscriptionSettings).toHaveBeenCalledTimes(1);

    // Submitting a game that hits 402 opens MonetizationGateModal with studioId='game' and no error toast.
    mocks.create.mockRejectedValueOnce(Object.assign(new Error('Insufficient balance'), { status: 402, code: 'BALANCE_LOW' }));
    const sendBtn = container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')!;
    await act(async () => {
      sendBtn.click();
    });
    await flushUi();

    expect(getMonetizationGateSnapshot()).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('automatically opens the sign-in modal on 401 / AUTH_REQUIRED instead of showing an error toast, and retries after sign-in', async () => {
    currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
    const createdPayload: GameCreated = {
      game: makeGame({ id: 'created-1', title: 'Space Arena', source: 'mine', status: 'draft' }),
      agentInstruction: 'Build Space Arena',
    };
    mocks.create
      .mockRejectedValueOnce(Object.assign(new Error('Authentication required'), { status: 401, code: 'AUTH_REQUIRED' }))
      .mockResolvedValueOnce(createdPayload);

    const chrome = makeChrome();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    // Guest inline gate carries opengame-* attribution too.
    const guestGate = container.querySelector('[data-testid="game-studio-signin-gate"]');
    expect(guestGate).not.toBeNull();
    const guestPricingLink = guestGate!.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!;
    expect(new URL(guestPricingLink.href).searchParams.get('od_entry_id')).toMatch(/^opengame-[0-9a-f-]{36}$/i);

    // Triggering create while signed out receives 401 -> opens sign-in modal, no error toast.
    const sendBtn = container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')!;
    await act(async () => {
      sendBtn.click();
    });
    await flushUi();

    const authModal = document.querySelector('[data-testid="game-auth-modal"]');
    expect(authModal).not.toBeNull();
    expect(document.body.textContent).not.toContain('The game could not be created');

    // Completing sign-in inside the modal posts settings/account/login and automatically retries create.
    const signInSubmit = document.querySelector<HTMLButtonElement>('[data-testid="game-auth-submit"]')!;
    await act(async () => {
      signInSubmit.click();
    });
    await flushUi();

    expect(mocks.gatewayRequest).toHaveBeenCalledWith(
      'settings/account/login',
      'POST',
      expect.objectContaining({
        hookId: 'session_expired_401',
        studioId: 'game',
        entryId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      }),
    );
    expect(document.querySelector('[data-testid="game-auth-modal"]')).toBeNull();
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it('opens the sign-in modal when favorite/like fails with 401 AUTH_REQUIRED inside GameProject', async () => {
    currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
    mocks.favorite.mockRejectedValueOnce(Object.assign(new Error('AUTH_REQUIRED'), { status: 401, code: 'AUTH_REQUIRED' }));

    const chrome = makeChrome();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const favBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Add to favorites"]')!;
    expect(favBtn).not.toBeNull();
    await act(async () => {
      favBtn.click();
    });
    await flushUi();

    expect(document.querySelector('[data-testid="game-auth-modal"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Could not save. Try again.');
  });

  it('routes card toolbar share buttons (template & mine) and GameFeedStage onShare to WebPublishPopover instead of copying localhost', async () => {
    currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
    const chrome = makeChrome();

    // 1. Template game detail view: card footer toolbar & GameFeedStage share open WebPublishPopover.
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const toolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    expect(toolbar).not.toBeNull();
    expect(toolbar.querySelector('button[aria-label="Copy link"]')).toBeNull();

    const toolbarShareTrigger = toolbar.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
    expect(toolbarShareTrigger).not.toBeNull();
    await act(async () => {
      toolbarShareTrigger.click();
    });
    await flushUi();

    // Popover opens and guides signed-out users to sign in for a public cloud link.
    let popover = document.querySelector('.om-web-publish-popover');
    expect(popover).not.toBeNull();
    expect(popover!.textContent).toContain('Sign in with OpenDesign');
    expect(clipboardWrite).not.toHaveBeenCalled();

    // Close popover, then trigger GameFeedStage's Share button.
    const closePopoverBtn = popover!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    await act(async () => {
      closePopoverBtn.click();
    });
    await flushUi();
    expect(document.querySelector('.om-web-publish-popover')).toBeNull();

    const feedShareBtn = document.querySelector<HTMLButtonElement>('[data-action="share"] button[aria-label="Share"]')!;
    expect(feedShareBtn).not.toBeNull();
    await act(async () => {
      feedShareBtn.click();
    });
    await flushUi();

    popover = document.querySelector('.om-web-publish-popover');
    expect(popover).not.toBeNull();
    expect(popover!.textContent).toContain('Sign in with OpenDesign');
    expect(clipboardWrite).not.toHaveBeenCalled();

    // 2. User's own game (source: 'mine'): card footer toolbar also opens WebPublishPopover, never copies localhost.
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={myGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const mineToolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    expect(mineToolbar).not.toBeNull();
    expect(mineToolbar.querySelector('button[aria-label="Copy link"]')).toBeNull();
    const mineShareTrigger = mineToolbar.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
    expect(mineShareTrigger).not.toBeNull();
    await act(async () => {
      mineShareTrigger.click();
    });
    await flushUi();

    const minePopover = document.querySelector('.om-web-publish-popover');
    expect(minePopover).not.toBeNull();
    expect(clipboardWrite).not.toHaveBeenCalled();
  });

  it('hides upgrade and sign-in gates for Plus accounts and avoids duplicate Free gate cards across hero and detail views', async () => {
    const chrome = makeChrome();
    currentAccount = {
      state: 'signed-in',
      plan: 'plus',
      user: { name: 'Alex', email: 'alex@example.com' },
      consoleUrl: 'https://open-design.ai',
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    expect(container.querySelector('[data-testid="game-studio-free-gate"]')).toBeNull();
    expect(container.querySelector('[data-testid="game-studio-signin-gate"]')).toBeNull();

    // Free account with open detail shows only the detail gate (never both hero & detail simultaneously).
    currentAccount = {
      state: 'signed-in',
      plan: 'free',
      user: { name: 'Alex', email: 'alex@example.com' },
      consoleUrl: 'https://open-design.ai',
    };
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    expect(container.querySelector('[data-testid="game-studio-free-gate"]')).toBeNull();
    expect(document.querySelector('[data-testid="game-detail-free-gate"]')).not.toBeNull();
  });

  it('opens MonetizationGateModal on Remix plan/balance error and never copies localhost when offline', async () => {
    const chrome = makeChrome();
    mocks.remix.mockRejectedValueOnce(
      Object.assign(new Error('Requires OpenDesign Plus'), { status: 403, code: 'PLAN_REQUIRED' }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const toolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    const remixBtn = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
      btn.textContent?.includes('Remix'),
    )!;
    await act(async () => {
      remixBtn.click();
    });
    await flushUi();

    expect(getMonetizationGateSnapshot()).toMatchObject({
      kind: 'balance',
      reason: 'quota_exceeded',
      hookId: 'studio_free_gate',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });

    // When the local service is offline, Share notifies instead of copying a localhost URL.
    mocks.catalog.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId="tidebreaker" />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const offlineToolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    const offlineShareBtn = offlineToolbar.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
    expect(offlineShareBtn).not.toBeNull();
    await act(async () => {
      offlineShareBtn.click();
    });
    await flushUi();

    expect(clipboardWrite).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Start the local game service to publish and share online.');
  });
});
