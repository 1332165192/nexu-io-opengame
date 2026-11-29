// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { GamePublishPanel } from './GamePublishPanel';
import { GamePublishThread } from './GamePublishThread';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublishStore';

const handoff = vi.fn();
vi.mock('../../motion/superAgentHandoff', () => ({ queueSuperAgentHandoff: (payload: unknown) => handoff(payload) }));
const startBgTask = vi.fn();
vi.mock('../backgroundSuperAgentTask', () => ({
  startBackgroundSuperAgentTask: (...args: unknown[]) => startBgTask(...args),
}));
const getChat = vi.fn();
const stopChat = vi.fn();
const deleteChat = vi.fn();
vi.mock('../superAgentClient', () => ({
  getSuperAgentChat: (...args: unknown[]) => getChat(...args),
  stopSuperAgentChat: (...args: unknown[]) => stopChat(...args),
  deleteSuperAgentChat: (...args: unknown[]) => deleteChat(...args),
}));
const wx = vi.hoisted(() => ({
  state: vi.fn(),
  listCredentials: vi.fn(),
  saveKey: vi.fn(),
  setAppId: vi.fn(),
  confirm: vi.fn(),
  confirmUpload: vi.fn(),
  ipCheck: vi.fn(),
  preview: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('./wechatClient', async importOriginal => ({
  ...(await importOriginal<typeof import('./wechatClient')>()),
  wechatClient: wx,
}));
vi.mock('../../motion/AccountSettings', () => ({
  useAccountSummary: () => ({ account: { state: 'signed-out' }, error: null }),
}));
vi.mock('./useOpenDesignPublishSignIn', () => ({
  useOpenDesignPublishSignIn: () => ({
    account: { state: 'signed-out' },
    signedIn: false,
    authorizing: false,
    signingIn: false,
    startSignIn: vi.fn(),
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('GamePublish right-panel consolidation', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    resetGamePublishStore();
    handoff.mockReset();
    startBgTask.mockReset();
    startBgTask.mockResolvedValue({ ok: false, reason: 'no-agent' });
    getChat.mockReset();
    stopChat.mockReset();
    stopChat.mockResolvedValue({ ok: true });
    deleteChat.mockReset();
    deleteChat.mockResolvedValue({ ok: true });
    for (const fn of Object.values(wx)) fn.mockReset();
    wx.listCredentials.mockResolvedValue({ saved: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    resetGamePublishStore();
    host.remove();
  });

  it('keeps the left conversation thread completely clean for all non-WeChat platforms', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response('<!DOCTYPE html><html><head><title>Farm</title></head><body><script>console.log(1)</script></body></html>', { headers: { 'content-type': 'text/html' } });
      }
      return new Response('missing', { status: 404 });
    }));

    gamePublishActions.open({ artifactId: 'game:farm', chatId: 'chat-1', gameId: 'farm', gameTitle: 'Farm' });
    gamePublishActions.setLinkToo('game:farm', false);
    gamePublishActions.choose('game:farm', 'xiaohongshu', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishThread chatId="chat-1" onOpenPanel={vi.fn()} />
        </I18nProvider>,
      );
    });
    expect(host.textContent).toBe('');
  });

  it('renders a single top stepper with clickable completed nodes, shows adapting state silently, and hides manual fix/bypass buttons on error', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response('<!DOCTYPE html><html><head><title>Farm</title></head><body><script>console.log(1)</script></body></html>', { headers: { 'content-type': 'text/html' } });
      }
      return new Response('missing', { status: 404 });
    }));

    gamePublishActions.open({ artifactId: 'game:farm', chatId: 'chat-1', gameId: 'farm', gameTitle: 'Farm' });
    gamePublishActions.setLinkToo('game:farm', false);
    gamePublishActions.choose('game:farm', 'xiaohongshu', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:farm" />
        </I18nProvider>,
      );
    });

    // Only one top stepper exists; zero duplicate collapsed step rows below.
    expect(host.querySelectorAll('.om-gp-stepper-item')).toHaveLength(2);
    expect(host.querySelector('.om-gp-accordion')).toBeNull();
    expect(host.querySelector('.om-gp-step-row')).toBeNull();
    expect(host.textContent).toContain('farm-xiaohongshu.zip');
    expect(host.textContent).toContain('Download farm-xiaohongshu.zip');
    // Technical checks and ES2017 noise must stay hidden when there are no blocking errors.
    expect(host.textContent).not.toContain('ES2017');
    expect(host.textContent).not.toContain('Inline scripts');
    expect(host.textContent).not.toContain('index.html at the root');

    // Advance to Step 2, verify primary external console CTA + weakened confirmation button + no "Download again".
    await act(async () => {
      gamePublishActions.completeStep('game:farm');
    });
    expect(gamePublishSessionFor('game:farm')?.stepIndex).toBe(1);
    expect(host.querySelector('.om-gp-step-row')).toBeNull();
    expect(host.textContent).not.toContain('Download again');
    const primaryLink = host.querySelector('a.om-gp-primary') as HTMLAnchorElement | null;
    expect(primaryLink?.textContent).toContain('Open Builder Hub');
    const docLink = host.querySelector('a.om-gp-doc-link') as HTMLAnchorElement | null;
    expect(docLink?.textContent).toContain('Mini Tool docs');
    const submitBtn = [...host.querySelectorAll('button.om-gp-secondary')].find(btn => btn.textContent?.includes('I submitted it'));
    expect(submitBtn).toBeTruthy();

    // Click Step 1 in the top stepper to return, then jump back to Step 2 without re-downloading.
    const step1Btn = host.querySelector('.om-gp-stepper-btn') as HTMLButtonElement | null;
    expect(step1Btn).toBeTruthy();
    await act(async () => step1Btn!.click());
    expect(gamePublishSessionFor('game:farm')).toMatchObject({ stepIndex: 0, maxStepIndex: 1 });
    expect(host.textContent).toContain('farm-xiaohongshu.zip');
    expect(host.textContent).toContain('Continue to next step');
    // Step 2 node in the top stepper stays unlocked and clickable so the user can jump straight back.
    const step2Btn = host.querySelector('.om-gp-stepper-item[data-state="unlocked"] .om-gp-stepper-btn') as HTMLButtonElement | null;
    expect(step2Btn).toBeTruthy();
    await act(async () => step2Btn!.click());
    expect(gamePublishSessionFor('game:farm')?.stepIndex).toBe(1);
    // Return to Step 1 for the adapting/error test below.
    await act(async () => {
      gamePublishActions.editStep('game:farm', 0);
    });

    // While silent auto-adaptation is running, render calm adapting state with no manual fix buttons.
    let resolveBg!: (value: unknown) => void;
    startBgTask.mockImplementationOnce(() => new Promise(resolve => { resolveBg = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/play/index.html')) {
        return new Response('<!DOCTYPE html><html><head><script src="https://cdn.example.com/app.js"></script></head><body></body></html>', { headers: { 'content-type': 'text/html' } });
      }
      return new Response('missing', { status: 404 });
    }));
    let buildPromise!: Promise<void>;
    await act(async () => {
      buildPromise = gamePublishActions.buildPackage('game:farm');
      for (let i = 0; i < 40; i += 1) {
        if (gamePublishSessionFor('game:farm')?.package?.state === 'adapting') break;
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    });
    expect(host.textContent).toContain('Adapting for Xiaohongshu Mini Tool…');
    expect(host.textContent).not.toContain('Let Agent fix');
    expect(host.textContent).not.toContain('Download anyway');

    // Once auto-adapt fails/unavailable, surface plain guidance + Try again ONLY (no manual fix/bypass buttons).
    await act(async () => {
      resolveBg({ ok: false, reason: 'no-agent' });
      await buildPromise;
    });
    expect(host.textContent).toContain('1 issue(s) need fixing before upload');
    expect(host.textContent).toContain('cdn.example.com');
    expect(host.textContent).toContain('Move external scripts, fonts, or images into local game files');
    expect(host.textContent).toContain('Try again');
    expect(host.textContent).not.toContain('Let Agent fix');
    expect(host.textContent).not.toContain('Rebuild');
    expect(host.textContent).not.toContain('Download anyway');
    expect(handoff).not.toHaveBeenCalled();
  });

  it('completes Douyin Mini Game directly inside the right-hand panel without touching the Agent', async () => {
    gamePublishActions.open({ artifactId: 'game:dy', chatId: 'chat-1', gameId: 'dy', gameTitle: 'Runner' });
    gamePublishActions.setLinkToo('game:dy', false);
    gamePublishActions.choose('game:dy', 'douyin-minigame', { signedIn: false });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishPanel artifactId="game:dy" />
        </I18nProvider>,
      );
    });

    expect(handoff).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Get a Mini Game AppID');
    expect(host.querySelector('a.om-gp-primary')?.textContent).toContain('Open Douyin developer console');
    const doneBtn = [...host.querySelectorAll('button.om-gp-secondary')].find(btn => btn.textContent === 'Done');
    expect(doneBtn).toBeTruthy();
    await act(async () => doneBtn!.click());
    expect(gamePublishSessionFor('game:dy')?.stepIndex).toBe(1);
    expect(host.textContent).toContain('Create the project in Douyin DevTools and upload');
    expect(handoff).not.toHaveBeenCalled();
  });

  it('runs WeChat Mini Game as a 4-step workflow inside the right-hand panel without polluting the conversation', async () => {
    wx.state.mockResolvedValue({
      gameId: 'wx-game',
      appid: 'wx0123456789abcdef',
      hasKey: true,
      keyRejected: false,
      project: { exists: false, hasGameJs: false, hasGameJson: false, totalBytes: 0, mainPackageLimitBytes: 4194304, portReady: false },
      steps: [
        { key: 'account', status: 'done', later: false },
        { key: 'appid', status: 'done', later: false },
        { key: 'key', status: 'done', later: false },
        { key: 'ip', status: 'todo', later: false },
        { key: 'port', status: 'todo', later: false },
        { key: 'preview', status: 'todo', later: false },
        { key: 'upload', status: 'todo', later: false },
        { key: 'testers', status: 'todo', later: false },
        { key: 'category', status: 'todo', later: true },
        { key: 'review', status: 'todo', later: true },
        { key: 'filing', status: 'todo', later: true },
        { key: 'release', status: 'todo', later: true },
      ],
      current: 'ip',
      ipCheck: { allowed: false, ip: '203.0.113.9', checkedAt: 'now' },
      preview: null,
      upload: null,
      uploadedVersion: null,
      nextVersion: '1.0.0',
    });

    gamePublishActions.open({ artifactId: 'game:wx', chatId: 'chat-1', gameId: 'wx-game', gameTitle: 'Goose' });
    gamePublishActions.setLinkToo('game:wx', false);
    gamePublishActions.choose('game:wx', 'wechat', { signedIn: false });
    await settle();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GamePublishThread chatId="chat-1" onOpenPanel={vi.fn()} />
          <GamePublishPanel artifactId="game:wx" />
        </I18nProvider>,
      );
    });

    // Conversation thread stays clean and WeChat renders a 4-step stepper inside the panel.
    expect(handoff).not.toHaveBeenCalled();
    expect(host.querySelector('.om-gp-thread')).toBeNull();
    expect(host.querySelectorAll('.om-gp-stepper-item')).toHaveLength(4);
    expect(host.textContent).toContain('Configure WeChat Mini Game');
    expect(host.textContent).toContain('203.0.113.9');
    expect(host.textContent).toContain('Copy IP');
    expect(host.textContent).toContain('I added it, check again');
  });
});
