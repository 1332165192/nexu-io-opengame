// @vitest-environment happy-dom
// OPEND-6277: a cloud guest has no runnable Agent, so the send button signs them in instead of sitting
// disabled with no explanation, and the prompt comes back after the sign-in page round trip.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import type { GameCard } from '../../../shared/game-contract';
import { ConversationStream, type AgentSelection } from './ConversationStream';

const cloudState = vi.hoisted(() => ({ guest: true }));
const desktopState = vi.hoisted(() => ({ desktop: false }));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/cloudRuntime')>()),
  useIsKnownCloudGuest: () => cloudState.guest,
}));
vi.mock('../utils/platformHost', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/platformHost')>()),
  isDesktopApp: () => desktopState.desktop,
}));

const startAccountLogin = vi.hoisted(() => vi.fn(async () => undefined));
const openAuthPopup = vi.hoisted(() => vi.fn<typeof import('../motion/popupAuth').openAuthPopup>(async () => ({ kind: 'blocked' })));
const syncHostedAccountAfterSignIn = vi.hoisted(() => vi.fn(async (): Promise<{ state: string } | null> => ({ state: 'signed-in' })));
const probeHostedAccountAfterSignIn = vi.hoisted(() => vi.fn(async (): Promise<{ state: string } | null> => null));
vi.mock('../motion/accountLogin', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/accountLogin')>()), startAccountLogin,
}));
vi.mock('../motion/popupAuth', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/popupAuth')>()), openAuthPopup,
}));
vi.mock('../motion/AccountSettings', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/AccountSettings')>()),
  syncHostedAccountAfterSignIn, probeHostedAccountAfterSignIn,
}));

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: () => true }));

const DRAFT_KEY = 'om:sa-guest-send-draft';
let container: HTMLDivElement | null = null;
let root: Root | null = null;
let seedId = 1;

const flush = async () => {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  cloudState.guest = true;
  desktopState.desktop = false;
  startAccountLogin.mockClear();
  openAuthPopup.mockReset();
  openAuthPopup.mockResolvedValue({ kind: 'blocked' });
  syncHostedAccountAfterSignIn.mockReset();
  syncHostedAccountAfterSignIn.mockResolvedValue({ state: 'signed-in' });
  probeHostedAccountAfterSignIn.mockReset();
  probeHostedAccountAfterSignIn.mockResolvedValue(null);
  sessionStorage.clear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

const template = (id: string, title: string): GameCard => ({
  id, title, description: title, genre: 'platformer', style: 'pixel', setting: null, multiplayer: false, maxPlayers: 1,
  orientation: 'landscape', status: 'published', cover: null, playUrl: `/api/games/${id}/play/index.html`, plays: 1,
  likes: 0, dislikes: 0, reaction: 0, favorite: false, source: 'template', remixOf: null, controls: 'Arrow keys',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
});

function render(
  promptText?: string,
  gameTemplate?: GameCard,
  overrides?: { runtimes?: AgentRuntimeInfo[]; selection?: AgentSelection; key?: number },
) {
  const id = seedId++;
  const onSend = vi.fn(async () => true);
  const onError = vi.fn();
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <ConversationStream
          key={overrides?.key ?? id}
          active
          chat={null}
          requestedMode="game"
          requestedDesignModule={null}
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={[]}
          {...(promptText !== undefined ? { draftSeed: { id, text: promptText } } : {})}
          {...(gameTemplate ? { gameTemplateSeed: { id, game: gameTemplate } } : {})}
          agents={[]}
          {...(overrides?.runtimes ? { runtimes: overrides.runtimes } : {})}
          selection={overrides?.selection ?? { engine: 'codex', model: 'default', reasoning: 'default' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={onSend}
          onStop={vi.fn()}
          onApprove={vi.fn()}
          onAttachmentsChange={vi.fn()}
          onOpenArtifactId={vi.fn()}
          onOpenFilePath={vi.fn()}
          onOpenWebUrl={vi.fn()}
          onCopyText={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
          onError={onError}
        />
      </I18nProvider>,
    );
  });
  return { onSend, onError };
}

const sendButton = () => container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');

it('opens a sign-in popup from guest Send, keeps the original composer, and never auto-sends', async () => {
  openAuthPopup.mockResolvedValue({ kind: 'success' });
  const listener = vi.fn();
  window.addEventListener('motion:account-changed', listener);
  try {
    const { onSend } = render('Build a simple puzzle game');
    await flush();
    const composer = container!.querySelector('[contenteditable="true"]');
    await act(async () => { sendButton()!.click(); });
    await flush();
    expect(openAuthPopup).toHaveBeenCalledTimes(1);
    expect(openAuthPopup).toHaveBeenCalledWith(expect.stringContaining('popup=1'), expect.any(Object));
    expect(startAccountLogin).not.toHaveBeenCalled();
    expect(syncHostedAccountAfterSignIn).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[contenteditable="true"]')).toBe(composer);
    expect(container!.textContent).toContain('Build a simple puzzle game');
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('motion:account-changed', listener);
  }
});

it('keeps the current draft and allows retry when the popup is cancelled', async () => {
  openAuthPopup.mockResolvedValue({ kind: 'cancelled' });
  const { onSend } = render('Build a simple puzzle game');
  await flush();
  await act(async () => { sendButton()!.click(); });
  expect(startAccountLogin).not.toHaveBeenCalled();
  expect(syncHostedAccountAfterSignIn).not.toHaveBeenCalled();
  expect(sendButton()!.disabled).toBe(false);
  expect(container!.textContent).toContain('Build a simple puzzle game');
  expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  expect(onSend).not.toHaveBeenCalled();
});

it('unlocks Send after a popup disconnect without showing a delayed timeout error', async () => {
  let finish!: (outcome: { kind: 'timeout' }) => void;
  openAuthPopup.mockImplementation((_url, options) => new Promise(resolve => {
    finish = resolve;
    options?.onPopupDisconnected?.();
  }));
  const { onError } = render('Build a simple puzzle game');
  await flush();
  await act(async () => { sendButton()!.click(); });
  expect(sendButton()!.disabled).toBe(false);
  await act(async () => { finish({ kind: 'timeout' }); });
  expect(onError).not.toHaveBeenCalled();
  expect(container!.textContent).toContain('Build a simple puzzle game');
});

it('cancels superseded guest popup attempts and cleans up when another sign-in completes', async () => {
  openAuthPopup.mockImplementation((_url, options) => new Promise(resolve => {
    options?.signal?.addEventListener('abort', () => resolve({ kind: 'closed' }), { once: true });
    options?.onPopupDisconnected?.();
  }));
  render('Build a simple puzzle game', undefined, { key: 9999 });
  await flush();
  await act(async () => { sendButton()!.click(); });
  const first = openAuthPopup.mock.calls[0]![1]!.signal!;
  expect(first.aborted).toBe(false);
  await act(async () => { sendButton()!.click(); });
  const second = openAuthPopup.mock.calls[1]![1]!.signal!;
  expect(first.aborted).toBe(true);
  expect(second.aborted).toBe(false);
  cloudState.guest = false;
  render(undefined, undefined, { key: 9999 });
  await flush();
  expect(second.aborted).toBe(true);
});

it('announces a verified session even if the popup attempt was cancelled while the probe was pending', async () => {
  let completeProbe!: (value: { state: string }) => void;
  probeHostedAccountAfterSignIn.mockImplementation(() => new Promise(resolve => { completeProbe = resolve; }));
  let verify!: Promise<boolean>;
  openAuthPopup.mockImplementation((_url, options) => new Promise(resolve => {
    verify = options!.verifySessionOnClose!();
    options?.signal?.addEventListener('abort', () => resolve({ kind: 'closed' }), { once: true });
  }));
  const listener = vi.fn();
  window.addEventListener('motion:account-changed', listener);
  try {
    render('Build a simple puzzle game');
    await flush();
    await act(async () => { sendButton()!.click(); });
    await flush();
    expect(probeHostedAccountAfterSignIn).toHaveBeenCalledTimes(1);
    const signal = openAuthPopup.mock.calls[0]![1]!.signal!;
    act(() => { root!.unmount(); });
    root = null;
    expect(signal.aborted).toBe(true);
    await act(async () => {
      completeProbe({ state: 'signed-in' });
      expect(await verify).toBe(true);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(syncHostedAccountAfterSignIn).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('motion:account-changed', listener);
  }
});

it('announces a verified close result only once and does not sync the account twice', async () => {
  probeHostedAccountAfterSignIn.mockResolvedValue({ state: 'signed-in' });
  openAuthPopup.mockImplementation(async (_url, options) => {
    expect(await options!.verifySessionOnClose!()).toBe(true);
    return { kind: 'success', verifiedViaSession: true };
  });
  const listener = vi.fn();
  window.addEventListener('motion:account-changed', listener);
  try {
    render('Build a simple puzzle game');
    await flush();
    await act(async () => { sendButton()!.click(); });
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(syncHostedAccountAfterSignIn).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('motion:account-changed', listener);
  }
});

it('joins a pending account probe when a correlated popup callback arrives', async () => {
  let completeProbe!: (value: { state: string }) => void;
  probeHostedAccountAfterSignIn.mockImplementation(() => new Promise(resolve => { completeProbe = resolve; }));
  openAuthPopup.mockImplementation(async (_url, options) => {
    void options!.verifySessionOnClose!();
    return { kind: 'success' };
  });
  const listener = vi.fn();
  window.addEventListener('motion:account-changed', listener);
  try {
    render('Build a simple puzzle game');
    await flush();
    await act(async () => { sendButton()!.click(); });
    await flush();
    expect(probeHostedAccountAfterSignIn).toHaveBeenCalledTimes(1);
    expect(syncHostedAccountAfterSignIn).not.toHaveBeenCalled();
    await act(async () => { completeProbe({ state: 'signed-in' }); });
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(syncHostedAccountAfterSignIn).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('motion:account-changed', listener);
  }
});

it('syncs from the server after a correlated callback if its pending close probe was signed out', async () => {
  let completeProbe!: (value: null) => void;
  probeHostedAccountAfterSignIn.mockImplementation(() => new Promise(resolve => { completeProbe = resolve; }));
  openAuthPopup.mockImplementation(async (_url, options) => {
    void options!.verifySessionOnClose!();
    return { kind: 'success' };
  });
  const listener = vi.fn();
  window.addEventListener('motion:account-changed', listener);
  try {
    render('Build a simple puzzle game');
    await flush();
    await act(async () => { sendButton()!.click(); });
    await flush();
    expect(syncHostedAccountAfterSignIn).not.toHaveBeenCalled();
    await act(async () => { completeProbe(null); });
    await flush();
    expect(syncHostedAccountAfterSignIn).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener('motion:account-changed', listener);
  }
});

it.each(['error', 'timeout'] as const)('shows an error for an active popup %s and allows retry', async kind => {
  openAuthPopup.mockResolvedValue({ kind });
  const { onError } = render('Build a simple puzzle game');
  await flush();
  await act(async () => { sendButton()!.click(); });
  expect(onError).toHaveBeenCalledWith('Could not update account');
  expect(sendButton()!.disabled).toBe(false);
});

it('shows an error if the popup success callback cannot be verified', async () => {
  openAuthPopup.mockResolvedValue({ kind: 'success' });
  syncHostedAccountAfterSignIn.mockResolvedValue(null);
  const { onError } = render('Build a simple puzzle game');
  await flush();
  await act(async () => { sendButton()!.click(); });
  await flush();
  expect(onError).toHaveBeenCalledWith('Could not update account');
  expect(sendButton()!.disabled).toBe(false);
});

it('lets a cloud guest press send to sign in, keeping the prompt for the return trip', async () => {
  const { onSend } = render('Make a game like Turbo Kart');
  await flush();
  const button = sendButton()!;
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-label')).toBe('Sign in to send');
  expect(button.title).toBe('Sign in to send');

  await act(async () => { button.click(); });
  await flush();

  expect(startAccountLogin).toHaveBeenCalledTimes(1);
  expect(startAccountLogin).toHaveBeenCalledWith(expect.objectContaining({ hookId: 'studio_generate', studioId: 'game' }));
  expect(onSend).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({ text: 'Make a game like Turbo Kart', example: false });
});

it('uses the existing desktop sign-in path without opening a web popup', async () => {
  desktopState.desktop = true;
  const { onSend } = render('Build a simple puzzle game');
  await flush();
  await act(async () => { sendButton()!.click(); });
  await flush();
  expect(openAuthPopup).not.toHaveBeenCalled();
  expect(startAccountLogin).toHaveBeenCalledTimes(1);
  expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({ text: 'Build a simple puzzle game' });
  expect(onSend).not.toHaveBeenCalled();
});

it('keeps the picked template and its replaceable example prompt across the sign-in', async () => {
  render(undefined, template('turbo-kart', 'Turbo Kart'));
  await flush();
  expect(container!.textContent).toContain('Make a game based on Turbo Kart.');
  await act(async () => { sendButton()!.click(); });
  await flush();
  const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY)!);
  expect(saved).toMatchObject({ example: true, gameTemplate: { id: 'turbo-kart' } });

  act(() => { root!.unmount(); });
  root = createRoot(container!);
  cloudState.guest = false;
  render();
  await flush();
  expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  expect(container!.textContent).toContain('Turbo Kart');
  expect(container!.textContent).toContain('Make a game based on Turbo Kart.');

  // The restored example is still the prefilled one: picking another template replaces it.
  render(undefined, template('lantern-hop', 'Lantern Hop'));
  await flush();
  expect(container!.textContent).toContain('Make a game based on Lantern Hop.');
  expect(container!.textContent).not.toContain('Make a game based on Turbo Kart.');
});

it('puts the saved prompt back once and forgets it', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text: 'Make a game like Turbo Kart', example: false, gameTemplate: null }));
  cloudState.guest = false;
  render();
  await flush();
  expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  expect(container!.textContent).toContain('Make a game like Turbo Kart');
});

it('keeps the plain disabled send for a signed-in visitor without a runnable Agent', async () => {
  cloudState.guest = false;
  render('Make a game like Turbo Kart');
  await flush();
  const button = sendButton()!;
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-label')).toBe('Send');
  expect(button.title).toBe('');
  expect(startAccountLogin).not.toHaveBeenCalled();
});

it('shows cloud models to a cloud guest while still triggering sign-in on send button click', async () => {
  const cloudRuntime: AgentRuntimeInfo = {
    id: PILOT_RUNTIME_ID,
    kind: 'remote-service',
    name: 'Cloud',
    status: 'online',
    agents: [{
      id: PILOT_AGENT_ID,
      label: 'Cloud',
      bin: PILOT_AGENT_ID,
      icon: 'cloud',
      website: '',
      installed: true,
      auth: 'signed-in',
      models: [{ id: 'vela/claude-haiku-5.5', label: 'Claude Haiku 5.5', source: 'cli', default: true }],
    }],
    runnableAgentIds: [PILOT_AGENT_ID],
  };
  const { onSend } = render('Build a space shooter', undefined, {
    runtimes: [cloudRuntime],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
  });
  await flush();

  expect(container!.textContent).toContain('Claude Haiku 5.5');
  expect(container!.textContent).not.toContain('antigravity');

  const button = sendButton()!;
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-label')).toBe('Sign in to send');

  await act(async () => { button.click(); });
  await flush();

  expect(startAccountLogin).toHaveBeenCalledTimes(1);
  expect(onSend).not.toHaveBeenCalled();
});
