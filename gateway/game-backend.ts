/**
 * Per-game full-stack backend runtime (Auth + Cloud Save Database + Server Functions)
 * and pluggable provider bridge (Local zero-config store + Supabase BYOK push).
 *
 * Local mode stores isolated state under `<gameDir>/.backend/store.json` (never exposed
 * via `/play/` static routes or web-publish bundles). Remote Supabase Management PATs
 * are stored outside the workspace via `accountDirectory()`.
 */
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { accountDirectory } from './account-directory.ts';
import {
  buildGameConfigJs,
  CORE_FUNCTIONS,
  CORE_TABLES,
  DEFAULT_ANTI_CHEAT_CONFIG,
  DEFAULT_BACKEND_CAPABILITIES,
  DEFAULT_MIGRATION_SQL,
  DEFAULT_PLATFORM_EXCHANGE_FUNCTION_TS,
  DEFAULT_START_RUN_FUNCTION_TS,
  DEFAULT_VERIFY_FUNCTION_TS,
  GameBackendProviderError,
  getGameBackendProvider,
  listGameBackendProviders,
  normalizeAntiCheatConfig,
  normalizeAuthProviders,
  normalizeBackendCapabilities,
  validateSupabaseUrl,
  type StoredBackendConfig,
} from './game-backend-providers.ts';
import { readSettings, writeSettings } from './settings-storage.ts';
import {
  gameBackendProviders,
  type GameAuthProvider,
  type GameBackendAntiCheatConfig,
  type GameBackendCapabilities,
  type GameBackendCheckItem,
  type GameBackendCheckReport,
  type GameBackendConfigPatch,
  type GameBackendProvider,
  type GameBackendSummary,
  type GameTargetPlatform,
} from '../shared/game-contract.ts';

export class GameBackendError extends GameBackendProviderError {}

export type BackendUserRecord = {
  id: string;
  email: string | null;
  nickname: string;
  isAnonymous: boolean;
  platform: GameTargetPlatform | string;
  platformUid?: string;
  passwordSalt?: string;
  passwordHash?: string;
  bestScore: number;
  createdAt: string;
  updatedAt: string;
};

export type BackendSaveRecord = {
  userId: string;
  slot: string;
  revision: number;
  level: number;
  coins: number;
  payload: Record<string, unknown>;
  updatedAt: string;
};

export type BackendRunRecord = {
  id: string;
  userId: string;
  seed: string;
  startedAt: string;
  startedAtMs: number;
  consumedAt?: string;
  verifiedScore?: number;
};

export type BackendLeaderboardRecord = {
  id: number;
  boardId: string;
  userId: string;
  nickname: string;
  score: number;
  platform: string;
  runId: string;
  createdAt: string;
};

type BackendStore = {
  version: 1;
  jwtSecret: string;
  config: StoredBackendConfig;
  nextLeaderboardId: number;
  users: BackendUserRecord[];
  saves: BackendSaveRecord[];
  runs: BackendRunRecord[];
  leaderboard: BackendLeaderboardRecord[];
};

type SupabaseCredentialsFile = {
  managementToken?: string;
  updatedAt?: string;
};

const starterBridgeSourcePath = fileURLToPath(
  new URL('../templates/game-kits/fullstack-arcade/sdk/game-bridge.js', import.meta.url),
);

const gameLocks = new Map<string, Promise<unknown>>();
function serializeGameOp<T>(gameDir: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(gameDir);
  const prev = gameLocks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  gameLocks.set(key, next.catch(() => undefined));
  return next;
}

function storePath(gameDir: string) {
  return path.join(gameDir, '.backend', 'store.json');
}

async function readStore(gameDir: string): Promise<BackendStore | null> {
  try {
    const raw = JSON.parse(await readFile(storePath(gameDir), 'utf8')) as Partial<BackendStore>;
    if (!raw || typeof raw !== 'object' || !raw.config) return null;
    const defaults = defaultStore();
    return {
      ...defaults,
      ...raw,
      config: {
        ...defaults.config,
        ...raw.config,
        authProviders: normalizeAuthProviders(raw.config.authProviders),
        capabilities: normalizeBackendCapabilities(raw.config.capabilities, defaults.config.capabilities),
        antiCheat: normalizeAntiCheatConfig(raw.config.antiCheat, defaults.config.antiCheat),
      },
      users: Array.isArray(raw.users) ? raw.users : [],
      saves: Array.isArray(raw.saves) ? raw.saves : [],
      runs: Array.isArray(raw.runs) ? raw.runs : [],
      leaderboard: Array.isArray(raw.leaderboard) ? raw.leaderboard : [],
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writeStore(gameDir: string, store: BackendStore) {
  const target = storePath(gameDir);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(store, null, 2), { mode: 0o600 });
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

function defaultStore(config?: Partial<StoredBackendConfig>): BackendStore {
  return {
    version: 1,
    jwtSecret: randomBytes(32).toString('hex'),
    config: {
      provider: config?.provider ?? 'local',
      ...(config?.projectUrl ? { projectUrl: config.projectUrl } : {}),
      ...(config?.projectRef ? { projectRef: config.projectRef } : {}),
      ...(config?.anonKey ? { anonKey: config.anonKey } : {}),
      authProviders: normalizeAuthProviders(config?.authProviders),
      capabilities: normalizeBackendCapabilities(config?.capabilities, DEFAULT_BACKEND_CAPABILITIES),
      antiCheat: normalizeAntiCheatConfig(config?.antiCheat, DEFAULT_ANTI_CHEAT_CONFIG),
      rlsEnabled: config?.provider !== 'none',
      updatedAt: new Date().toISOString(),
    },
    nextLeaderboardId: 1,
    users: [],
    saves: [],
    runs: [],
    leaderboard: [],
  };
}

function hashPassword(password: string): { salt: string; hash: string } {
  if (typeof password !== 'string' || password.length < 6 || password.length > 200) {
    throw new GameBackendError('Password must be 6–200 characters', 400, 'WEAK_PASSWORD');
  }
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, salt?: string, expectedHash?: string): boolean {
  if (!salt || !expectedHash || typeof password !== 'string') return false;
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function signJwt(secret: string, payload: Record<string, unknown>, ttlSeconds = 7 * 24 * 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + ttlSeconds };
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify(body));
  const sig = createHmac('sha256', secret).update(`${head}.${claims}`).digest('base64url');
  return `${head}.${claims}.${sig}`;
}

function verifyJwt(secret: string, token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [head, claims, sig] = parts;
  const expected = createHmac('sha256', secret).update(`${head}.${claims}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof parsed.exp === 'number' && parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function bearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

function publicUser(user: BackendUserRecord) {
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    isAnonymous: user.isAnonymous,
    platform: user.platform,
    bestScore: user.bestScore,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function requireAuth(req: IncomingMessage, store: BackendStore, gameId: string): BackendUserRecord {
  const token = bearerToken(req);
  if (!token) throw new GameBackendError('Missing Authorization bearer token', 401, 'UNAUTHORIZED');
  const claims = verifyJwt(store.jwtSecret, token);
  if (!claims || claims.gameId !== gameId || typeof claims.sub !== 'string') {
    throw new GameBackendError('Invalid or expired session token', 401, 'UNAUTHORIZED');
  }
  const user = store.users.find(u => u.id === claims.sub);
  if (!user) throw new GameBackendError('Player account not found', 401, 'UNAUTHORIZED');
  return user;
}

function optionalAuth(req: IncomingMessage, store: BackendStore, gameId: string): BackendUserRecord | null {
  const token = bearerToken(req);
  if (!token) return null;
  const claims = verifyJwt(store.jwtSecret, token);
  if (!claims || claims.gameId !== gameId || typeof claims.sub !== 'string') return null;
  return store.users.find(u => u.id === claims.sub) ?? null;
}

function cleanEmail(raw: unknown): string {
  if (typeof raw !== 'string') throw new GameBackendError('Email is required', 400, 'INVALID_EMAIL');
  const email = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    throw new GameBackendError('Invalid email address', 400, 'INVALID_EMAIL');
  }
  return email;
}

function cleanNickname(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().slice(0, 32);
  return cleaned || fallback;
}

function cleanSlot(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'default';
  const cleaned = raw.trim();
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(cleaned)) {
    throw new GameBackendError('Invalid save slot name', 400, 'INVALID_SLOT');
  }
  return cleaned;
}

function cleanBoard(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'main';
  const cleaned = raw.trim();
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(cleaned)) {
    throw new GameBackendError('Invalid leaderboard board id', 400, 'INVALID_BOARD');
  }
  return cleaned;
}

async function supabasePatFile(workspace: string): Promise<string> {
  return path.join(accountDirectory(workspace), 'supabase-byok.json');
}

export async function readSupabasePat(workspace: string): Promise<string | null> {
  const data = await readSettings<SupabaseCredentialsFile>(await supabasePatFile(workspace), {});
  return typeof data.managementToken === 'string' && data.managementToken.trim() ? data.managementToken.trim() : null;
}

export async function saveSupabasePat(workspace: string, token: string | null) {
  const file = await supabasePatFile(workspace);
  if (!token || !token.trim()) {
    await writeSettings(file, {});
    return;
  }
  await writeSettings(file, { managementToken: token.trim(), updatedAt: new Date().toISOString() });
}

export function scanClientSecrets(files: Array<{ path: string; content: string }>): string[] {
  const issues: string[] = [];
  const patterns: Array<{ label: string; re: RegExp }> = [
    {
      label: 'Supabase secret/service_role key',
      re: /\bsb_secret_[A-Za-z0-9_-]{8,}|\bSUPABASE_SERVICE_ROLE_KEY\s*[:=]\s*["'][^"']+["']/i,
    },
    {
      label: 'hardcoded service_role JWT',
      re: /["']eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+["'][\s\S]{0,80}service_role|service_role[\s\S]{0,80}["']eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+["']/i,
    },
    {
      label: 'platform server secret literal',
      re: /\b(?:WX_APP_SECRET|FB_APP_SECRET|TT_CLIENT_SECRET)\s*[:=]\s*["'][^"']+["']/i,
    },
  ];
  for (const file of files) {
    if (file.path.startsWith('supabase/') || file.path.startsWith('.backend/') || file.path.startsWith('design/')) {
      continue;
    }
    for (const { label, re } of patterns) {
      if (re.test(file.content)) {
        issues.push(`Potential ${label} leaked in client file ${file.path}. Keep server secrets in Edge Function secrets only.`);
      }
    }
  }
  return issues;
}

export function summarizeBackend(store: BackendStore | null, hasPat = false): GameBackendSummary {
  if (!store || store.config.provider === 'none') {
    return {
      provider: 'none',
      hasManagementToken: hasPat,
      authProviders: store?.config.authProviders ?? ['anonymous', 'email_password'],
      capabilities: store?.config.capabilities ?? { ...DEFAULT_BACKEND_CAPABILITIES },
      antiCheat: store?.config.antiCheat ?? { ...DEFAULT_ANTI_CHEAT_CONFIG },
      rlsEnabled: false,
      tables: [],
      functions: [],
    };
  }
  return {
    provider: store.config.provider,
    ...(store.config.projectUrl ? { projectUrl: store.config.projectUrl } : {}),
    ...(store.config.projectRef ? { projectRef: store.config.projectRef } : {}),
    anonKeyConfigured: Boolean(store.config.anonKey),
    hasManagementToken: hasPat,
    authProviders: store.config.authProviders,
    capabilities: store.config.capabilities,
    antiCheat: store.config.antiCheat,
    rlsEnabled: store.config.rlsEnabled,
    tables: [...CORE_TABLES],
    functions: [...CORE_FUNCTIONS],
    counts: {
      players: store.users.length,
      saves: store.saves.length,
      leaderboard: store.leaderboard.length,
      runs: store.runs.length,
    },
    updatedAt: store.config.updatedAt,
  };
}

export async function readGameBackendConfig(gameDir: string): Promise<StoredBackendConfig | null> {
  const store = await readStore(gameDir);
  return store?.config ?? null;
}

export async function readGameBackendSummary(gameDir: string, workspace?: string): Promise<GameBackendSummary> {
  const [store, hasPat] = await Promise.all([
    readStore(gameDir),
    workspace ? readSupabasePat(workspace).then(Boolean) : Promise.resolve(false),
  ]);
  return summarizeBackend(store, hasPat);
}

async function writeClientConfigFile(
  gameDir: string,
  gameId: string,
  config: StoredBackendConfig,
  targetPlatform?: GameTargetPlatform,
) {
  const target = path.join(gameDir, 'sdk', 'game-config.js');
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, buildGameConfigJs(gameId, config, targetPlatform), 'utf8');
}

async function ensureGameBridgeSdk(gameDir: string) {
  const target = path.join(gameDir, 'sdk', 'game-bridge.js');
  try {
    await readFile(target, 'utf8');
    return;
  } catch {
    // Copy canonical GameBridge SDK when enabling backend on an existing game.
  }
  try {
    const sdkSource = await readFile(starterBridgeSourcePath, 'utf8');
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, sdkSource, 'utf8');
  } catch {
    // Starter kit may not be present in minimal test fixtures.
  }
}

async function ensureSupabaseScaffold(gameDir: string) {
  const targets: Array<[string, string]> = [
    [path.join(gameDir, 'supabase', 'migrations', '001_om_game_core.sql'), DEFAULT_MIGRATION_SQL],
    [path.join(gameDir, 'supabase', 'functions', 'start-game-run', 'index.ts'), DEFAULT_START_RUN_FUNCTION_TS],
    [path.join(gameDir, 'supabase', 'functions', 'submit-score-verify', 'index.ts'), DEFAULT_VERIFY_FUNCTION_TS],
    [path.join(gameDir, 'supabase', 'functions', 'auth-platform-exchange', 'index.ts'), DEFAULT_PLATFORM_EXCHANGE_FUNCTION_TS],
  ];
  for (const [filePath, fallback] of targets) {
    await mkdir(path.dirname(filePath), { recursive: true });
    try {
      await readFile(filePath, 'utf8');
    } catch {
      await writeFile(filePath, fallback, 'utf8');
    }
  }
}

export async function enableGameBackend(
  gameDir: string,
  gameId: string,
  workspace: string,
  input: GameBackendConfigPatch & { targetPlatform?: GameTargetPlatform } = {},
): Promise<GameBackendSummary> {
  return serializeGameOp(gameDir, async () => {
    const provider: GameBackendProvider =
      input.provider && (gameBackendProviders as readonly string[]).includes(input.provider)
        ? input.provider
        : 'local';
    if (provider === 'supabase' && input.projectUrl) {
      validateSupabaseUrl(input.projectUrl);
    }
    if (typeof input.managementToken === 'string') {
      await saveSupabasePat(workspace, input.managementToken);
    }
    const existing = await readStore(gameDir);
    const urlInfo: { projectUrl?: string; projectRef?: string } = input.projectUrl
      ? validateSupabaseUrl(input.projectUrl)
      : existing?.config.projectUrl
        ? { projectUrl: existing.config.projectUrl, projectRef: existing.config.projectRef }
        : {};
    const nextConfig: StoredBackendConfig = {
      provider,
      authProviders: input.authProviders
        ? normalizeAuthProviders(input.authProviders)
        : existing?.config.authProviders ?? ['anonymous', 'email_password'],
      capabilities: normalizeBackendCapabilities(
        input.capabilities,
        existing?.config.capabilities ?? DEFAULT_BACKEND_CAPABILITIES,
      ),
      antiCheat: normalizeAntiCheatConfig(
        input.antiCheat,
        existing?.config.antiCheat ?? DEFAULT_ANTI_CHEAT_CONFIG,
      ),
      rlsEnabled: provider !== 'none',
      updatedAt: new Date().toISOString(),
      ...(urlInfo.projectUrl ? { projectUrl: urlInfo.projectUrl } : {}),
      ...(urlInfo.projectRef ? { projectRef: urlInfo.projectRef } : {}),
      ...(typeof input.anonKey === 'string' && input.anonKey.trim()
        ? { anonKey: input.anonKey.trim() }
        : existing?.config.anonKey
          ? { anonKey: existing.config.anonKey }
          : {}),
    };
    getGameBackendProvider(provider).validateConfig(nextConfig);
    const nextStore: BackendStore = existing
      ? { ...existing, config: nextConfig }
      : defaultStore(nextConfig);
    await writeStore(gameDir, nextStore);
    await writeClientConfigFile(gameDir, gameId, nextConfig, input.targetPlatform);
    if (provider !== 'none') {
      await ensureGameBridgeSdk(gameDir);
      await ensureSupabaseScaffold(gameDir);
    }
    const hasPat = Boolean(await readSupabasePat(workspace));
    return summarizeBackend(nextStore, hasPat);
  });
}

export async function updateGameBackendConfig(
  gameDir: string,
  gameId: string,
  workspace: string,
  patch: GameBackendConfigPatch & { targetPlatform?: GameTargetPlatform },
): Promise<GameBackendSummary> {
  return serializeGameOp(gameDir, async () => {
    if (patch.managementToken !== undefined) {
      await saveSupabasePat(workspace, patch.managementToken);
    }
    const existing = (await readStore(gameDir)) ?? defaultStore({ provider: patch.provider ?? 'local' });
    const nextProvider =
      patch.provider && (gameBackendProviders as readonly string[]).includes(patch.provider)
        ? patch.provider
        : existing.config.provider;
    let urlInfo: { projectUrl?: string; projectRef?: string } = {
      projectUrl: existing.config.projectUrl,
      projectRef: existing.config.projectRef,
    };
    if (patch.projectUrl !== undefined) {
      urlInfo = patch.projectUrl.trim() ? validateSupabaseUrl(patch.projectUrl) : {};
    }
    const nextConfig: StoredBackendConfig = {
      provider: nextProvider,
      authProviders: patch.authProviders !== undefined
        ? normalizeAuthProviders(patch.authProviders)
        : existing.config.authProviders,
      capabilities: normalizeBackendCapabilities(patch.capabilities, existing.config.capabilities),
      antiCheat: normalizeAntiCheatConfig(patch.antiCheat, existing.config.antiCheat),
      rlsEnabled: nextProvider !== 'none',
      updatedAt: new Date().toISOString(),
      ...(urlInfo.projectUrl ? { projectUrl: urlInfo.projectUrl } : {}),
      ...(urlInfo.projectRef ? { projectRef: urlInfo.projectRef } : {}),
      ...(patch.anonKey !== undefined
        ? (patch.anonKey.trim() ? { anonKey: patch.anonKey.trim() } : {})
        : (existing.config.anonKey ? { anonKey: existing.config.anonKey } : {})),
    };
    getGameBackendProvider(nextProvider).validateConfig(nextConfig);
    existing.config = nextConfig;
    await writeStore(gameDir, existing);
    await writeClientConfigFile(gameDir, gameId, nextConfig, patch.targetPlatform);
    if (nextProvider !== 'none') {
      await ensureGameBridgeSdk(gameDir);
      await ensureSupabaseScaffold(gameDir);
    }
    const hasPat = Boolean(await readSupabasePat(workspace));
    return summarizeBackend(existing, hasPat);
  });
}

async function collectScanFiles(dir: string, prefix = ''): Promise<Array<{ path: string; content: string }>> {
  const out: Array<{ path: string; content: string }> = [];
  const entries = await readdir(path.join(dir, prefix), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (rel === 'supabase' || rel === 'design' || rel === 'vendor' || rel === 'trailer') continue;
      out.push(...await collectScanFiles(dir, rel));
    } else if (entry.isFile() && /\.(?:html?|css|m?js|cjs|ts|json)$/i.test(entry.name)) {
      const content = await readFile(path.join(dir, rel), 'utf8').catch(() => '');
      if (content) out.push({ path: rel, content });
    }
  }
  return out;
}

export async function buildGameComplianceCheck(
  gameDir: string,
  workspace: string,
  meta: { playableAd?: boolean; targetPlatform?: GameTargetPlatform } = {},
): Promise<GameBackendCheckReport> {
  const summary = await readGameBackendSummary(gameDir, workspace);
  const files = await collectScanFiles(gameDir);
  const secretIssues = scanClientSecrets(files);
  const usesBridge = files.some(f => /game-bridge\.js|window\.GameBridge|GameBridge\./.test(f.content));
  const checks: GameBackendCheckItem[] = [];

  if (meta.playableAd || meta.targetPlatform === 'playable') {
    checks.push({
      id: 'playable-isolation',
      label: 'Playable Ad network isolation',
      status: summary.provider === 'none' ? 'pass' : 'fail',
      detail:
        summary.provider === 'none'
          ? 'Backend disabled; CSP locks connect-src to none.'
          : 'Playable Ads prohibit backend network requests. Disable backend or switch out of Playable Ad format.',
      ...(summary.provider !== 'none'
        ? { fixPrompt: 'Disable full-stack backend calls so this Playable Ad runs 100% offline with zero network requests.' }
        : {}),
    });
  } else {
    checks.push({
      id: 'rls-enabled',
      label: 'Row Level Security (RLS)',
      status: summary.provider !== 'none' && summary.rlsEnabled ? 'pass' : 'warn',
      detail:
        summary.provider !== 'none' && summary.rlsEnabled
          ? 'Owner-isolated RLS enabled across player_profiles, game_saves, game_runs, and leaderboard_scores.'
          : 'Cloud backend is not enabled yet.',
    });
    checks.push({
      id: 'game-bridge',
      label: 'Unified GameBridge SDK',
      status: usesBridge ? 'pass' : 'warn',
      detail: usesBridge
        ? 'Client code routes Auth, Cloud Saves, and Leaderboard through GameBridge.'
        : 'Client code does not import sdk/game-bridge.js yet.',
      ...(!usesBridge
        ? { fixPrompt: 'Integrate sdk/game-bridge.js into client.js for guest-first auth, cloud saves, and verified leaderboard submission.' }
        : {}),
    });
  }

  checks.push({
    id: 'secret-leak-scan',
    label: 'Client secret leak scan',
    status: secretIssues.length === 0 ? 'pass' : 'fail',
    detail: secretIssues.length === 0 ? 'No service_role or platform app secrets detected in client files.' : secretIssues.join(' '),
    ...(secretIssues.length > 0
      ? { fixPrompt: `Remove leaked server secrets from client files and keep secrets in Edge Functions only:\n${secretIssues.join('\n')}` }
      : {}),
  });

  if (summary.provider === 'supabase') {
    const supabaseReady = Boolean(summary.projectUrl && summary.anonKeyConfigured);
    checks.push({
      id: 'supabase-byok',
      label: 'Supabase BYOK configuration',
      status: supabaseReady ? 'pass' : 'warn',
      detail: supabaseReady
        ? `Connected to ${summary.projectUrl} with anon key configured.`
        : 'Provide both Supabase Project URL and Anon Key before deploying externally.',
    });
  }

  if (meta.targetPlatform === 'wechat') {
    checks.push({
      id: 'wechat-compliance',
      label: 'WeChat Mini Game auth & iOS IAP note',
      status: summary.authProviders.includes('platform_native') ? 'pass' : 'warn',
      detail: summary.authProviders.includes('platform_native')
        ? 'Platform native exchange enabled for wx.login(). Remember iOS virtual payments are restricted.'
        : 'Enable platform_native auth provider so WeChat wx.login() exchanges through auth-platform-exchange.',
    });
  }

  const ok = !checks.some(c => c.status === 'fail') && (meta.playableAd ? true : summary.provider !== 'none' && summary.rlsEnabled);
  return {
    ok,
    provider: summary.provider,
    rlsEnabled: summary.rlsEnabled,
    authProviders: summary.authProviders,
    tables: summary.tables,
    functions: summary.functions,
    checks,
  };
}

function buildLeaderboardSnapshot(store: BackendStore, boardId: string, limit: number, callerId?: string) {
  const sorted = store.leaderboard
    .filter(row => row.boardId === boardId)
    .sort((a, b) => b.score - a.score || a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  const ranked = sorted.map((row, idx) => ({
    rank: idx + 1,
    id: row.id,
    userId: row.userId,
    nickname: row.nickname,
    score: row.score,
    platform: row.platform,
    createdAt: row.createdAt,
  }));
  const entries = ranked.slice(0, limit);
  const me = callerId ? ranked.find(r => r.userId === callerId) ?? null : null;
  return { boardId, entries, me, total: ranked.length };
}

function runVerifyScore(
  store: BackendStore,
  user: BackendUserRecord,
  body: { runId?: unknown; score?: unknown; durationMs?: unknown; board?: unknown; platform?: unknown },
) {
  const runId = typeof body.runId === 'string' ? body.runId.trim() : '';
  const score = typeof body.score === 'number' ? Math.floor(body.score) : Number.NaN;
  const boardId = cleanBoard(body.board);
  const platform = typeof body.platform === 'string' && body.platform.trim() ? body.platform.trim().slice(0, 24) : 'web';
  const limits = store.config.antiCheat;

  if (!Number.isFinite(score) || score < 0 || score > limits.maxScore) {
    throw new GameBackendError(`Score must be an integer between 0 and ${limits.maxScore}`, 400, 'SCORE_OUT_OF_RANGE');
  }
  const run = store.runs.find(r => r.id === runId && r.userId === user.id);
  if (!run) {
    throw new GameBackendError('Invalid game run ticket', 400, 'INVALID_RUN');
  }
  if (run.consumedAt) {
    throw new GameBackendError('Game run ticket already consumed', 400, 'RUN_ALREADY_CONSUMED');
  }

  const reportedMs = typeof body.durationMs === 'number' && Number.isFinite(body.durationMs) ? Math.max(0, body.durationMs) : 0;
  const serverElapsedMs = Date.now() - run.startedAtMs;
  const effectiveElapsedMs = Math.max(serverElapsedMs, reportedMs);
  if (score > 0 && effectiveElapsedMs < limits.minRunDurationMs) {
    throw new GameBackendError('Run duration too short for non-zero score', 400, 'RUN_TOO_SHORT');
  }
  const maxAllowed = Math.max(50, Math.ceil((effectiveElapsedMs / 1000) * limits.maxScorePerSecond));
  if (score > maxAllowed) {
    throw new GameBackendError(`Score ${score} exceeds plausible rate limit (${maxAllowed})`, 400, 'SCORE_RATE_EXCEEDED');
  }

  const now = new Date().toISOString();
  run.consumedAt = now;
  run.verifiedScore = score;
  const entry: BackendLeaderboardRecord = {
    id: store.nextLeaderboardId++,
    boardId,
    userId: user.id,
    nickname: user.nickname,
    score,
    platform,
    runId: run.id,
    createdAt: now,
  };
  store.leaderboard.push(entry);
  if (score > user.bestScore) {
    user.bestScore = score;
    user.updatedAt = now;
  }

  const snapshot = buildLeaderboardSnapshot(store, boardId, 20, user.id);
  const rank = snapshot.entries.find(e => e.id === entry.id)?.rank
    ?? snapshot.me?.rank
    ?? snapshot.total;
  return { accepted: true, rank, entry, bestScore: user.bestScore };
}

export async function gameBackendHttp(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  gameId: string,
  gameDir: string,
  workspace: string,
  readBody: (req: IncomingMessage, maxBytes?: number) => Promise<any>,
  options?: {
    targetPlatform?: GameTargetPlatform;
    playableAd?: boolean;
    onConfigSynced?: (summary: GameBackendSummary) => Promise<void>;
  },
): Promise<boolean> {
  const prefix = new RegExp(`^/(?:api|motion-api)/games/${gameId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/backend(?=/|$)`);
  const match = prefix.exec(url.pathname);
  if (!match) return false;
  const subPath = url.pathname.slice(match[0].length) || '/';

  const json = (status: number, data: unknown) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS',
    });
    res.end(JSON.stringify(data));
    return true;
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS',
    });
    res.end();
    return true;
  }

  try {
    // Control-plane endpoints
    if (subPath === '/status' && req.method === 'GET') {
      const summary = await readGameBackendSummary(gameDir, workspace);
      return json(200, { ...summary, providers: listGameBackendProviders() });
    }
    if (subPath === '/enable' && req.method === 'POST') {
      if (options?.playableAd || options?.targetPlatform === 'playable') {
        throw new GameBackendError('Playable ads forbid backend network calls', 409, 'PLAYABLE_AD_LOCKED');
      }
      const body = await readBody(req, 64 * 1024);
      const summary = await enableGameBackend(gameDir, gameId, workspace, {
        ...(body ?? {}),
        targetPlatform: options?.targetPlatform,
      });
      if (options?.onConfigSynced) await options.onConfigSynced(summary);
      return json(200, summary);
    }
    if (subPath === '/config' && req.method === 'PATCH') {
      const body = await readBody(req, 64 * 1024);
      if ((options?.playableAd || options?.targetPlatform === 'playable') && body?.provider && body.provider !== 'none') {
        throw new GameBackendError('Playable ads forbid backend network calls', 409, 'PLAYABLE_AD_LOCKED');
      }
      const summary = await updateGameBackendConfig(gameDir, gameId, workspace, {
        ...(body ?? {}),
        targetPlatform: options?.targetPlatform,
      });
      if (options?.onConfigSynced) await options.onConfigSynced(summary);
      return json(200, summary);
    }
    if (subPath === '/check' && req.method === 'GET') {
      return json(200, await buildGameComplianceCheck(gameDir, workspace, {
        playableAd: options?.playableAd,
        targetPlatform: options?.targetPlatform,
      }));
    }
    if (subPath === '/tables' && req.method === 'GET') {
      const store = await readStore(gameDir);
      const migrationSql = await readFile(path.join(gameDir, 'supabase', 'migrations', '001_om_game_core.sql'), 'utf8')
        .catch(() => DEFAULT_MIGRATION_SQL);
      if (!store) {
        return json(200, {
          player_profiles: [],
          game_saves: [],
          leaderboard_scores: [],
          game_runs: [],
          migrationSql,
        });
      }
      return json(200, {
        player_profiles: store.users.map(publicUser),
        game_saves: store.saves,
        leaderboard_scores: buildLeaderboardSnapshot(store, 'main', 50).entries,
        game_runs: store.runs.slice(-25).map(({ id, userId, startedAt, consumedAt, verifiedScore }) => ({
          id,
          userId,
          startedAt,
          consumedAt: consumedAt ?? null,
          verifiedScore: verifiedScore ?? null,
        })),
        migrationSql,
      });
    }
    if (subPath === '/supabase/push' && req.method === 'POST') {
      const store = await readStore(gameDir);
      if (!store || store.config.provider === 'none') {
        throw new GameBackendError('Enable full-stack backend first', 400, 'BACKEND_DISABLED');
      }
      const adapter = getGameBackendProvider(store.config.provider);
      if (!adapter.pushRemote) {
        throw new GameBackendError(`Provider "${store.config.provider}" does not support remote push`, 400, 'PUSH_UNSUPPORTED');
      }
      return json(200, await adapter.pushRemote({
        gameDir,
        workspace,
        config: store.config,
        readPat: readSupabasePat,
      }));
    }

    // Require active store for player runtime routes
    const requireActiveStore = async (): Promise<BackendStore> => {
      const store = await readStore(gameDir);
      if (!store || store.config.provider === 'none') {
        throw new GameBackendError('Full-stack backend is not enabled for this game', 409, 'BACKEND_DISABLED');
      }
      return store;
    };

    const requireCapability = (store: BackendStore, cap: keyof GameBackendCapabilities) => {
      if (!store.config.capabilities[cap]) {
        throw new GameBackendError(`Backend capability "${cap}" is disabled`, 403, 'CAPABILITY_DISABLED');
      }
    };

    // Auth endpoints
    if (subPath === '/auth/guest' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        requireCapability(store, 'auth');
        if (!store.config.authProviders.includes('anonymous')) {
          throw new GameBackendError('Anonymous guest login is disabled', 403, 'AUTH_PROVIDER_DISABLED');
        }
        const now = new Date().toISOString();
        const uid = randomUUID();
        const user: BackendUserRecord = {
          id: uid,
          email: null,
          nickname: cleanNickname(body?.nickname, `Guest_${uid.slice(0, 4)}`),
          isAnonymous: true,
          platform: typeof body?.platform === 'string' ? body.platform.slice(0, 24) : 'web',
          bestScore: 0,
          createdAt: now,
          updatedAt: now,
        };
        store.users.push(user);
        await writeStore(gameDir, store);
        const token = signJwt(store.jwtSecret, { sub: user.id, gameId, role: 'anonymous' });
        return json(201, { token, user: publicUser(user) });
      });
    }

    if (subPath === '/auth/signup' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        requireCapability(store, 'auth');
        if (!store.config.authProviders.includes('email_password')) {
          throw new GameBackendError('Email login is disabled', 403, 'AUTH_PROVIDER_DISABLED');
        }
        const email = cleanEmail(body?.email);
        if (store.users.some(u => u.email === email)) {
          throw new GameBackendError('Email already registered', 409, 'EMAIL_EXISTS');
        }
        const { salt, hash } = hashPassword(body?.password);
        const now = new Date().toISOString();
        const user: BackendUserRecord = {
          id: randomUUID(),
          email,
          nickname: cleanNickname(body?.nickname, email.split('@')[0]),
          isAnonymous: false,
          platform: typeof body?.platform === 'string' ? body.platform.slice(0, 24) : 'web',
          passwordSalt: salt,
          passwordHash: hash,
          bestScore: 0,
          createdAt: now,
          updatedAt: now,
        };
        store.users.push(user);
        await writeStore(gameDir, store);
        const token = signJwt(store.jwtSecret, { sub: user.id, gameId, role: 'authenticated' });
        return json(201, { token, user: publicUser(user) });
      });
    }

    if (subPath === '/auth/login' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      const store = await requireActiveStore();
      requireCapability(store, 'auth');
      if (!store.config.authProviders.includes('email_password')) {
        throw new GameBackendError('Email login is disabled', 403, 'AUTH_PROVIDER_DISABLED');
      }
      const email = cleanEmail(body?.email);
      const user = store.users.find(u => u.email === email);
      if (!user || !verifyPassword(body?.password, user.passwordSalt, user.passwordHash)) {
        throw new GameBackendError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
      }
      const token = signJwt(store.jwtSecret, { sub: user.id, gameId, role: 'authenticated' });
      return json(200, { token, user: publicUser(user) });
    }

    if (subPath === '/auth/link' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        requireCapability(store, 'auth');
        if (!store.config.authProviders.includes('email_password')) {
          throw new GameBackendError('Email login is disabled', 403, 'AUTH_PROVIDER_DISABLED');
        }
        const user = requireAuth(req, store, gameId);
        const email = cleanEmail(body?.email);
        if (store.users.some(u => u.email === email && u.id !== user.id)) {
          throw new GameBackendError('Email already linked to another account', 409, 'EMAIL_EXISTS');
        }
        const { salt, hash } = hashPassword(body?.password);
        user.email = email;
        user.nickname = cleanNickname(body?.nickname, user.isAnonymous ? email.split('@')[0] : user.nickname);
        user.isAnonymous = false;
        user.passwordSalt = salt;
        user.passwordHash = hash;
        user.updatedAt = new Date().toISOString();
        await writeStore(gameDir, store);
        const token = signJwt(store.jwtSecret, { sub: user.id, gameId, role: 'authenticated' });
        return json(200, { token, user: publicUser(user), upgradedFromGuest: true });
      });
    }

    if (subPath === '/auth/session' && req.method === 'GET') {
      const store = await requireActiveStore();
      requireCapability(store, 'auth');
      const user = requireAuth(req, store, gameId);
      const save = store.saves.find(s => s.userId === user.id && s.slot === 'default') ?? null;
      return json(200, { user: publicUser(user), save });
    }

    if (subPath === '/auth/logout' && req.method === 'POST') {
      return json(200, { ok: true });
    }

    // Database endpoints (with RLS ownership isolation)
    if (subPath === '/db/save' && req.method === 'GET') {
      const store = await requireActiveStore();
      requireCapability(store, 'database');
      const user = requireAuth(req, store, gameId);
      const slot = cleanSlot(url.searchParams.get('slot'));
      const save = store.saves.find(s => s.userId === user.id && s.slot === slot) ?? null;
      return json(200, { save });
    }

    if (subPath === '/db/save' && req.method === 'PUT') {
      const body = await readBody(req, 64 * 1024);
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        requireCapability(store, 'database');
        const user = requireAuth(req, store, gameId);
        const slot = cleanSlot(body?.slot);
        const existing = store.saves.find(s => s.userId === user.id && s.slot === slot);
        if (existing && typeof body?.expectedRevision === 'number' && body.expectedRevision !== existing.revision) {
          return json(409, { error: 'Save revision conflict', code: 'REVISION_CONFLICT', latest: existing });
        }
        const level = typeof body?.level === 'number' && Number.isFinite(body.level)
          ? Math.max(1, Math.floor(body.level))
          : (existing?.level ?? 1);
        const coins = typeof body?.coins === 'number' && Number.isFinite(body.coins)
          ? Math.max(0, Math.floor(body.coins))
          : (existing?.coins ?? 0);
        const payload = body?.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? body.payload as Record<string, unknown>
          : (existing?.payload ?? {});
        const now = new Date().toISOString();
        if (existing) {
          existing.revision += 1;
          existing.level = level;
          existing.coins = coins;
          existing.payload = payload;
          existing.updatedAt = now;
          await writeStore(gameDir, store);
          return json(200, { save: existing });
        }
        const created: BackendSaveRecord = { userId: user.id, slot, revision: 1, level, coins, payload, updatedAt: now };
        store.saves.push(created);
        await writeStore(gameDir, store);
        return json(200, { save: created });
      });
    }

    if (subPath === '/db/leaderboard' && req.method === 'GET') {
      const store = await requireActiveStore();
      requireCapability(store, 'leaderboard');
      const boardId = cleanBoard(url.searchParams.get('board'));
      const limitRaw = Number(url.searchParams.get('limit') ?? 20);
      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.floor(limitRaw))) : 20;
      const caller = optionalAuth(req, store, gameId);
      return json(200, buildLeaderboardSnapshot(store, boardId, limit, caller?.id));
    }

    // Server Functions
    if (subPath === '/functions/start-game-run' && req.method === 'POST') {
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        requireCapability(store, 'functions');
        const user = requireAuth(req, store, gameId);
        const run: BackendRunRecord = {
          id: randomUUID(),
          userId: user.id,
          seed: randomBytes(6).toString('hex'),
          startedAt: new Date().toISOString(),
          startedAtMs: Date.now(),
        };
        store.runs.push(run);
        if (store.runs.length > 500) store.runs.splice(0, store.runs.length - 500);
        await writeStore(gameDir, store);
        return json(201, { runId: run.id, seed: run.seed, startedAt: run.startedAt });
      });
    }

    if (subPath === '/functions/submit-score-verify' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        requireCapability(store, 'functions');
        const user = requireAuth(req, store, gameId);
        const result = runVerifyScore(store, user, body ?? {});
        await writeStore(gameDir, store);
        return json(200, result);
      });
    }

    if (subPath === '/functions/auth-platform-exchange' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        requireCapability(store, 'functions');
        const platform = typeof body?.platform === 'string' && ['wechat', 'tiktok', 'meta'].includes(body.platform)
          ? body.platform as GameTargetPlatform
          : 'wechat';
        const code = typeof body?.code === 'string' && body.code.trim()
          ? body.code.trim().slice(0, 128)
          : `sim_${randomUUID().slice(0, 8)}`;
        const platformUid = createHash('sha256').update(`${platform}:${code}`).digest('hex').slice(0, 16);
        let user = store.users.find(u => u.platform === platform && u.platformUid === platformUid);
        const now = new Date().toISOString();
        if (!user) {
          user = {
            id: randomUUID(),
            email: null,
            nickname: cleanNickname(body?.nickname, `${platform.toUpperCase()}_${platformUid.slice(0, 4)}`),
            isAnonymous: false,
            platform,
            platformUid,
            bestScore: 0,
            createdAt: now,
            updatedAt: now,
          };
          store.users.push(user);
          await writeStore(gameDir, store);
        }
        const token = signJwt(store.jwtSecret, { sub: user.id, gameId, role: 'authenticated', platform });
        return json(200, { token, user: publicUser(user), exchangedFrom: platform });
      });
    }

    // Studio Test Invoke helper
    if (subPath === '/functions/invoke' && req.method === 'POST') {
      const body = await readBody(req, 32 * 1024);
      const slug = typeof body?.slug === 'string' ? body.slug : '';
      const started = performance.now();
      return await serializeGameOp(gameDir, async () => {
        const store = await requireActiveStore();
        if (!(CORE_FUNCTIONS as readonly string[]).includes(slug)) {
          throw new GameBackendError(`Unknown server function: ${slug}`, 404, 'FUNCTION_NOT_FOUND');
        }
        let testUser = store.users[0];
        if (!testUser) {
          const now = new Date().toISOString();
          testUser = {
            id: randomUUID(),
            email: null,
            nickname: 'StudioTester',
            isAnonymous: true,
            platform: 'web',
            bestScore: 0,
            createdAt: now,
            updatedAt: now,
          };
          store.users.push(testUser);
        }
        let result: unknown;
        if (slug === 'start-game-run') {
          const run: BackendRunRecord = {
            id: randomUUID(),
            userId: testUser.id,
            seed: randomBytes(6).toString('hex'),
            startedAt: new Date().toISOString(),
            startedAtMs: Date.now() - 5000,
          };
          store.runs.push(run);
          result = { runId: run.id, seed: run.seed, startedAt: run.startedAt };
        } else if (slug === 'submit-score-verify') {
          const run: BackendRunRecord = {
            id: randomUUID(),
            userId: testUser.id,
            seed: randomBytes(6).toString('hex'),
            startedAt: new Date(Date.now() - 8000).toISOString(),
            startedAtMs: Date.now() - 8000,
          };
          store.runs.push(run);
          const requestedScore = typeof body?.payload?.score === 'number' ? body.payload.score : 420;
          result = runVerifyScore(store, testUser, { runId: run.id, score: requestedScore, durationMs: 8000, platform: 'web' });
        } else {
          const platform = typeof body?.payload?.platform === 'string' ? body.payload.platform : 'wechat';
          result = {
            ok: true,
            exchangedFrom: platform,
            jwtIssued: true,
            playerId: testUser.id,
            nickname: testUser.nickname,
          };
        }
        await writeStore(gameDir, store);
        return json(200, { ok: true, status: 200, slug, durationMs: Math.round(performance.now() - started), result });
      });
    }

    return json(404, { error: `Unknown game backend endpoint: ${subPath}` });
  } catch (error) {
    if (error instanceof GameBackendError) {
      return json(error.status, { error: error.message, code: error.code });
    }
    return json(400, { error: error instanceof Error ? error.message : 'Backend request failed' });
  }
}

export { normalizeAntiCheatConfig, normalizeAuthProviders, normalizeBackendCapabilities, validateSupabaseUrl };
export type { StoredBackendConfig };
