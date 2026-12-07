// @vitest-environment happy-dom
// OPEND-6277: a cloud guest has no runnable Agent, so the send button signs them in instead of sitting
// disabled with no explanation, and the prompt comes back after the sign-in page round trip.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import type { GameCard } from '../../../shared/game-contract';
import { ConversationStream } from './ConversationStream';

const cloudState = vi.hoisted(() => ({ guest: true }));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/cloudRuntime')>()),
  useIsKnownCloudGuest: () => cloudState.guest,
}));

const startAccountLogin = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../motion/accountLogin', () => ({ startAccountLogin }));

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));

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
  startAccountLogin.mockClear();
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

function render(promptText?: string, gameTemplate?: GameCard) {
  const id = seedId++;
  const onSend = vi.fn(async () => true);
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <ConversationStream
          key={id}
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
          selection={{ engine: 'codex', model: 'default', reasoning: 'default' }}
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
          onError={vi.fn()}
        />
      </I18nProvider>,
    );
  });
  return { onSend };
}

const sendButton = () => container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');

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
