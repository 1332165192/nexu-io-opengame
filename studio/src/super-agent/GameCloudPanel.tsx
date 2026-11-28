import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  GameAuthProvider,
  GameBackendCheckReport,
  GameBackendProvider,
} from '../../../shared/game-contract';
import { Select, Toggle } from '../components/ui';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { CodeViewer } from '../design/CodeViewer';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import {
  gameBackendApi,
  type GameBackendInvokeResponse,
  type GameBackendStatusResponse,
  type GameBackendTablesResponse,
} from '../motion/game/gameCatalog';

type CloudModuleTab = 'auth' | 'database' | 'functions' | 'connection';
type TableName = 'player_profiles' | 'game_saves' | 'leaderboard_scores' | 'game_runs';
type DatabaseSubView = 'table' | 'schema' | 'json';
type AuthPlayerFilter = 'all' | 'registered' | 'guest';

const AUTH_PROVIDER_ITEMS: ReadonlyArray<{
  id: GameAuthProvider;
  label: string;
  description: string;
}> = [
  {
    id: 'anonymous',
    label: 'Guest (Anonymous)',
    description: 'Zero-friction instant play with lossless account linking later.',
  },
  {
    id: 'email_password',
    label: 'Email & Password',
    description: 'Standard email signup, login, and guest-to-account upgrade.',
  },
  {
    id: 'platform_native',
    label: 'Platform Silent Auth',
    description: 'Bridge WeChat, TikTok, or Meta player login via auth-platform-exchange.',
  },
];

const SERVER_FUNCTIONS: ReadonlyArray<{
  slug: string;
  title: string;
  verifyJwt: boolean;
  description: string;
}> = [
  {
    slug: 'start-game-run',
    title: 'Start Game Run',
    verifyJwt: true,
    description: 'Issues a signed one-time runId and seed at round start.',
  },
  {
    slug: 'submit-score-verify',
    title: 'Verify & Submit Score',
    verifyJwt: true,
    description: 'Verifies run ticket, duration, and rate limits before writing to leaderboard.',
  },
  {
    slug: 'auth-platform-exchange',
    title: 'Platform Login Bridge',
    verifyJwt: false,
    description: 'Exchanges WeChat/TikTok/Meta login codes for a unified game JWT.',
  },
];

const TABLE_METADATA: Record<TableName, {
  label: string;
  rlsPolicy: string;
  columns: ReadonlyArray<{ name: string; sqlType: string; constraint: string; purpose: string }>;
}> = {
  player_profiles: {
    label: 'Players',
    rlsPolicy: 'Public read for nicknames & best scores; authenticated owner-only writes (auth.uid() = id).',
    columns: [
      { name: 'id', sqlType: 'uuid', constraint: 'PRIMARY KEY · FK auth.users', purpose: 'Unique player identity preserved across guest upgrade' },
      { name: 'nickname', sqlType: 'text', constraint: 'NOT NULL · DEFAULT \'Player\'', purpose: 'Display name shown in HUD & leaderboard' },
      { name: 'email', sqlType: 'text', constraint: 'NULLABLE', purpose: 'Bound account email (null while Guest)' },
      { name: 'platform', sqlType: 'text', constraint: 'NOT NULL · DEFAULT \'web\'', purpose: 'Origin runtime (web / wechat / tiktok / meta)' },
      { name: 'best_score', sqlType: 'int4', constraint: 'NOT NULL · DEFAULT 0', purpose: 'Highest verified score across all runs' },
      { name: 'updated_at', sqlType: 'timestamptz', constraint: 'NOT NULL · DEFAULT now()', purpose: 'Last profile or score update timestamp' },
    ],
  },
  game_saves: {
    label: 'Cloud Saves',
    rlsPolicy: 'Strict owner-only read/write isolation (auth.uid() = user_id); cross-player queries return zero rows.',
    columns: [
      { name: 'user_id', sqlType: 'uuid', constraint: 'PRIMARY KEY (user_id, slot)', purpose: 'Owning player UUID' },
      { name: 'slot', sqlType: 'text', constraint: 'NOT NULL · DEFAULT \'default\'', purpose: 'Named save slot identifier' },
      { name: 'revision', sqlType: 'int4', constraint: 'NOT NULL · DEFAULT 1', purpose: 'Optimistic lock version (HTTP 409 on stale writes)' },
      { name: 'level', sqlType: 'int4', constraint: 'NOT NULL · DEFAULT 1', purpose: 'Current campaign/stage progress' },
      { name: 'coins', sqlType: 'int4', constraint: 'NOT NULL · CHECK >= 0', purpose: 'Persisted soft currency balance' },
      { name: 'payload', sqlType: 'jsonb', constraint: 'NOT NULL · DEFAULT \'{}\'', purpose: 'Arbitrary game state & run stats JSON' },
      { name: 'updated_at', sqlType: 'timestamptz', constraint: 'NOT NULL · DEFAULT now()', purpose: 'Last save sync timestamp' },
    ],
  },
  leaderboard_scores: {
    label: 'Leaderboard',
    rlsPolicy: 'Public read-only ranking stream; direct client inserts blocked (writes flow through submit-score-verify).',
    columns: [
      { name: 'id', sqlType: 'int8', constraint: 'GENERATED ALWAYS AS IDENTITY PK', purpose: 'Monotonic leaderboard entry sequence' },
      { name: 'board_id', sqlType: 'text', constraint: 'NOT NULL · DEFAULT \'main\'', purpose: 'Leaderboard partition identifier' },
      { name: 'user_id', sqlType: 'uuid', constraint: 'NOT NULL · FK auth.users', purpose: 'Submitting player UUID' },
      { name: 'nickname', sqlType: 'text', constraint: 'NOT NULL', purpose: 'Player display name snapshot at submission' },
      { name: 'score', sqlType: 'int4', constraint: 'NOT NULL · CHECK >= 0', purpose: 'Server-verified round score' },
      { name: 'platform', sqlType: 'text', constraint: 'NOT NULL · DEFAULT \'web\'', purpose: 'Platform channel tag' },
      { name: 'created_at', sqlType: 'timestamptz', constraint: 'NOT NULL · DEFAULT now()', purpose: 'Verification timestamp' },
    ],
  },
  game_runs: {
    label: 'Game Runs',
    rlsPolicy: 'Owner-only read access for audit visibility; run minting & consumption restricted to Edge Functions.',
    columns: [
      { name: 'id', sqlType: 'uuid', constraint: 'PRIMARY KEY · DEFAULT gen_random_uuid()', purpose: 'One-time anti-cheat run ticket' },
      { name: 'user_id', sqlType: 'uuid', constraint: 'NOT NULL · FK auth.users', purpose: 'Owning player UUID' },
      { name: 'started_at', sqlType: 'timestamptz', constraint: 'NOT NULL · DEFAULT now()', purpose: 'Server round start timestamp' },
      { name: 'consumed_at', sqlType: 'timestamptz', constraint: 'NULLABLE', purpose: 'Timestamp when ticket was finalized' },
      { name: 'verified_score', sqlType: 'int4', constraint: 'NULLABLE', purpose: 'Accepted score after rate/duration verification' },
    ],
  },
};

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatRunDuration(startedAt: string, consumedAt: string | null): string {
  if (!consumedAt) return '—';
  const diff = new Date(consumedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(diff) || diff < 0) return '—';
  return diff >= 1000 ? `${(diff / 1000).toFixed(1)}s` : `${Math.round(diff)}ms`;
}

function summarizePayloadEntries(payload: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(payload).slice(0, 4).map(([k, v]) => {
    if (Array.isArray(v)) return [k, `[${v.length}]`];
    if (v && typeof v === 'object') return [k, '{…}'];
    return [k, String(v)];
  });
}

function CopyIdButton({
  value,
  onCopied,
}: {
  value: string;
  onCopied: () => void;
}) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      onCopied();
      window.setTimeout(() => setDone(false), 1400);
    } catch {
      // Clipboard unavailable in restricted test DOMs.
    }
  };

  return (
    <Button
      variant="plain"
      type="button"
      className="om-sa-cloud-id-chip"
      title={value}
      aria-label={t('Copy')}
      onClick={() => void handleCopy()}
    >
      <span>{value.slice(0, 8)}</span>
      <RemixIcon name={done ? 'check-line' : 'file-copy-line'} size={11} />
    </Button>
  );
}

export function GameCloudPanel({
  gameId,
  gameTitle,
  playableAd,
  onNotify,
  onOpenCodeFile,
  onSendAgentPrompt,
  onBackendUpdated,
}: {
  gameId: string;
  gameTitle: string;
  playableAd?: boolean;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenCodeFile?: (filePath: string) => void;
  onSendAgentPrompt?: (prompt: string) => void;
  onBackendUpdated?: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<CloudModuleTab>('auth');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<GameBackendStatusResponse | null>(null);
  const [tables, setTables] = useState<GameBackendTablesResponse | null>(null);
  const [selectedTable, setSelectedTable] = useState<TableName>('player_profiles');
  const [dbSubView, setDbSubView] = useState<DatabaseSubView>('table');
  const [expandedSaveKey, setExpandedSaveKey] = useState<string | null>(null);
  const [playerSearch, setPlayerSearch] = useState('');
  const [playerFilter, setPlayerFilter] = useState<AuthPlayerFilter>('all');
  const [tableSearch, setTableSearch] = useState('');
  const [checkReport, setCheckReport] = useState<GameBackendCheckReport | null>(null);

  const [providerDraft, setProviderDraft] = useState<GameBackendProvider>('local');
  const [projectUrlDraft, setProjectUrlDraft] = useState('');
  const [anonKeyDraft, setAnonKeyDraft] = useState('');
  const [patDraft, setPatDraft] = useState('');

  const [minDurationDraft, setMinDurationDraft] = useState('500');
  const [maxRateDraft, setMaxRateDraft] = useState('250');
  const [maxScoreDraft, setMaxScoreDraft] = useState('100000');

  const [testScoreDraft, setTestScoreDraft] = useState('420');
  const [invokingSlug, setInvokingSlug] = useState<string | null>(null);
  const [invokeResult, setInvokeResult] = useState<GameBackendInvokeResponse | null>(null);

  const notifyCopied = useCallback(() => {
    onNotify?.(t('Copied to clipboard'), 'info');
  }, [onNotify, t]);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const [nextStatus, nextTables, nextCheck] = await Promise.all([
        gameBackendApi.status(gameId),
        gameBackendApi.tables(gameId),
        gameBackendApi.check(gameId),
      ]);
      setStatus(nextStatus);
      setTables(nextTables);
      setCheckReport(nextCheck);
      setProviderDraft(nextStatus.provider === 'none' ? 'local' : nextStatus.provider);
      setProjectUrlDraft(nextStatus.projectUrl ?? '');
      setMinDurationDraft(String(nextStatus.antiCheat?.minRunDurationMs ?? 500));
      setMaxRateDraft(String(nextStatus.antiCheat?.maxScorePerSecond ?? 250));
      setMaxScoreDraft(String(nextStatus.antiCheat?.maxScore ?? 100000));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to load cloud backend state'));
    } finally {
      setLoading(false);
    }
  }, [gameId, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const playerById = useMemo(() => {
    const map = new Map<string, GameBackendTablesResponse['player_profiles'][number]>();
    for (const p of tables?.player_profiles ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [tables?.player_profiles]);

  const filteredPlayers = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    return (tables?.player_profiles ?? []).filter(p => {
      if (playerFilter === 'guest' && !p.isAnonymous) return false;
      if (playerFilter === 'registered' && p.isAnonymous) return false;
      if (!q) return true;
      return `${p.nickname} ${p.email ?? ''} ${p.platform} ${p.id}`.toLowerCase().includes(q);
    });
  }, [tables?.player_profiles, playerSearch, playerFilter]);

  const activeRawRows = useMemo(() => {
    if (!tables) return [];
    if (selectedTable === 'player_profiles') return tables.player_profiles;
    if (selectedTable === 'game_saves') return tables.game_saves;
    if (selectedTable === 'leaderboard_scores') return tables.leaderboard_scores;
    return tables.game_runs;
  }, [tables, selectedTable]);

  const filteredTableRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return activeRawRows;
    return activeRawRows.filter(row => {
      const uid = 'userId' in row ? row.userId : ('id' in row && typeof row.id === 'string' ? row.id : '');
      const owner = uid ? playerById.get(uid)?.nickname ?? '' : '';
      return `${owner} ${JSON.stringify(row)}`.toLowerCase().includes(q);
    });
  }, [activeRawRows, tableSearch, playerById]);

  const handleEnableLocal = async () => {
    setBusy(true);
    try {
      await gameBackendApi.enable(gameId, { provider: 'local' });
      onNotify?.(t('Local Cloud enabled'), 'info');
      onBackendUpdated?.();
      await refresh(true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Could not enable Local Cloud'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAuthProvider = async (authId: GameAuthProvider, enabled: boolean) => {
    if (!status) return;
    const current = new Set(status.authProviders);
    if (enabled) current.add(authId);
    else current.delete(authId);
    const next = [...current];
    if (!next.length) {
      onNotify?.(t('Keep at least one auth provider enabled'), 'error');
      return;
    }
    setBusy(true);
    try {
      await gameBackendApi.updateConfig(gameId, { authProviders: next });
      onBackendUpdated?.();
      await refresh(true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Could not update auth providers'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAntiCheat = async () => {
    setBusy(true);
    try {
      await gameBackendApi.updateConfig(gameId, {
        antiCheat: {
          minRunDurationMs: Number(minDurationDraft) || 500,
          maxScorePerSecond: Number(maxRateDraft) || 250,
          maxScore: Number(maxScoreDraft) || 100000,
        },
      });
      onNotify?.(t('Anti-cheat rules updated'), 'info');
      await refresh(true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Could not update anti-cheat rules'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTestInvoke = async (slug: string) => {
    setInvokingSlug(slug);
    try {
      const payload = slug === 'submit-score-verify'
        ? { score: Math.max(0, Math.floor(Number(testScoreDraft) || 420)) }
        : slug === 'auth-platform-exchange'
          ? { platform: 'wechat' }
          : undefined;
      const result = await gameBackendApi.invokeFunction(gameId, slug, payload);
      setInvokeResult(result);
      await refresh(true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Function invocation failed'), 'error');
    } finally {
      setInvokingSlug(null);
    }
  };

  const handleSaveConnection = async () => {
    setBusy(true);
    try {
      await gameBackendApi.updateConfig(gameId, {
        provider: providerDraft,
        ...(providerDraft === 'supabase' ? {
          projectUrl: projectUrlDraft.trim(),
          ...(anonKeyDraft.trim() ? { anonKey: anonKeyDraft.trim() } : {}),
          ...(patDraft.trim() ? { managementToken: patDraft.trim() } : {}),
        } : {}),
      });
      setAnonKeyDraft('');
      setPatDraft('');
      onNotify?.(t('Backend connection saved'), 'info');
      onBackendUpdated?.();
      await refresh(true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Could not save backend connection'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePushSupabase = async () => {
    setBusy(true);
    try {
      const res = await gameBackendApi.pushSupabase(gameId);
      onNotify?.(t('Pushed schema and {count} functions to Supabase', { count: res.deployedFunctions.length }), 'info');
      await refresh(true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t('Supabase push failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyText = async (textToCopy: string) => {
    try {
      await navigator.clipboard.writeText(textToCopy);
      notifyCopied();
    } catch {
      onNotify?.(t('Could not copy to clipboard'), 'error');
    }
  };

  if (playableAd) {
    return (
      <div className="om-sa-cloud-stage">
        <div className="om-sa-cloud-onboarding">
          <span className="om-sa-cloud-hero-icon" data-tone="warn">
            <RemixIcon name="lock-line" size={22} />
          </span>
          <h3>{t('Playable Ads run 100% offline')}</h3>
          <p className="om-muted">
            {t('Ad networks prohibit external network requests and account logins inside playable ads. Disable Ad-revenue mode to build a full-stack game with Auth and Cloud Saves.')}
          </p>
        </div>
      </div>
    );
  }

  if (loading && !status) {
    return (
      <div className="om-sa-cloud-stage">
        <div className="om-sa-cloud-onboarding">
          <OpenDesignLoadingMark height={24} />
          <p className="om-muted">{t('Loading cloud backend…')}</p>
        </div>
      </div>
    );
  }

  if (error && !status) {
    return (
      <div className="om-sa-cloud-stage">
        <div className="om-sa-cloud-onboarding">
          <RemixIcon name="error-warning-line" size={24} />
          <strong>{error}</strong>
          <Button variant="plain" className="om-sa-cloud-btn" onClick={() => void refresh()}>
            <RemixIcon name="refresh-line" size={14} />
            <span>{t('Retry')}</span>
          </Button>
        </div>
      </div>
    );
  }

  const enabled = Boolean(status && status.provider !== 'none');

  if (!enabled) {
    return (
      <div className="om-sa-cloud-stage">
        <div className="om-sa-cloud-onboarding">
          <span className="om-sa-cloud-hero-icon">
            <RemixIcon name="cloud-line" size={24} />
          </span>
          <h3>{t('Full-Stack Cloud for {title}', { title: gameTitle })}</h3>
          <p className="om-muted">
            {t('Provision zero-config Auth, RLS-isolated Cloud Saves, and Anti-Cheat Leaderboards locally, or connect your own Supabase project anytime.')}
          </p>
          <div className="om-sa-cloud-onboarding-actions">
            <Button
              variant="plain"
              className="om-sa-cloud-btn om-sa-cloud-btn-primary"
              disabled={busy}
              onClick={() => void handleEnableLocal()}
            >
              <RemixIcon name="cloud-line" size={14} />
              <span>{t('Enable Local Cloud')}</span>
            </Button>
            {onSendAgentPrompt && (
              <Button
                variant="plain"
                className="om-sa-cloud-btn"
                disabled={busy}
                onClick={() => onSendAgentPrompt(
                  `Enable full-stack cloud capabilities (sdk/game-bridge.js guest-first auth, cloud saves, and verified leaderboard) for this game (${gameTitle}).`,
                )}
              >
                <RemixIcon name="sparkling-line" size={14} />
                <span>{t('Ask Agent to wire SDK')}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const tableTabs: Array<{ key: TableName; rowsCount: number }> = [
    { key: 'player_profiles', rowsCount: tables?.player_profiles.length ?? 0 },
    { key: 'game_saves', rowsCount: tables?.game_saves.length ?? 0 },
    { key: 'leaderboard_scores', rowsCount: tables?.leaderboard_scores.length ?? 0 },
    { key: 'game_runs', rowsCount: tables?.game_runs.length ?? 0 },
  ];

  const kpiCards: Array<{ label: string; count: number; targetTab: CloudModuleTab; targetTable: TableName }> = [
    { label: t('Player Accounts'), count: status?.counts?.players ?? tables?.player_profiles.length ?? 0, targetTab: 'auth', targetTable: 'player_profiles' },
    { label: t('Cloud Saves'), count: status?.counts?.saves ?? tables?.game_saves.length ?? 0, targetTab: 'database', targetTable: 'game_saves' },
    { label: t('Leaderboard'), count: status?.counts?.leaderboard ?? tables?.leaderboard_scores.length ?? 0, targetTab: 'database', targetTable: 'leaderboard_scores' },
    { label: t('Game Runs'), count: status?.counts?.runs ?? tables?.game_runs.length ?? 0, targetTab: 'database', targetTable: 'game_runs' },
  ];

  const activeSchema = TABLE_METADATA[selectedTable];

  return (
    <div className="om-sa-cloud-stage">
      <div className="om-sa-cloud-top">
        <div className="om-sa-cloud-header">
          <div className="om-sa-cloud-status-row">
            <span className="om-sa-cloud-pill" data-tone="accent">
              <span className="om-sa-cloud-live-dot" aria-hidden="true" />
              <RemixIcon name="cloud-line" size={13} />
              <span>{status?.provider === 'supabase' ? t('Supabase BYOK') : t('Local Cloud')}</span>
            </span>
            <span
              className="om-sa-cloud-pill"
              data-tone={status?.rlsEnabled ? 'ok' : 'warn'}
              title={t('Row-Level Security isolates each player\'s private saves and runs')}
            >
              <RemixIcon name="shield-check-line" size={13} />
              <span>{status?.rlsEnabled ? t('RLS Active') : t('RLS Off')}</span>
            </span>
          </div>
          <IconButton
            variant="ghost"
            className="motion-icon-button"
            aria-label={t('Refresh')}
            disabled={busy}
            onClick={() => void refresh(true)}
            icon={<RemixIcon name="refresh-line" size={15} />}
          />
        </div>

        <div className="om-sa-cloud-kpis">
          {kpiCards.map(kpi => (
            <Button
              key={kpi.targetTable}
              variant="plain"
              type="button"
              className="om-sa-cloud-kpi"
              data-active={(tab === kpi.targetTab && (tab !== 'database' || selectedTable === kpi.targetTable)) || undefined}
              onClick={() => {
                setTab(kpi.targetTab);
                setSelectedTable(kpi.targetTable);
              }}
            >
              <span className="om-sa-cloud-kpi-label">{kpi.label}</span>
              <strong className="om-sa-cloud-kpi-value">{kpi.count}</strong>
            </Button>
          ))}
        </div>

        <div className="om-sa-cloud-tabs" role="tablist" aria-label={t('Cloud modules')}>
          {([
            { id: 'auth' as const, label: 'Auth', icon: 'user-3-line' },
            { id: 'database' as const, label: 'Database', icon: 'stack-line' },
            { id: 'functions' as const, label: 'Functions', icon: 'terminal-box-line' },
            { id: 'connection' as const, label: 'Connection', icon: 'plug-line' },
          ]).map(item => (
            <Button
              key={item.id}
              variant="plain"
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              data-active={tab === item.id || undefined}
              className="om-sa-cloud-tab"
              onClick={() => setTab(item.id)}
            >
              <RemixIcon name={item.icon} size={14} />
              <span>{t(item.label)}</span>
            </Button>
          ))}
        </div>
      </div>

      <div className="om-sa-cloud-scroll">
        {tab === 'auth' && (
          <div className="om-sa-cloud-section">
            <div className="om-sa-cloud-card">
              <div className="om-sa-cloud-card-head">
                <div className="om-sa-cloud-card-title">
                  <strong>{t('Auth Providers')}</strong>
                  <small className="om-muted">{t('Guest-first lossless upgrade supported')}</small>
                </div>
              </div>
              <div className="om-sa-cloud-flat-list">
                {AUTH_PROVIDER_ITEMS.map(item => {
                  const checked = status?.authProviders.includes(item.id) ?? false;
                  return (
                    <div key={item.id} className="om-sa-cloud-flat-row">
                      <div className="om-sa-cloud-row-copy">
                        <strong>{t(item.label)}</strong>
                        <small>{t(item.description)}</small>
                      </div>
                      <Toggle
                        label={t(item.label)}
                        checked={checked}
                        disabled={busy}
                        onCommit={next => void handleToggleAuthProvider(item.id, next)}
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="om-sa-cloud-card">
              <div className="om-sa-cloud-card-head om-sa-cloud-card-head-wrap">
                <div className="om-sa-cloud-card-title">
                  <strong>{t('Players ({count})', { count: tables?.player_profiles.length ?? 0 })}</strong>
                </div>
                <div className="om-sa-cloud-toolbar-right">
                  <div className="om-sa-cloud-seg" role="group" aria-label={t('Player Accounts')}>
                    {([
                      { id: 'all' as const, label: 'All' },
                      { id: 'registered' as const, label: 'Registered' },
                      { id: 'guest' as const, label: 'Guest' },
                    ]).map(f => (
                      <Button
                        key={f.id}
                        variant="plain"
                        type="button"
                        data-active={playerFilter === f.id || undefined}
                        className="om-sa-cloud-seg-btn"
                        onClick={() => setPlayerFilter(f.id)}
                      >
                        {t(f.label)}
                      </Button>
                    ))}
                  </div>
                  <div className="om-sa-cloud-search">
                    <RemixIcon name="search-line" size={13} />
                    <input
                      type="search"
                      value={playerSearch}
                      placeholder={t('Search players…')}
                      onChange={e => setPlayerSearch(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              {filteredPlayers.length ? (
                <div className="om-sa-cloud-table-wrap">
                  <table className="om-sa-cloud-table">
                    <thead>
                      <tr>
                        <th>{t('Player')}</th>
                        <th>{t('Type')}</th>
                        <th>{t('Account')}</th>
                        <th className="om-sa-cloud-num">{t('Best Score')}</th>
                        <th>{t('Joined')}</th>
                        <th>ID</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPlayers.slice(0, 50).map(player => (
                        <tr key={player.id}>
                          <td>
                            <div className="om-sa-cloud-player-cell">
                              <span className="om-sa-cloud-avatar" data-guest={player.isAnonymous || undefined}>
                                {player.nickname.slice(0, 1).toUpperCase()}
                              </span>
                              <strong>{player.nickname}</strong>
                            </div>
                          </td>
                          <td>
                            <span
                              className="om-sa-cloud-badge"
                              data-tone={player.isAnonymous ? 'neutral' : 'ok'}
                            >
                              {player.isAnonymous ? t('Guest') : t('Registered')}
                            </span>
                          </td>
                          <td>
                            <span className={player.email ? 'om-sa-cloud-cell-strong' : 'om-sa-cloud-cell-muted'}>
                              {player.email || (player.platform !== 'web' ? player.platform : t('Anonymous'))}
                            </span>
                          </td>
                          <td className="om-sa-cloud-num">
                            <strong>{player.bestScore}</strong>
                          </td>
                          <td className="om-sa-cloud-cell-muted" title={player.createdAt}>
                            {formatShortTime(player.createdAt)}
                          </td>
                          <td>
                            <CopyIdButton value={player.id} onCopied={notifyCopied} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="om-muted om-sa-cloud-empty">
                  {(tables?.player_profiles.length ?? 0) === 0
                    ? t('No players yet. Play the preview to create a guest session.')
                    : t('No matching players')}
                </p>
              )}
            </div>
          </div>
        )}

        {tab === 'database' && (
          <div className="om-sa-cloud-section">
            <div className="om-sa-cloud-table-pills" role="tablist" aria-label={t('Tables')}>
              {tableTabs.map(item => (
                <Button
                  key={item.key}
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={selectedTable === item.key}
                  data-active={selectedTable === item.key || undefined}
                  className="om-sa-cloud-table-pill"
                  onClick={() => {
                    setSelectedTable(item.key);
                    setExpandedSaveKey(null);
                  }}
                >
                  <RemixIcon name="stack-line" size={12} />
                  <span>{item.key}</span>
                  <small>{item.rowsCount}</small>
                </Button>
              ))}
            </div>

            <div className="om-sa-cloud-card">
              <div className="om-sa-cloud-card-head om-sa-cloud-card-head-wrap">
                <div className="om-sa-cloud-card-title">
                  <strong>{selectedTable}</strong>
                  <span className="om-sa-cloud-pill">
                    {t('{count} rows', { count: filteredTableRows.length })}
                  </span>
                </div>
                <div className="om-sa-cloud-toolbar-right">
                  {dbSubView !== 'schema' && (
                    <div className="om-sa-cloud-search">
                      <RemixIcon name="search-line" size={13} />
                      <input
                        type="search"
                        value={tableSearch}
                        placeholder={t('Filter rows…')}
                        onChange={e => setTableSearch(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="om-sa-cloud-seg" role="group" aria-label={selectedTable}>
                    {([
                      { id: 'table' as const, label: 'Table' },
                      { id: 'schema' as const, label: 'Schema' },
                      { id: 'json' as const, label: 'JSON' },
                    ]).map(mode => (
                      <Button
                        key={mode.id}
                        variant="plain"
                        type="button"
                        data-active={dbSubView === mode.id || undefined}
                        className="om-sa-cloud-seg-btn"
                        onClick={() => setDbSubView(mode.id)}
                      >
                        {t(mode.label)}
                      </Button>
                    ))}
                  </div>
                  <IconButton
                    variant="ghost"
                    className="motion-icon-button"
                    aria-label={t('Copy')}
                    onClick={() => void handleCopyText(
                      dbSubView === 'schema' && tables?.migrationSql
                        ? tables.migrationSql
                        : JSON.stringify(filteredTableRows, null, 2),
                    )}
                    icon={<RemixIcon name="file-copy-line" size={14} />}
                  />
                  {onOpenCodeFile && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-cloud-btn"
                      onClick={() => onOpenCodeFile('supabase/migrations/001_om_game_core.sql')}
                    >
                      <RemixIcon name="code-s-slash-line" size={13} />
                      <span>{t('View SQL')}</span>
                    </Button>
                  )}
                </div>
              </div>

              {dbSubView === 'table' && (
                filteredTableRows.length > 0 ? (
                  <div className="om-sa-cloud-table-wrap">
                    {selectedTable === 'player_profiles' && (
                      <table className="om-sa-cloud-table">
                        <thead>
                          <tr>
                            <th><span>nickname</span> <code className="om-sa-cloud-col-type">text</code></th>
                            <th><span>email</span> <code className="om-sa-cloud-col-type">text</code></th>
                            <th><span>platform</span> <code className="om-sa-cloud-col-type">text</code></th>
                            <th className="om-sa-cloud-num"><span>best_score</span> <code className="om-sa-cloud-col-type">int4</code></th>
                            <th><span>created_at</span> <code className="om-sa-cloud-col-type">timestamptz</code></th>
                            <th><span>id</span> <code className="om-sa-cloud-col-type">uuid</code></th>
                          </tr>
                        </thead>
                        <tbody>
                          {(filteredTableRows as GameBackendTablesResponse['player_profiles']).slice(0, 50).map(row => (
                            <tr key={row.id}>
                              <td>
                                <div className="om-sa-cloud-player-cell">
                                  <strong>{row.nickname}</strong>
                                  {row.isAnonymous && <span className="om-sa-cloud-badge">{t('Guest')}</span>}
                                </div>
                              </td>
                              <td className={row.email ? '' : 'om-sa-cloud-cell-muted'}>
                                {row.email ?? 'NULL'}
                              </td>
                              <td>
                                <span className="om-sa-cloud-badge">{row.platform}</span>
                              </td>
                              <td className="om-sa-cloud-num"><strong>{row.bestScore}</strong></td>
                              <td className="om-sa-cloud-cell-muted" title={row.createdAt}>{formatShortTime(row.createdAt)}</td>
                              <td><CopyIdButton value={row.id} onCopied={notifyCopied} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}

                    {selectedTable === 'game_saves' && (
                      <table className="om-sa-cloud-table">
                        <thead>
                          <tr>
                            <th><span>player</span> <code className="om-sa-cloud-col-type">uuid</code></th>
                            <th><span>slot</span> <code className="om-sa-cloud-col-type">text</code></th>
                            <th className="om-sa-cloud-num"><span>rev</span> <code className="om-sa-cloud-col-type">int4</code></th>
                            <th className="om-sa-cloud-num"><span>level</span> <code className="om-sa-cloud-col-type">int4</code></th>
                            <th className="om-sa-cloud-num"><span>coins</span> <code className="om-sa-cloud-col-type">int4</code></th>
                            <th><span>payload</span> <code className="om-sa-cloud-col-type">jsonb</code></th>
                            <th><span>updated_at</span> <code className="om-sa-cloud-col-type">timestamptz</code></th>
                          </tr>
                        </thead>
                        <tbody>
                          {(filteredTableRows as GameBackendTablesResponse['game_saves']).slice(0, 50).map(row => {
                            const rowKey = `${row.userId}:${row.slot}`;
                            const owner = playerById.get(row.userId);
                            const expanded = expandedSaveKey === rowKey;
                            const kvPairs = summarizePayloadEntries(row.payload ?? {});
                            return (
                              <>
                                <tr key={rowKey}>
                                  <td>
                                    <div className="om-sa-cloud-player-stack">
                                      <strong>{owner?.nickname ?? t('Unknown player')}</strong>
                                      <CopyIdButton value={row.userId} onCopied={notifyCopied} />
                                    </div>
                                  </td>
                                  <td><span className="om-sa-cloud-badge">{row.slot}</span></td>
                                  <td className="om-sa-cloud-num">v{row.revision}</td>
                                  <td className="om-sa-cloud-num">{row.level}</td>
                                  <td className="om-sa-cloud-num"><strong>{row.coins}</strong></td>
                                  <td>
                                    <div className="om-sa-cloud-payload-cell">
                                      {kvPairs.map(([k, v]) => (
                                        <span key={k} className="om-sa-cloud-kv-chip">
                                          <em>{k}</em>: {v}
                                        </span>
                                      ))}
                                      <Button
                                        variant="plain"
                                        type="button"
                                        className="om-sa-cloud-inline-link"
                                        onClick={() => setExpandedSaveKey(expanded ? null : rowKey)}
                                      >
                                        {t(expanded ? 'Hide' : 'Inspect')}
                                      </Button>
                                    </div>
                                  </td>
                                  <td className="om-sa-cloud-cell-muted" title={row.updatedAt}>{formatShortTime(row.updatedAt)}</td>
                                </tr>
                                {expanded && (
                                  <tr key={`${rowKey}:detail`} className="om-sa-cloud-expand-row">
                                    <td colSpan={7}>
                                      <CodeViewer
                                        content={JSON.stringify(row.payload, null, 2)}
                                        language="json"
                                        compact
                                        maxHeight={200}
                                      />
                                    </td>
                                  </tr>
                                )}
                              </>
                            );
                          })}
                        </tbody>
                      </table>
                    )}

                    {selectedTable === 'leaderboard_scores' && (
                      <table className="om-sa-cloud-table">
                        <thead>
                          <tr>
                            <th className="om-sa-cloud-num"><span>rank</span> <code className="om-sa-cloud-col-type">int</code></th>
                            <th><span>player</span> <code className="om-sa-cloud-col-type">text</code></th>
                            <th className="om-sa-cloud-num"><span>score</span> <code className="om-sa-cloud-col-type">int4</code></th>
                            <th><span>platform</span> <code className="om-sa-cloud-col-type">text</code></th>
                            <th><span>created_at</span> <code className="om-sa-cloud-col-type">timestamptz</code></th>
                            <th><span>user_id</span> <code className="om-sa-cloud-col-type">uuid</code></th>
                          </tr>
                        </thead>
                        <tbody>
                          {(filteredTableRows as GameBackendTablesResponse['leaderboard_scores']).slice(0, 50).map(row => {
                            const owner = playerById.get(row.userId);
                            return (
                              <tr key={row.id}>
                                <td className="om-sa-cloud-num">
                                  <span className="om-sa-cloud-rank" data-top={row.rank <= 3 || undefined}>#{row.rank}</span>
                                </td>
                                <td>
                                  <div className="om-sa-cloud-player-stack">
                                    <strong>{owner?.nickname ?? row.nickname}</strong>
                                    {owner && owner.nickname !== row.nickname && (
                                      <small className="om-sa-cloud-cell-muted">{row.nickname}</small>
                                    )}
                                  </div>
                                </td>
                                <td className="om-sa-cloud-num"><strong>{row.score}</strong></td>
                                <td><span className="om-sa-cloud-badge">{row.platform}</span></td>
                                <td className="om-sa-cloud-cell-muted" title={row.createdAt}>{formatShortTime(row.createdAt)}</td>
                                <td><CopyIdButton value={row.userId} onCopied={notifyCopied} /></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}

                    {selectedTable === 'game_runs' && (
                      <table className="om-sa-cloud-table">
                        <thead>
                          <tr>
                            <th><span>status</span> <code className="om-sa-cloud-col-type">state</code></th>
                            <th><span>player</span> <code className="om-sa-cloud-col-type">uuid</code></th>
                            <th className="om-sa-cloud-num"><span>verified_score</span> <code className="om-sa-cloud-col-type">int4</code></th>
                            <th className="om-sa-cloud-num"><span>duration</span> <code className="om-sa-cloud-col-type">interval</code></th>
                            <th><span>started_at</span> <code className="om-sa-cloud-col-type">timestamptz</code></th>
                            <th><span>run_id</span> <code className="om-sa-cloud-col-type">uuid</code></th>
                          </tr>
                        </thead>
                        <tbody>
                          {(filteredTableRows as GameBackendTablesResponse['game_runs']).slice(0, 50).map(row => {
                            const owner = playerById.get(row.userId);
                            const verified = Boolean(row.consumedAt);
                            return (
                              <tr key={row.id}>
                                <td>
                                  <span className="om-sa-cloud-badge" data-tone={verified ? 'ok' : 'neutral'}>
                                    {verified ? t('Verified') : t('In Progress')}
                                  </span>
                                </td>
                                <td>
                                  <div className="om-sa-cloud-player-stack">
                                    <strong>{owner?.nickname ?? t('Unknown player')}</strong>
                                    <CopyIdButton value={row.userId} onCopied={notifyCopied} />
                                  </div>
                                </td>
                                <td className="om-sa-cloud-num">
                                  <strong>{row.verifiedScore ?? '—'}</strong>
                                </td>
                                <td className="om-sa-cloud-num om-sa-cloud-cell-muted">
                                  {formatRunDuration(row.startedAt, row.consumedAt)}
                                </td>
                                <td className="om-sa-cloud-cell-muted" title={row.startedAt}>{formatShortTime(row.startedAt)}</td>
                                <td><CopyIdButton value={row.id} onCopied={notifyCopied} /></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                ) : (
                  <p className="om-muted om-sa-cloud-empty">
                    {activeRawRows.length === 0 ? t('No records in this table yet.') : t('No matching records')}
                  </p>
                )
              )}

              {dbSubView === 'schema' && (
                <div className="om-sa-cloud-schema-body">
                  <div className="om-sa-cloud-rls-banner">
                    <RemixIcon name="shield-check-line" size={14} />
                    <div>
                      <strong>{t('Row-Level Security Policy')}</strong>
                      <p>{t(activeSchema.rlsPolicy)}</p>
                    </div>
                  </div>
                  <div className="om-sa-cloud-table-wrap">
                    <table className="om-sa-cloud-table">
                      <thead>
                        <tr>
                          <th>{t('Column')}</th>
                          <th>{t('Type')}</th>
                          <th>{t('Constraints')}</th>
                          <th>{t('Purpose')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeSchema.columns.map(col => (
                          <tr key={col.name}>
                            <td><code className="om-sa-cloud-mono-name">{col.name}</code></td>
                            <td><code className="om-sa-cloud-col-type">{col.sqlType}</code></td>
                            <td className="om-sa-cloud-cell-muted">{col.constraint}</td>
                            <td>{t(col.purpose)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {tables?.migrationSql && (
                    <CodeViewer
                      content={tables.migrationSql}
                      language="sql"
                      compact
                      maxHeight={280}
                    />
                  )}
                </div>
              )}

              {dbSubView === 'json' && (
                <div className="om-sa-cloud-json-wrap">
                  <CodeViewer
                    content={JSON.stringify(filteredTableRows.slice(0, 30), null, 2)}
                    language="json"
                    compact
                    maxHeight={340}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'functions' && (
          <div className="om-sa-cloud-section">
            <div className="om-sa-cloud-card">
              <div className="om-sa-cloud-card-head om-sa-cloud-card-head-wrap">
                <div className="om-sa-cloud-card-title">
                  <strong>{t('Server Functions')}</strong>
                </div>
                <div className="om-sa-cloud-inline-field">
                  <label className="om-muted" htmlFor={`om-cloud-score-${gameId}`}>{t('Test score')}</label>
                  <input
                    id={`om-cloud-score-${gameId}`}
                    type="number"
                    className="om-field om-sa-cloud-num-input"
                    value={testScoreDraft}
                    onChange={e => setTestScoreDraft(e.target.value)}
                  />
                </div>
              </div>
              <div className="om-sa-cloud-flat-list">
                {SERVER_FUNCTIONS.map(fn => (
                  <div key={fn.slug} className="om-sa-cloud-flat-row">
                    <div className="om-sa-cloud-row-copy">
                      <div className="om-sa-cloud-fn-title">
                        <strong>{t(fn.title)}</strong>
                        <code className="om-sa-cloud-col-type">{fn.slug}</code>
                        <span className="om-sa-cloud-badge" data-tone={fn.verifyJwt ? 'ok' : 'neutral'}>
                          {fn.verifyJwt ? t('JWT Required') : t('Public')}
                        </span>
                      </div>
                      <small>{t(fn.description)}</small>
                    </div>
                    <div className="om-sa-cloud-fn-actions">
                      {onOpenCodeFile && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-sa-cloud-btn"
                          onClick={() => onOpenCodeFile(`supabase/functions/${fn.slug}/index.ts`)}
                        >
                          <RemixIcon name="code-s-slash-line" size={13} />
                          <span>{t('Code')}</span>
                        </Button>
                      )}
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-cloud-btn om-sa-cloud-btn-primary"
                        disabled={invokingSlug === fn.slug}
                        onClick={() => void handleTestInvoke(fn.slug)}
                      >
                        <RemixIcon name="play-circle-line" size={14} />
                        <span>{invokingSlug === fn.slug ? t('Running…') : t('Test Invoke')}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              {invokeResult && (
                <div className="om-sa-cloud-invoke-out">
                  <div className="om-sa-cloud-card-head">
                    <div className="om-sa-cloud-card-title">
                      <code className="om-sa-cloud-mono-name">{invokeResult.slug}</code>
                      <span className="om-sa-cloud-badge" data-tone={invokeResult.ok ? 'ok' : 'fail'}>
                        HTTP {invokeResult.status}
                      </span>
                      <span className="om-muted">{invokeResult.durationMs} ms</span>
                    </div>
                    <IconButton
                      variant="ghost"
                      className="motion-icon-button"
                      aria-label={t('Copy')}
                      onClick={() => void handleCopyText(JSON.stringify(invokeResult.result, null, 2))}
                      icon={<RemixIcon name="file-copy-line" size={14} />}
                    />
                  </div>
                  <CodeViewer
                    content={JSON.stringify(invokeResult.result, null, 2)}
                    language="json"
                    compact
                    maxHeight={240}
                  />
                </div>
              )}
            </div>

            <div className="om-sa-cloud-card">
              <div className="om-sa-cloud-card-head">
                <strong>{t('Anti-Cheat Thresholds')}</strong>
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-cloud-btn"
                  disabled={busy}
                  onClick={() => void handleSaveAntiCheat()}
                >
                  {t('Save rules')}
                </Button>
              </div>
              <div className="om-sa-cloud-form-grid">
                <label className="om-sa-cloud-field">
                  <span>{t('Min duration (ms)')}</span>
                  <input
                    type="number"
                    className="om-field"
                    value={minDurationDraft}
                    onChange={e => setMinDurationDraft(e.target.value)}
                  />
                  <small>{t('Rejects runs shorter than this threshold')}</small>
                </label>
                <label className="om-sa-cloud-field">
                  <span>{t('Max score / sec')}</span>
                  <input
                    type="number"
                    className="om-field"
                    value={maxRateDraft}
                    onChange={e => setMaxRateDraft(e.target.value)}
                  />
                  <small>{t('Maximum plausible points per second')}</small>
                </label>
                <label className="om-sa-cloud-field">
                  <span>{t('Max score')}</span>
                  <input
                    type="number"
                    className="om-field"
                    value={maxScoreDraft}
                    onChange={e => setMaxScoreDraft(e.target.value)}
                  />
                  <small>{t('Hard score cap per single run')}</small>
                </label>
              </div>
            </div>
          </div>
        )}

        {tab === 'connection' && (
          <div className="om-sa-cloud-section">
            <div className="om-sa-cloud-card">
              <div className="om-sa-cloud-card-head">
                <strong>{t('Backend Provider')}</strong>
              </div>
              <div className="om-sa-cloud-form-stack">
                <Select
                  label={t('Provider')}
                  value={providerDraft}
                  options={[
                    { value: 'local', label: t('Local Cloud (Zero Config)') },
                    { value: 'supabase', label: t('Supabase (BYOK)') },
                  ]}
                  onCommit={val => setProviderDraft(val as GameBackendProvider)}
                />

                <div className="om-sa-cloud-provider-cards" role="radiogroup" aria-label={t('Backend Provider')}>
                  <Button
                    variant="plain"
                    type="button"
                    role="radio"
                    aria-checked={providerDraft === 'local'}
                    data-active={providerDraft === 'local' || undefined}
                    className="om-sa-cloud-provider-card"
                    onClick={() => setProviderDraft('local')}
                  >
                    <strong>{t('Local Cloud (Zero Config)')}</strong>
                    <small>{t('Stored in per-game .backend/store.json with instant restart')}</small>
                  </Button>
                  <Button
                    variant="plain"
                    type="button"
                    role="radio"
                    aria-checked={providerDraft === 'supabase'}
                    data-active={providerDraft === 'supabase' || undefined}
                    className="om-sa-cloud-provider-card"
                    onClick={() => setProviderDraft('supabase')}
                  >
                    <strong>{t('Supabase (BYOK)')}</strong>
                    <small>{t('Managed Postgres, Auth & Edge Functions in your Supabase project')}</small>
                  </Button>
                </div>

                {providerDraft === 'supabase' && (
                  <div className="om-sa-cloud-byok-box">
                    <label className="om-sa-cloud-field">
                      <span>1. {t('Supabase Project URL')}</span>
                      <input
                        type="url"
                        className="om-field"
                        placeholder="https://xxxx.supabase.co"
                        value={projectUrlDraft}
                        onChange={e => setProjectUrlDraft(e.target.value)}
                      />
                    </label>
                    <label className="om-sa-cloud-field">
                      <span>2. {t('Anon Public Key')}</span>
                      <input
                        type="password"
                        className="om-field"
                        placeholder={status?.anonKeyConfigured ? t('Configured (leave blank to keep)') : 'eyJ...'}
                        value={anonKeyDraft}
                        onChange={e => setAnonKeyDraft(e.target.value)}
                      />
                    </label>
                    <label className="om-sa-cloud-field">
                      <span>3. {t('Management PAT (stored locally outside project)')}</span>
                      <input
                        type="password"
                        className="om-field"
                        placeholder={status?.hasManagementToken ? t('Saved in account credentials') : 'sbp_...'}
                        value={patDraft}
                        onChange={e => setPatDraft(e.target.value)}
                      />
                    </label>
                  </div>
                )}

                <div className="om-sa-cloud-actions-row">
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-cloud-btn om-sa-cloud-btn-primary"
                    disabled={busy}
                    onClick={() => void handleSaveConnection()}
                  >
                    {t('Save config')}
                  </Button>
                  {providerDraft === 'supabase' && status?.provider === 'supabase' && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-cloud-btn"
                      disabled={busy}
                      onClick={() => void handlePushSupabase()}
                    >
                      <RemixIcon name="upload-line" size={14} />
                      <span>{t('Push Schema & Functions')}</span>
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {checkReport && (
              <div className="om-sa-cloud-card">
                <div className="om-sa-cloud-card-head">
                  <strong>{t('Compliance & Security Checks')}</strong>
                </div>
                <div className="om-sa-cloud-flat-list">
                  {checkReport.checks.map(item => (
                    <div key={item.id} className="om-sa-cloud-flat-row">
                      <div className="om-sa-cloud-row-copy">
                        <span className="om-sa-cloud-check-title">
                          <RemixIcon
                            name={item.status === 'pass' ? 'check-line' : item.status === 'warn' ? 'alert-line' : 'error-warning-line'}
                            size={14}
                          />
                          <strong>{t(item.label)}</strong>
                          <span
                            className="om-sa-cloud-badge"
                            data-tone={item.status === 'pass' ? 'ok' : item.status === 'warn' ? 'warn' : 'fail'}
                          >
                            {item.status === 'pass' ? t('Pass') : item.status === 'warn' ? t('Warn') : t('Fail')}
                          </span>
                        </span>
                        <small>{item.detail}</small>
                      </div>
                      {item.fixPrompt && onSendAgentPrompt && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-sa-cloud-btn"
                          onClick={() => onSendAgentPrompt(item.fixPrompt!)}
                        >
                          <RemixIcon name="sparkling-line" size={13} />
                          <span>{t('Fix with Agent')}</span>
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
