// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { gameBackendApi } from '../motion/game/gameCatalog';
import { GameCloudPanel } from './GameCloudPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const disabledStatus = {
  provider: 'none' as const,
  hasManagementToken: false,
  authProviders: ['anonymous', 'email_password'] as const,
  capabilities: { auth: true, database: true, functions: true, leaderboard: true },
  antiCheat: { minRunDurationMs: 500, maxScorePerSecond: 250, maxScore: 100000 },
  rlsEnabled: false,
  tables: [],
  functions: [],
};

const localStatus = {
  provider: 'local' as const,
  hasManagementToken: false,
  authProviders: ['anonymous', 'email_password'] as const,
  capabilities: { auth: true, database: true, functions: true, leaderboard: true },
  antiCheat: { minRunDurationMs: 500, maxScorePerSecond: 250, maxScore: 100000 },
  rlsEnabled: true,
  tables: ['player_profiles', 'game_saves', 'game_runs', 'leaderboard_scores'],
  functions: ['start-game-run', 'submit-score-verify', 'auth-platform-exchange'],
  counts: { players: 1, saves: 1, leaderboard: 1, runs: 1 },
};

const sampleTables = {
  player_profiles: [
    {
      id: 'player-1234',
      email: null,
      nickname: 'Guest_p1',
      isAnonymous: true,
      platform: 'web',
      bestScore: 420,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
  ],
  game_saves: [
    {
      userId: 'player-1234',
      slot: 'default',
      revision: 2,
      level: 3,
      coins: 90,
      payload: {},
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
  ],
  leaderboard_scores: [
    {
      rank: 1,
      id: 1,
      userId: 'player-1234',
      nickname: 'Guest_p1',
      score: 420,
      platform: 'web',
      createdAt: '2026-11-27T00:00:00.000Z',
    },
  ],
  game_runs: [],
  migrationSql: 'create table if not exists public.player_profiles (...);',
};

const sampleCheck = {
  ok: true,
  provider: 'local' as const,
  rlsEnabled: true,
  authProviders: ['anonymous', 'email_password'] as const,
  tables: ['player_profiles', 'game_saves', 'game_runs', 'leaderboard_scores'],
  functions: ['start-game-run', 'submit-score-verify', 'auth-platform-exchange'],
  checks: [
    { id: 'rls-enabled', label: 'Row Level Security (RLS)', status: 'pass' as const, detail: 'RLS enabled.' },
    { id: 'game-bridge', label: 'Unified GameBridge SDK', status: 'warn' as const, detail: 'Missing bridge', fixPrompt: 'Wire GameBridge' },
  ],
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

async function renderPanel(props: Partial<Parameters<typeof GameCloudPanel>[0]> = {}) {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <GameCloudPanel gameId="game-1" gameTitle="Neon Orbit" {...props} />
      </I18nProvider>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('GameCloudPanel', () => {
  it('shows playable-ad isolation notice when playableAd is true', async () => {
    vi.spyOn(gameBackendApi, 'status').mockResolvedValue({ ...disabledStatus, authProviders: [...disabledStatus.authProviders] });
    vi.spyOn(gameBackendApi, 'tables').mockResolvedValue(sampleTables);
    vi.spyOn(gameBackendApi, 'check').mockResolvedValue({ ...sampleCheck, authProviders: [...sampleCheck.authProviders] });

    await renderPanel({ playableAd: true });
    expect(container.textContent).toContain('Playable Ads run 100% offline');
  });

  it('enables Local Cloud from disabled onboarding state and invokes Ask Agent callback', async () => {
    const statusSpy = vi.spyOn(gameBackendApi, 'status')
      .mockResolvedValueOnce({ ...disabledStatus, authProviders: [...disabledStatus.authProviders] })
      .mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    vi.spyOn(gameBackendApi, 'tables').mockResolvedValue(sampleTables);
    vi.spyOn(gameBackendApi, 'check').mockResolvedValue({ ...sampleCheck, authProviders: [...sampleCheck.authProviders] });
    const enableSpy = vi.spyOn(gameBackendApi, 'enable').mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    const onSendAgentPrompt = vi.fn();

    await renderPanel({ onSendAgentPrompt });
    expect(container.textContent).toContain('Enable Local Cloud');

    const askBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Ask Agent to wire SDK'));
    expect(askBtn).toBeDefined();
    act(() => {
      askBtn?.click();
    });
    expect(onSendAgentPrompt).toHaveBeenCalledTimes(1);

    const enableBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Enable Local Cloud'));
    await act(async () => {
      enableBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(enableSpy).toHaveBeenCalledWith('game-1', { provider: 'local' });
    expect(statusSpy).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('RLS Active');
  });

  it('switches across Auth, Database, Functions (Test Invoke), and Connection (Fix with Agent)', async () => {
    vi.spyOn(gameBackendApi, 'status').mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    vi.spyOn(gameBackendApi, 'tables').mockResolvedValue(sampleTables);
    vi.spyOn(gameBackendApi, 'check').mockResolvedValue({ ...sampleCheck, authProviders: [...sampleCheck.authProviders] });
    const invokeSpy = vi.spyOn(gameBackendApi, 'invokeFunction').mockResolvedValue({
      ok: true,
      status: 200,
      slug: 'submit-score-verify',
      durationMs: 4,
      result: { accepted: true, rank: 1 },
    });
    const onOpenCodeFile = vi.fn();
    const onSendAgentPrompt = vi.fn();

    await renderPanel({ onOpenCodeFile, onSendAgentPrompt });
    expect(container.textContent).toContain('Guest_p1');

    const dbTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Database'));
    act(() => {
      (dbTab as HTMLElement)?.click();
    });
    expect(container.querySelectorAll('table.om-sa-cloud-table').length).toBe(1);
    const schemaBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Schema');
    act(() => {
      schemaBtn?.click();
    });
    expect(container.textContent).toContain('Row-Level Security Policy');
    expect(container.querySelector('.om-design-code-pre[data-lang="sql"]')).not.toBeNull();
    const jsonBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === 'JSON');
    act(() => {
      jsonBtn?.click();
    });
    expect(container.querySelector('.om-design-code-pre[data-lang="json"]')).not.toBeNull();
    const tableBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Table');
    act(() => {
      tableBtn?.click();
    });
    const viewSqlBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('View SQL'));
    act(() => {
      viewSqlBtn?.click();
    });
    expect(onOpenCodeFile).toHaveBeenCalledWith('supabase/migrations/001_om_game_core.sql');

    const fnTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Functions'));
    act(() => {
      (fnTab as HTMLElement)?.click();
    });
    const fnCodeBtns = Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.trim() === 'Code');
    expect(fnCodeBtns.length).toBe(3);
    act(() => {
      fnCodeBtns[1].click();
    });
    expect(onOpenCodeFile).toHaveBeenCalledWith('supabase/functions/submit-score-verify/index.ts');
    const invokeBtns = Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.includes('Test Invoke'));
    expect(invokeBtns.length).toBe(3);
    await act(async () => {
      invokeBtns[1].click();
      await Promise.resolve();
    });
    expect(invokeSpy).toHaveBeenCalledWith('game-1', 'submit-score-verify', { score: 420 });
    expect(container.textContent).toContain('HTTP 200');
    expect(container.querySelector('.om-design-code-pre[data-lang="json"]')).not.toBeNull();

    const connTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Connection'));
    act(() => {
      (connTab as HTMLElement)?.click();
    });
    const fixBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Fix with Agent'));
    act(() => {
      fixBtn?.click();
    });
    expect(onSendAgentPrompt).toHaveBeenCalledWith('Wire GameBridge');
  });
});
