/**
 * Pluggable backend provider abstraction and canonical SQL/Edge-Function scaffolds
 * for full-stack OpenGame projects.
 *
 * Supported providers:
 * - `none`: client-only or Playable Ad (no backend origins allowed)
 * - `local`: zero-config per-game local backend (`/api/games/:id/backend/*`)
 * - `supabase`: remote Supabase project (BYOK URL + anonKey + optional Management PAT push)
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  gameAuthProviders,
  gameBackendProviders,
  type GameAuthProvider,
  type GameBackendAntiCheatConfig,
  type GameBackendCapabilities,
  type GameBackendProvider,
  type GameBackendProviderMeta,
  type GameTargetPlatform,
} from '../shared/game-contract.ts';

export class GameBackendProviderError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'BACKEND_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type StoredBackendConfig = {
  provider: GameBackendProvider;
  projectUrl?: string;
  projectRef?: string;
  anonKey?: string;
  authProviders: GameAuthProvider[];
  capabilities: GameBackendCapabilities;
  antiCheat: GameBackendAntiCheatConfig;
  rlsEnabled: boolean;
  updatedAt: string;
};

export const CORE_TABLES = [
  'player_profiles',
  'game_saves',
  'game_runs',
  'leaderboard_scores',
] as const;

export const CORE_FUNCTIONS = [
  'start-game-run',
  'submit-score-verify',
  'auth-platform-exchange',
] as const;

export const DEFAULT_BACKEND_CAPABILITIES: GameBackendCapabilities = {
  auth: true,
  database: true,
  functions: true,
  leaderboard: true,
};

export const DEFAULT_ANTI_CHEAT_CONFIG: GameBackendAntiCheatConfig = {
  minRunDurationMs: 500,
  maxScorePerSecond: 250,
  maxScore: 100_000,
};

const SUPABASE_HOST_RE = /^https:\/\/([a-z0-9-]+)\.supabase\.co\/?$/i;

export function normalizeAuthProviders(input?: unknown): GameAuthProvider[] {
  if (!Array.isArray(input) || !input.length) {
    return ['anonymous', 'email_password'];
  }
  const set = new Set<GameAuthProvider>();
  for (const item of input) {
    if (typeof item === 'string' && (gameAuthProviders as readonly string[]).includes(item)) {
      set.add(item as GameAuthProvider);
    }
  }
  return set.size ? [...set] : ['anonymous', 'email_password'];
}

export function normalizeBackendCapabilities(
  input?: Partial<GameBackendCapabilities> | null,
  fallback: GameBackendCapabilities = DEFAULT_BACKEND_CAPABILITIES,
): GameBackendCapabilities {
  if (!input || typeof input !== 'object') return { ...fallback };
  return {
    auth: typeof input.auth === 'boolean' ? input.auth : fallback.auth,
    database: typeof input.database === 'boolean' ? input.database : fallback.database,
    functions: typeof input.functions === 'boolean' ? input.functions : fallback.functions,
    leaderboard: typeof input.leaderboard === 'boolean' ? input.leaderboard : fallback.leaderboard,
  };
}

export function normalizeAntiCheatConfig(
  input?: Partial<GameBackendAntiCheatConfig> | null,
  fallback: GameBackendAntiCheatConfig = DEFAULT_ANTI_CHEAT_CONFIG,
): GameBackendAntiCheatConfig {
  if (!input || typeof input !== 'object') return { ...fallback };
  const minRunDurationMs =
    typeof input.minRunDurationMs === 'number' && Number.isFinite(input.minRunDurationMs)
      ? Math.max(0, Math.min(60_000, Math.floor(input.minRunDurationMs)))
      : fallback.minRunDurationMs;
  const maxScorePerSecond =
    typeof input.maxScorePerSecond === 'number' && Number.isFinite(input.maxScorePerSecond)
      ? Math.max(1, Math.min(100_000, Number(input.maxScorePerSecond)))
      : fallback.maxScorePerSecond;
  const maxScore =
    typeof input.maxScore === 'number' && Number.isFinite(input.maxScore)
      ? Math.max(1, Math.min(10_000_000, Math.floor(input.maxScore)))
      : fallback.maxScore;
  return { minRunDurationMs, maxScorePerSecond, maxScore };
}

export function parseSupabaseProjectRef(rawUrl?: string): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  const match = SUPABASE_HOST_RE.exec(trimmed);
  if (match) return match[1];
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && parsed.hostname) {
      return parsed.hostname.split('.')[0];
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function validateSupabaseUrl(raw: unknown): { projectUrl: string; projectRef?: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new GameBackendProviderError('Supabase projectUrl is required', 400, 'INVALID_SUPABASE_URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new GameBackendProviderError('Supabase projectUrl must be a valid https:// URL', 400, 'INVALID_SUPABASE_URL');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new GameBackendProviderError('Supabase projectUrl must be a clean https:// origin', 400, 'INVALID_SUPABASE_URL');
  }
  const projectUrl = parsed.origin;
  return { projectUrl, projectRef: parseSupabaseProjectRef(projectUrl) };
}

export type GameBackendProviderAdapter = {
  meta: GameBackendProviderMeta;
  validateConfig(config: Partial<StoredBackendConfig>): void;
  cspOrigins(config: StoredBackendConfig, localOrigin: URL, encodedGameId: string): string[];
  buildClientConfig(
    gameId: string,
    config: StoredBackendConfig,
    targetPlatform?: GameTargetPlatform,
  ): Record<string, unknown>;
  pushRemote?: (ctx: {
    gameDir: string;
    workspace: string;
    config: StoredBackendConfig;
    readPat: (workspace: string) => Promise<string | null>;
  }) => Promise<{
    ok: boolean;
    projectRef: string;
    migrationApplied: boolean;
    deployedFunctions: string[];
  }>;
};

export const DEFAULT_MIGRATION_SQL = `-- OpenMotion Full-Stack Game Core Schema (Idempotent + RLS)
create table if not exists public.player_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default 'Player',
  platform text not null default 'web',
  platform_uid text,
  best_score integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.game_saves (
  user_id uuid not null references auth.users(id) on delete cascade,
  slot text not null default 'default',
  revision integer not null default 1,
  level integer not null default 1,
  coins integer not null default 0 check (coins >= 0),
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, slot)
);

create table if not exists public.game_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  seed text not null,
  started_at timestamptz not null default now(),
  consumed_at timestamptz,
  verified_score integer
);

create table if not exists public.leaderboard_scores (
  id bigint generated always as identity primary key,
  board_id text not null default 'main',
  user_id uuid not null references auth.users(id) on delete cascade,
  nickname text not null,
  score integer not null check (score >= 0 and score <= 100000),
  platform text not null default 'web',
  created_at timestamptz not null default now()
);

alter table public.player_profiles enable row level security;
alter table public.game_saves enable row level security;
alter table public.game_runs enable row level security;
alter table public.leaderboard_scores enable row level security;

drop policy if exists "profiles_read_public" on public.player_profiles;
create policy "profiles_read_public" on public.player_profiles for select using (true);
drop policy if exists "profiles_write_self" on public.player_profiles;
create policy "profiles_write_self" on public.player_profiles for all using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists "saves_self_only" on public.game_saves;
create policy "saves_self_only" on public.game_saves for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "lb_read_public" on public.leaderboard_scores;
create policy "lb_read_public" on public.leaderboard_scores for select using (true);
`;

export const DEFAULT_START_RUN_FUNCTION_TS = `import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const authHeader = req.headers.get('Authorization') ?? '';
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );
  const { data: { user } } = await supabase.auth.getUser(authHeader.replace(/^Bearer\\s+/i, ''));
  if (!user) return new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), { status: 401, headers: corsHeaders });

  const seed = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const { data: run, error } = await supabase
    .from('game_runs')
    .insert({ user_id: user.id, seed })
    .select('id,seed,started_at')
    .single();
  if (error || !run) {
    return new Response(JSON.stringify({ error: error?.message ?? 'RUN_INSERT_FAILED' }), { status: 500, headers: corsHeaders });
  }
  return new Response(
    JSON.stringify({ runId: run.id, seed: run.seed, startedAt: run.started_at }),
    { status: 201, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  );
});
`;

export const DEFAULT_VERIFY_FUNCTION_TS = `import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const authHeader = req.headers.get('Authorization') ?? '';
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );
  const { data: { user } } = await supabase.auth.getUser(authHeader.replace(/^Bearer\\s+/i, ''));
  if (!user) return new Response(JSON.stringify({ accepted: false, reason: 'UNAUTHORIZED' }), { status: 401, headers: corsHeaders });

  const { runId, score, durationMs = 0, board = 'main', platform = 'web' } = await req.json();
  if (!Number.isFinite(score) || score < 0 || score > 100000) {
    return new Response(JSON.stringify({ accepted: false, reason: 'SCORE_OUT_OF_RANGE' }), { status: 400, headers: corsHeaders });
  }
  const { data: run } = await supabase.from('game_runs').select('*').eq('id', runId).eq('user_id', user.id).single();
  if (!run || run.consumed_at) {
    return new Response(JSON.stringify({ accepted: false, reason: 'INVALID_OR_CONSUMED_RUN' }), { status: 400, headers: corsHeaders });
  }
  const elapsedMs = Math.max(durationMs, Date.now() - new Date(run.started_at).getTime());
  if (score > 0 && elapsedMs < 500) {
    return new Response(JSON.stringify({ accepted: false, reason: 'RUN_TOO_SHORT' }), { status: 400, headers: corsHeaders });
  }
  const maxAllowed = Math.max(50, Math.ceil((elapsedMs / 1000) * 250));
  if (score > maxAllowed) {
    return new Response(JSON.stringify({ accepted: false, reason: 'SCORE_RATE_EXCEEDED' }), { status: 400, headers: corsHeaders });
  }
  await supabase.from('game_runs').update({ consumed_at: new Date().toISOString(), verified_score: score }).eq('id', run.id);
  const { data: profile } = await supabase.from('player_profiles').select('nickname,best_score').eq('id', user.id).maybeSingle();
  const nickname = profile?.nickname ?? 'Player';
  await supabase.from('leaderboard_scores').insert({ board_id: board, user_id: user.id, nickname, score, platform });
  if (!profile || score > profile.best_score) {
    await supabase.from('player_profiles').upsert({ id: user.id, nickname, best_score: score, platform });
  }
  return new Response(JSON.stringify({ accepted: true, score, board }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
});
`;

export const DEFAULT_PLATFORM_EXCHANGE_FUNCTION_TS = `const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const body = await req.json().catch(() => ({}));
  const platform = typeof body?.platform === 'string' ? body.platform : 'wechat';
  const code = typeof body?.code === 'string' ? body.code : '';
  if (!code) {
    return new Response(JSON.stringify({ error: 'MISSING_PLATFORM_CODE' }), { status: 400, headers: corsHeaders });
  }
  // Configure WX_APP_SECRET / TT_CLIENT_SECRET / FB_APP_SECRET in Supabase Function Secrets for production exchange.
  return new Response(
    JSON.stringify({
      ok: true,
      platform,
      notice: 'Configure platform app secrets in Edge Function environment before production deployment.',
    }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  );
});
`;

const localAdapter: GameBackendProviderAdapter = {
  meta: {
    id: 'local',
    label: 'Local Cloud (Zero Config)',
    description: 'Built-in per-game Auth, RLS-isolated Cloud Saves, and Anti-Cheat Leaderboard stored locally.',
    supportsRemotePush: false,
  },
  validateConfig() {
    // Zero-config local runtime needs no remote credentials.
  },
  cspOrigins(_config, localOrigin, encodedGameId) {
    return [
      `${localOrigin.origin}/api/games/${encodedGameId}/backend/`,
      `${localOrigin.origin}/motion-api/games/${encodedGameId}/backend/`,
    ];
  },
  buildClientConfig(gameId, config, targetPlatform) {
    return {
      gameId,
      provider: 'local',
      projectUrl: '',
      anonKey: '',
      authProviders: config.authProviders,
      capabilities: config.capabilities,
      targetPlatform: targetPlatform ?? 'web',
    };
  },
};

const noneAdapter: GameBackendProviderAdapter = {
  meta: {
    id: 'none',
    label: 'Offline / Disabled',
    description: 'No remote or local backend endpoints; purely client-side state.',
    supportsRemotePush: false,
  },
  validateConfig() {},
  cspOrigins() {
    return [];
  },
  buildClientConfig(gameId, config, targetPlatform) {
    return {
      gameId,
      provider: 'none',
      projectUrl: '',
      anonKey: '',
      authProviders: config.authProviders,
      capabilities: config.capabilities,
      targetPlatform: targetPlatform ?? 'web',
    };
  },
};

const supabaseAdapter: GameBackendProviderAdapter = {
  meta: {
    id: 'supabase',
    label: 'Supabase (BYOK)',
    description: 'Connect your own Supabase project URL, anon key, and optional Management PAT to push SQL & Edge Functions.',
    supportsRemotePush: true,
  },
  validateConfig(config) {
    if (config.projectUrl) {
      validateSupabaseUrl(config.projectUrl);
    }
  },
  cspOrigins(config, localOrigin, encodedGameId) {
    const origins = [
      `${localOrigin.origin}/api/games/${encodedGameId}/backend/`,
      `${localOrigin.origin}/motion-api/games/${encodedGameId}/backend/`,
    ];
    if (config.projectUrl) {
      try {
        const parsed = new URL(config.projectUrl);
        if (parsed.protocol === 'https:') {
          origins.push(parsed.origin, `wss://${parsed.host}`);
        }
      } catch {
        // Ignore invalid stored URL; validation flags it.
      }
    }
    return origins;
  },
  buildClientConfig(gameId, config, targetPlatform) {
    return {
      gameId,
      provider: 'supabase',
      projectUrl: config.projectUrl ?? '',
      anonKey: config.anonKey ?? '',
      authProviders: config.authProviders,
      capabilities: config.capabilities,
      targetPlatform: targetPlatform ?? 'web',
    };
  },
  async pushRemote({ gameDir, workspace, config, readPat }) {
    const pat = await readPat(workspace);
    if (!pat) {
      throw new GameBackendProviderError(
        'Supabase Management Token (PAT) is not configured in local account credentials.',
        400,
        'MISSING_PAT',
      );
    }
    const ref = config.projectRef;
    if (!ref || config.provider !== 'supabase') {
      throw new GameBackendProviderError(
        'Configure Supabase Project URL and switch provider to supabase first.',
        400,
        'SUPABASE_NOT_CONFIGURED',
      );
    }

    const sql = await readFile(path.join(gameDir, 'supabase', 'migrations', '001_om_game_core.sql'), 'utf8')
      .catch(() => DEFAULT_MIGRATION_SQL);
    const sqlRes = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sql }),
    });
    if (!sqlRes.ok) {
      const errText = await sqlRes.text().catch(() => '');
      throw new GameBackendProviderError(
        `Supabase SQL push failed (${sqlRes.status}): ${errText.slice(0, 240)}`,
        502,
        'SUPABASE_SQL_FAILED',
      );
    }

    const functionSpecs: Array<{ slug: string; verifyJwt: boolean; fallback: string }> = [
      { slug: 'start-game-run', verifyJwt: true, fallback: DEFAULT_START_RUN_FUNCTION_TS },
      { slug: 'submit-score-verify', verifyJwt: true, fallback: DEFAULT_VERIFY_FUNCTION_TS },
      { slug: 'auth-platform-exchange', verifyJwt: false, fallback: DEFAULT_PLATFORM_EXCHANGE_FUNCTION_TS },
    ];
    const deployedFunctions: string[] = [];

    for (const spec of functionSpecs) {
      const fnCode = await readFile(path.join(gameDir, 'supabase', 'functions', spec.slug, 'index.ts'), 'utf8')
        .catch(() => spec.fallback);
      const form = new FormData();
      form.append('metadata', JSON.stringify({ entrypoint_path: 'index.ts', name: spec.slug, verify_jwt: spec.verifyJwt }));
      form.append('file', new Blob([fnCode], { type: 'application/typescript' }), 'index.ts');
      const fnRes = await fetch(
        `https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}/functions/deploy?slug=${encodeURIComponent(spec.slug)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${pat}` },
          body: form,
        },
      );
      if (!fnRes.ok) {
        const errText = await fnRes.text().catch(() => '');
        throw new GameBackendProviderError(
          `Supabase Edge Function "${spec.slug}" deploy failed (${fnRes.status}): ${errText.slice(0, 240)}`,
          502,
          'SUPABASE_FN_FAILED',
        );
      }
      deployedFunctions.push(spec.slug);
    }

    return { ok: true, projectRef: ref, migrationApplied: true, deployedFunctions };
  },
};

const adapters: Record<GameBackendProvider, GameBackendProviderAdapter> = {
  none: noneAdapter,
  local: localAdapter,
  supabase: supabaseAdapter,
};

export function getGameBackendProvider(id?: GameBackendProvider | string | null): GameBackendProviderAdapter {
  if (id && (gameBackendProviders as readonly string[]).includes(id)) {
    return adapters[id as GameBackendProvider];
  }
  return adapters.none;
}

export function listGameBackendProviders(): GameBackendProviderMeta[] {
  return gameBackendProviders.map(id => adapters[id].meta);
}

export function buildGameConfigJs(
  gameId: string,
  config: StoredBackendConfig,
  targetPlatform?: GameTargetPlatform,
): string {
  const safe = getGameBackendProvider(config.provider).buildClientConfig(gameId, config, targetPlatform);
  return `// Public client backend configuration generated by OpenMotion (never place secret keys here).\nexport const gameBackendConfig = ${JSON.stringify(safe, null, 2)};\n`;
}
