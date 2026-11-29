import type {
  GameAiProvider,
  GameAuthProvider,
  GameBackendProvider,
} from '../../../../shared/game-contract';

export type TableName = 'player_profiles' | 'game_saves' | 'leaderboard_scores' | 'game_runs' | 'game_rooms';
export type DatabaseSubView = 'table' | 'schema' | 'json';
export type AuthPlayerFilter = 'all' | 'registered' | 'guest';

export const AUTH_PROVIDER_ITEMS: ReadonlyArray<{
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

export const SERVER_FUNCTIONS: ReadonlyArray<{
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

export const TABLE_METADATA: Record<TableName, {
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
  game_rooms: {
    label: 'Rooms',
    rlsPolicy: 'Authenticated read access; host-only room mutation and Supabase Realtime broadcast publication.',
    columns: [
      { name: 'id', sqlType: 'uuid', constraint: 'PRIMARY KEY · DEFAULT gen_random_uuid()', purpose: 'Multiplayer room instance ID' },
      { name: 'code', sqlType: 'text', constraint: 'NOT NULL · UNIQUE', purpose: 'Short shareable lobby join code' },
      { name: 'host_user_id', sqlType: 'uuid', constraint: 'NOT NULL · FK auth.users', purpose: 'Room host player UUID' },
      { name: 'status', sqlType: 'text', constraint: 'NOT NULL · lobby|playing|finished', purpose: 'Current match lifecycle state' },
      { name: 'max_players', sqlType: 'int4', constraint: 'NOT NULL · DEFAULT 4', purpose: 'Room seat capacity' },
      { name: 'updated_at', sqlType: 'timestamptz', constraint: 'NOT NULL · DEFAULT now()', purpose: 'Last room state sync timestamp' },
    ],
  },
};

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatRunDuration(startedAt: string, consumedAt: string | null): string {
  if (!consumedAt) return '—';
  const diff = new Date(consumedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(diff) || diff < 0) return '—';
  return diff >= 1000 ? `${(diff / 1000).toFixed(1)}s` : `${Math.round(diff)}ms`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function summarizePayloadEntries(payload: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(payload).slice(0, 4).map(([k, v]) => {
    if (Array.isArray(v)) return [k, `[${v.length}]`];
    if (v && typeof v === 'object') return [k, `{${Object.keys(v).length}}`];
    if (typeof v === 'boolean') return [k, v ? 'true' : 'false'];
    return [k, String(v)];
  });
}

export function providerDisplayLabel(provider?: GameBackendProvider): string {
  if (provider === 'supabase-local') return 'Local Cloud';
  if (provider === 'supabase') return 'Supabase';
  if (provider === 'custom') return 'Custom Cloud';
  return 'Disabled';
}

export function aiProviderLabel(provider?: GameAiProvider): string {
  if (provider === 'openmotion-managed') return 'OpenMotion Managed';
  if (provider === 'edge-proxy') return 'Edge Function Proxy (BYOK)';
  if (provider === 'custom') return 'Custom AI Gateway';
  return 'Disabled';
}
