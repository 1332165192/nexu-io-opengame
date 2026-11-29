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
  capabilities: { auth: true, database: true, functions: true, leaderboard: true, realtime: false, multiplayer: false },
  multiplayer: { enabled: false, transport: 'none' as const, maxPlayers: 4 },
  antiCheat: { minRunDurationMs: 500, maxScorePerSecond: 250, maxScore: 100000 },
  rlsEnabled: false,
  tables: [],
  functions: [],
};

const localStatus = {
  provider: 'supabase-local' as const,
  projectRef: 'om-game1-abcd1234',
  hasManagementToken: false,
  authProviders: ['anonymous', 'email_password'] as const,
  capabilities: { auth: true, database: true, functions: true, leaderboard: true, realtime: true, multiplayer: true },
  multiplayer: { enabled: true, transport: 'supabase-realtime' as const, maxPlayers: 4 },
  isolationDir: 'backend',
  runtime: {
    state: 'running' as const,
    isolatedWorkdir: 'backend/supabase',
    projectId: 'om-game1-abcd1234',
    apiUrl: 'http://127.0.0.1:55121',
    cliInstalled: true,
    dockerRunning: true,
  },
  antiCheat: { minRunDurationMs: 500, maxScorePerSecond: 250, maxScore: 100000 },
  rlsEnabled: true,
  tables: ['player_profiles', 'game_saves', 'game_runs', 'leaderboard_scores', 'game_rooms', 'game_room_players'],
  functions: ['start-game-run', 'submit-score-verify', 'auth-platform-exchange'],
  counts: { players: 1, saves: 1, leaderboard: 1, runs: 1 },
};

const missingPrereqStatus = {
  ...localStatus,
  runtime: {
    state: 'prerequisites_missing' as const,
    isolatedWorkdir: 'backend/supabase',
    projectId: 'om-game1-abcd1234',
    cliInstalled: false,
    dockerRunning: false,
    missingPrerequisites: ['Supabase CLI', 'Docker daemon (OrbStack or Docker Desktop)'],
    setupCommands: ['brew install supabase/tap/supabase'],
  },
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
  game_rooms: [
    {
      id: 'room-1',
      code: 'ORBIT1',
      hostUserId: 'player-1234',
      status: 'lobby',
      maxPlayers: 4,
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
  ],
  migrationSql: 'create table if not exists public.player_profiles (...);',
  multiplayerMigrationSql: 'create table if not exists public.game_rooms (...);',
  liveConnected: true,
};

const sampleCheck = {
  ok: true,
  provider: 'supabase-local' as const,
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

  it('enables isolated Local Supabase from onboarding state and invokes Ask Agent callback', async () => {
    const statusSpy = vi.spyOn(gameBackendApi, 'status')
      .mockResolvedValueOnce({ ...disabledStatus, authProviders: [...disabledStatus.authProviders] })
      .mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    vi.spyOn(gameBackendApi, 'tables').mockResolvedValue(sampleTables);
    vi.spyOn(gameBackendApi, 'check').mockResolvedValue({ ...sampleCheck, authProviders: [...sampleCheck.authProviders] });
    const enableSpy = vi.spyOn(gameBackendApi, 'enable').mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    const onSendAgentPrompt = vi.fn();

    await renderPanel({ onSendAgentPrompt });
    expect(container.textContent).toContain('Enable Local Supabase');

    const askBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Ask Agent to wire SDK'));
    expect(askBtn).toBeDefined();
    act(() => {
      askBtn?.click();
    });
    expect(onSendAgentPrompt).toHaveBeenCalledTimes(1);

    const enableBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Enable Local Supabase'));
    await act(async () => {
      enableBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(enableSpy).toHaveBeenCalledWith('game-1', { provider: 'supabase-local' });
    expect(statusSpy).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('RLS Active');
    expect(container.textContent).toContain('backend/');
    expect(container.textContent).toContain('Stack Running');
  });

  it('shows setup guidance when local Supabase prerequisites are missing and supports runtime lifecycle actions', async () => {
    vi.spyOn(gameBackendApi, 'status').mockResolvedValue({ ...missingPrereqStatus, authProviders: [...missingPrereqStatus.authProviders] });
    vi.spyOn(gameBackendApi, 'tables').mockResolvedValue({
      ...sampleTables,
      liveConnected: false,
      runtimeNotice: 'Install Supabase CLI and start Docker to inspect live Postgres tables.',
    });
    vi.spyOn(gameBackendApi, 'check').mockResolvedValue({ ...sampleCheck, authProviders: [...sampleCheck.authProviders] });

    await renderPanel();
    expect(container.textContent).toContain('Setup Required');
    const setupDetails = container.querySelector<HTMLDetailsElement>('.om-sa-cloud-setup-details');
    expect(setupDetails).not.toBeNull();
    expect(setupDetails?.open).toBe(false);
    expect(container.textContent).toContain('brew install supabase/tap/supabase');

    // Global runtime banner should not repeat on unrelated sub-views such as Database.
    const dbTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Database'));
    act(() => {
      (dbTab as HTMLElement)?.click();
    });
    expect(container.querySelector('.om-sa-cloud-runtime-bar')).toBeNull();

    // Clicking the global sidebar Setup Required indicator jumps to OS & Runtime where the runtime bar lives.
    const globalSetupPill = container.querySelector<HTMLButtonElement>('.om-sa-cloud-pill-btn');
    expect(globalSetupPill).not.toBeNull();
    act(() => {
      globalSetupPill?.click();
    });
    expect(container.querySelector('.om-sa-cloud-runtime-bar')).not.toBeNull();

    const connectRemoteBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Connect Remote Cloud'));
    act(() => {
      connectRemoteBtn?.click();
    });
    expect(container.textContent).toContain('Supabase (Remote BYOK)');
    expect(container.textContent).toContain('Supabase Project URL');
  });

  it('switches across Auth, Database (including game_rooms), Functions, and Connection (Custom & Multiplayer)', async () => {
    vi.spyOn(gameBackendApi, 'status').mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    vi.spyOn(gameBackendApi, 'tables').mockResolvedValue(sampleTables);
    vi.spyOn(gameBackendApi, 'check').mockResolvedValue({ ...sampleCheck, authProviders: [...sampleCheck.authProviders] });
    const stopSpy = vi.spyOn(gameBackendApi, 'stopRuntime').mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    const updateSpy = vi.spyOn(gameBackendApi, 'updateConfig').mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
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

    const stopBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Stop Stack'));
    await act(async () => {
      stopBtn?.click();
      await Promise.resolve();
    });
    expect(stopSpy).toHaveBeenCalledWith('game-1');

    const dbTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Database'));
    act(() => {
      (dbTab as HTMLElement)?.click();
    });
    expect(container.querySelectorAll('table.om-sa-cloud-table').length).toBe(1);
    const roomsPill = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('game_rooms'));
    expect(roomsPill).toBeDefined();
    act(() => {
      (roomsPill as HTMLElement)?.click();
    });
    expect(container.textContent).toContain('ORBIT1');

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
    expect(onOpenCodeFile).toHaveBeenCalledWith('backend/supabase/migrations/002_om_game_multiplayer.sql');

    const fnTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Edge functions'));
    act(() => {
      (fnTab as HTMLElement)?.click();
    });
    const fnCodeBtns = Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.trim() === 'Code');
    expect(fnCodeBtns.length).toBe(3);
    act(() => {
      fnCodeBtns[1].click();
    });
    expect(onOpenCodeFile).toHaveBeenCalledWith('backend/supabase/functions/submit-score-verify/index.ts');
    const invokeBtns = Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.includes('Test Invoke'));
    expect(invokeBtns.length).toBe(3);
    await act(async () => {
      invokeBtns[1].click();
      await Promise.resolve();
    });
    expect(invokeSpy).toHaveBeenCalledWith('game-1', 'submit-score-verify', { score: 420 });
    expect(container.textContent).toContain('HTTP 200');

    const settingsTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Settings'));
    act(() => {
      (settingsTab as HTMLElement)?.click();
    });
    const saveMpBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Save Multiplayer Config'));
    await act(async () => {
      saveMpBtn?.click();
      await Promise.resolve();
    });
    expect(updateSpy).toHaveBeenCalledWith('game-1', {
      capabilities: { multiplayer: true, realtime: true },
      multiplayer: { enabled: true, transport: 'supabase-realtime', maxPlayers: 4 },
    });

    const securityTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Security'));
    act(() => {
      (securityTab as HTMLElement)?.click();
    });
    const fixBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Fix with Agent'));
    act(() => {
      fixBtn?.click();
    });
    expect(onSendAgentPrompt).toHaveBeenCalledWith('Wire GameBridge');
  });

  it('supports Storage buckets, AI metering, Agent integrations (API keys), and Secrets views', async () => {
    vi.spyOn(gameBackendApi, 'status').mockResolvedValue({ ...localStatus, authProviders: [...localStatus.authProviders] });
    vi.spyOn(gameBackendApi, 'tables').mockResolvedValue(sampleTables);
    vi.spyOn(gameBackendApi, 'check').mockResolvedValue({ ...sampleCheck, authProviders: [...sampleCheck.authProviders] });
    vi.spyOn(gameBackendApi, 'usage').mockResolvedValue({
      range: '24h',
      dbRequests: 12,
      dbHours: 0.25,
      storageBytes: 0,
      storageFiles: 0,
      bucketCount: 0,
      functionCalls: 2,
      mcpCalls: 1,
      aiRequests: 1,
      aiCreditsUsed: 0.5,
      aiCreditLimit: 500,
      aiSuccessRate: 100,
      aiAvgLatencyMs: 24,
      aiActivity: [
        {
          id: 'ai-1',
          runName: 'boss-dialogue',
          model: 'gemini-2.5-flash',
          provider: 'openmotion-managed',
          credits: 0.5,
          latencyMs: 24,
          status: 'ok',
          createdAt: '2026-11-29T00:00:00.000Z',
        },
      ],
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    vi.spyOn(gameBackendApi, 'storageBuckets').mockResolvedValue({ buckets: [] });
    const createBucketSpy = vi.spyOn(gameBackendApi, 'createBucket').mockResolvedValue({
      name: 'avatars',
      public: true,
      fileCount: 0,
      totalBytes: 0,
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    vi.spyOn(gameBackendApi, 'storageObjects').mockResolvedValue({
      bucket: 'avatars',
      prefix: '',
      objects: [],
      totalBytes: 0,
      fileCount: 0,
    });
    vi.spyOn(gameBackendApi, 'secrets').mockResolvedValue({
      secrets: [{ name: 'OPENAI_API_KEY', maskedValue: '••••9999', updatedAt: '2026-11-29T00:00:00.000Z' }],
    });
    vi.spyOn(gameBackendApi, 'apiKeys').mockResolvedValue({ keys: [] });
    const createKeySpy = vi.spyOn(gameBackendApi, 'createApiKey').mockResolvedValue({
      key: {
        id: 'key_1',
        label: 'External Client',
        prefix: 'om_cloud_game1_xxxx',
        scopes: ['db', 'mcp'],
        createdAt: '2026-11-29T00:00:00.000Z',
      },
      rawKey: 'om_cloud_game1_xxxx_secret',
    });
    vi.spyOn(gameBackendApi, 'mcpInfo').mockResolvedValue({
      protocol: 'mcp',
      protocolVersion: '2025-03-26',
      gameId: 'game-1',
      tools: ['cloud_status', 'cloud_storage_buckets'],
      endpoint: '/motion-api/games/game-1/backend/mcp',
    });

    await renderPanel();

    // Storage empty state + create bucket
    const storageTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Storage')) as HTMLElement;
    await act(async () => {
      storageTab.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('No buckets yet');
    const newBucketBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('New bucket'))!;
    act(() => newBucketBtn.click());
    const bucketInput = container.querySelector<HTMLInputElement>('input[aria-label="Bucket name"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(bucketInput, 'avatars');
      bucketInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const createBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Create')!;
    await act(async () => {
      createBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(createBucketSpy).toHaveBeenCalledWith('game-1', { name: 'avatars', public: true });
    expect(container.textContent).toContain('This folder is currently empty');

    // AI dashboard
    const aiTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.trim() === 'AI') as HTMLElement;
    await act(async () => {
      aiTab.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('boss-dialogue');
    expect(container.textContent).toContain('Credits used');

    // Agent integrations (CLI & MCP + API keys)
    const integTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Agent integrations')) as HTMLElement;
    await act(async () => {
      integTab.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const createKeyBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('Create API Key'))!;
    await act(async () => {
      createKeyBtn.click();
      await Promise.resolve();
    });
    expect(createKeySpy).toHaveBeenCalled();
    expect(container.textContent).toContain('om_cloud_game1_xxxx_secret');

    // Secrets
    const secretsTab = Array.from(container.querySelectorAll('[role="tab"]')).find(t => t.textContent?.includes('Secrets')) as HTMLElement;
    await act(async () => {
      secretsTab.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('OPENAI_API_KEY');
    expect(container.textContent).toContain('••••9999');
  });
});
