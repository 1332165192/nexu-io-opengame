import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dispatchGameTool, gameHttp, gameProjectsFor } from '../game-projects.ts';
import { readSupabasePat } from '../gateway/game-backend.ts';
import { buildPublishBundle } from '../gateway/web-publish-bundle.ts';
import { handler } from '../server.ts';
import { gameTools } from '../shared/game-tools.ts';
import { phase1Tools, validateInput } from '../shared/phase1-tools.ts';
import { WorkspaceStore } from '../workspace.ts';

async function readJsonBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error('Payload too large');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}

async function withServer(
  run: (ctx: { origin: string; workspace: string; service: ReturnType<typeof gameProjectsFor> }) => Promise<void>,
) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'openmotion-fullstack-game-'));
  const service = gameProjectsFor(workspace);
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void gameHttp(req, res, url, workspace, readJsonBody).then(handled => {
      if (!handled) {
        res.writeHead(404);
        res.end('Not found');
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = `http://127.0.0.1:${addr.port}`;
  try {
    await run({ origin, workspace, service });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(workspace, { recursive: true, force: true });
  }
}

async function apiJson(url: string, init: RequestInit = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : {} };
}

test('fullstack MCP schema stays backward-compatible and supports fullstack & backend meta', () => {
  assert.equal(gameTools.length, 13);
  assert.equal(phase1Tools.length, 39);
  const createTool = gameTools.find(t => t.name === 'openmotion_game_create')!;
  validateInput(createTool.inputSchema, { prompt: 'Arcade leaderboard shooter', fullstack: true, targetPlatform: 'web' });
  const metaTool = gameTools.find(t => t.name === 'openmotion_game_update_meta')!;
  validateInput(metaTool.inputSchema, {
    id: 'game_1',
    fullstack: true,
    targetPlatform: 'wechat',
    backend: {
      provider: 'local',
      authProviders: ['anonymous', 'email_password', 'platform_native'],
      capabilities: { auth: true, database: true, functions: true, leaderboard: true },
      antiCheat: { minRunDurationMs: 400, maxScorePerSecond: 300, maxScore: 50000 },
    },
  });
});

test('creating a full-stack game scaffolds kit, passes validate & simulate, and enforces security boundaries', () => withServer(async ({ origin, workspace, service }) => {
  const created = await dispatchGameTool(
    'openmotion_game_create',
    { prompt: 'Neon cloud arcade with leaderboard', fullstack: true, targetPlatform: 'web', orientation: 'portrait' },
    workspace,
  );
  const gameId = created.game.id as string;
  assert.equal(created.game.fullstack, true);
  assert.equal(created.game.targetPlatform, 'web');
  assert.equal(created.game.backend?.provider, 'local');
  assert.equal(created.game.backend?.rlsEnabled, true);
  assert.match(created.agentInstruction, /openmotion:\/\/workflow\/game\/fullstack/);

  const gameDir = path.join(service.root, gameId);
  assert.equal(existsSync(path.join(gameDir, 'sdk', 'game-bridge.js')), true);
  assert.equal(existsSync(path.join(gameDir, 'sdk', 'game-config.js')), true);
  assert.equal(existsSync(path.join(gameDir, '.backend', 'store.json')), true);
  assert.equal(existsSync(path.join(gameDir, 'supabase', 'migrations', '001_om_game_core.sql')), true);
  assert.equal(existsSync(path.join(gameDir, 'supabase', 'functions', 'submit-score-verify', 'index.ts')), true);

  // Fill design docs so validate passes cleanly
  await dispatchGameTool('openmotion_game_write_files', {
    id: gameId,
    files: [
      { path: 'design/plan.md', content: '# Neon Cloud\nFull-stack arcade plan.' },
      { path: 'design/assets.csv', content: 'id,kind\n' },
      { path: 'design/verification.md', content: '# Verification\nPending.' },
    ],
  }, workspace);

  const validation = await service.validate(gameId);
  assert.equal(validation.passed, true, JSON.stringify(validation.diagnostics));

  const refSim = await service.simulate(gameId, { players: 1, scripts: 'reference', maxTicks: 2500 });
  assert.equal(refSim.result.over, true);
  assert.deepEqual(refSim.result.winners, ['player-1']);

  const idleSim = await service.simulate(gameId, { players: 1, scripts: 'idle', maxTicks: 2500 });
  assert.equal(idleSim.result.over, true);
  assert.deepEqual(idleSim.result.winners, []);

  // Security isolation: /play/.backend/* and /play/supabase/* must return 404, while /file?path= works for Code tab.
  const backendLeakRes = await fetch(`${origin}/api/games/${gameId}/play/.backend/store.json`);
  assert.equal(backendLeakRes.status, 404);
  const sqlLeakRes = await fetch(`${origin}/api/games/${gameId}/play/supabase/migrations/001_om_game_core.sql`);
  assert.equal(sqlLeakRes.status, 404);
  const codeTabFileRes = await apiJson(`${origin}/api/games/${gameId}/file?path=${encodeURIComponent('supabase/migrations/001_om_game_core.sql')}`);
  assert.equal(codeTabFileRes.status, 200);
  assert.match(codeTabFileRes.body.content, /player_profiles/);

  // Web publish bundle and offline exportZip must exclude .backend/ and supabase/
  const bundle = await buildPublishBundle({
    dataDirectory: workspace,
    kind: 'game',
    targetId: gameId,
    sourcePath: gameDir,
    entryPath: 'index.html',
  });
  assert.equal(bundle.files.some(f => f.file.startsWith('.backend') || f.file.startsWith('supabase')), false);
  assert.equal(bundle.files.some(f => f.file === 'sdk/game-bridge.js'), true);
  assert.equal(bundle.files.some(f => f.file === 'sdk/game-config.js'), true);

  // Dynamic CSP for local full-stack includes /backend/
  const playRes = await fetch(`${origin}/api/games/${gameId}/play/index.html`);
  assert.equal(playRes.status, 200);
  const csp = playRes.headers.get('content-security-policy') ?? '';
  assert.match(csp, new RegExp(`/api/games/${gameId}/backend/`));

  // Client secret leak scan blocks service_role keys in validate() and /backend/check
  await service.write(gameId, [{
    path: 'client.js',
    content: `${(await service.read(gameId, 'client.js')).content}\nconst LEAK = "sb_secret_1234567890abcdef";\n`,
  }]);
  const badValidation = await service.validate(gameId);
  assert.equal(badValidation.passed, false);
  assert.ok(badValidation.diagnostics.some(d => d.path === 'client.js' && /secret/i.test(d.message)));
  const checkRes = await apiJson(`${origin}/api/games/${gameId}/backend/check`);
  assert.equal(checkRes.status, 200);
  assert.equal(checkRes.body.ok, false);
}));

test('full Auth -> Cloud Save 409 conflict -> lossless Guest upgrade -> anti-cheat leaderboard -> Test Invoke -> Supabase BYOK isolation', () => withServer(async ({ origin, workspace, service }) => {
  const { game } = await service.create({
    prompt: 'Cloud score attack',
    genre: 'shooter',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    fullstack: true,
    targetPlatform: 'web',
  });
  const base = `${origin}/api/games/${game.id}/backend`;

  // 1. Guest login
  const guest = await apiJson(`${base}/auth/guest`, {
    method: 'POST',
    body: JSON.stringify({ nickname: 'OrbitGuest' }),
  });
  assert.equal(guest.status, 201);
  const guestToken = guest.body.token as string;
  const guestId = guest.body.user.id as string;
  assert.equal(guest.body.user.isAnonymous, true);

  // 2. Cloud save + optimistic revision conflict (409)
  const save1 = await apiJson(`${base}/db/save`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${guestToken}` },
    body: JSON.stringify({ slot: 'default', level: 2, coins: 40, payload: { skin: 'neon' } }),
  });
  assert.equal(save1.status, 200);
  assert.equal(save1.body.save.revision, 1);

  const save2 = await apiJson(`${base}/db/save`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${guestToken}` },
    body: JSON.stringify({ slot: 'default', expectedRevision: 1, level: 3, coins: 75 }),
  });
  assert.equal(save2.status, 200);
  assert.equal(save2.body.save.revision, 2);

  const conflict = await apiJson(`${base}/db/save`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${guestToken}` },
    body: JSON.stringify({ slot: 'default', expectedRevision: 1, level: 99, coins: 999 }),
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'REVISION_CONFLICT');
  assert.equal(conflict.body.latest.revision, 2);
  assert.equal(conflict.body.latest.coins, 75);

  // 3. Lossless guest upgrade via /auth/link preserves userId and save
  const linked = await apiJson(`${base}/auth/link`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${guestToken}` },
    body: JSON.stringify({ email: 'pilot@example.com', password: 'password123', nickname: 'AcePilot' }),
  });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.upgradedFromGuest, true);
  assert.equal(linked.body.user.id, guestId);
  assert.equal(linked.body.user.isAnonymous, false);
  const userToken = linked.body.token as string;

  const session = await apiJson(`${base}/auth/session`, {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assert.equal(session.status, 200);
  assert.equal(session.body.save.coins, 75);

  // Verify non-400 GameBackendError codes propagate cleanly from inside serializeGameOp
  const dupSignup = await apiJson(`${base}/auth/signup`, {
    method: 'POST',
    body: JSON.stringify({ email: 'pilot@example.com', password: 'password123' }),
  });
  assert.equal(dupSignup.status, 409);
  assert.equal(dupSignup.body.code, 'EMAIL_EXISTS');

  const unauthRun = await apiJson(`${base}/functions/start-game-run`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  assert.equal(unauthRun.status, 401);
  assert.equal(unauthRun.body.code, 'UNAUTHORIZED');

  // 4. Anti-cheat score verification + leaderboard
  const runBad = await apiJson(`${base}/functions/start-game-run`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({}),
  });
  assert.equal(runBad.status, 201);
  const cheatRes = await apiJson(`${base}/functions/submit-score-verify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({ runId: runBad.body.runId, score: 99999, durationMs: 600 }),
  });
  assert.equal(cheatRes.status, 400);
  assert.equal(cheatRes.body.code, 'SCORE_RATE_EXCEEDED');

  const runGood = await apiJson(`${base}/functions/start-game-run`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({}),
  });
  const okScore = await apiJson(`${base}/functions/submit-score-verify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({ runId: runGood.body.runId, score: 350, durationMs: 4000 }),
  });
  assert.equal(okScore.status, 200);
  assert.equal(okScore.body.accepted, true);
  assert.equal(okScore.body.rank, 1);

  const lb = await apiJson(`${base}/db/leaderboard?board=main&limit=10`, {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assert.equal(lb.status, 200);
  assert.equal(lb.body.entries.length, 1);
  assert.equal(lb.body.me.userId, guestId);
  assert.equal(lb.body.me.score, 350);

  // 5. Platform silent auth exchange + Studio Test Invoke
  const wxAuth = await apiJson(`${base}/functions/auth-platform-exchange`, {
    method: 'POST',
    body: JSON.stringify({ platform: 'wechat', code: 'wx_code_001', nickname: 'WxPlayer' }),
  });
  assert.equal(wxAuth.status, 200);
  assert.equal(wxAuth.body.exchangedFrom, 'wechat');
  assert.ok(wxAuth.body.token);

  const invoked = await apiJson(`${base}/functions/invoke`, {
    method: 'POST',
    body: JSON.stringify({ slug: 'submit-score-verify', payload: { score: 510 } }),
  });
  assert.equal(invoked.status, 200);
  assert.equal(invoked.body.ok, true);
  assert.equal(invoked.body.result.accepted, true);

  // 6. Configurable Supabase BYOK + isolated PAT + strict CSP
  const cfg = await apiJson(`${base}/config`, {
    method: 'PATCH',
    body: JSON.stringify({
      provider: 'supabase',
      projectUrl: 'https://demoabc123.supabase.co',
      anonKey: 'anon-public-key-demo',
      managementToken: 'sbp_test_pat_secret',
    }),
  });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.body.provider, 'supabase');
  assert.equal(cfg.body.hasManagementToken, true);
  assert.equal(await readSupabasePat(workspace), 'sbp_test_pat_secret');

  const storeRaw = await readFile(path.join(service.root, game.id, '.backend', 'store.json'), 'utf8');
  assert.equal(storeRaw.includes('sbp_test_pat_secret'), false);
  const configJs = await readFile(path.join(service.root, game.id, 'sdk', 'game-config.js'), 'utf8');
  assert.equal(configJs.includes('sbp_test_pat_secret'), false);
  assert.match(configJs, /https:\/\/demoabc123\.supabase\.co/);

  const sbPlay = await fetch(`${origin}/api/games/${game.id}/play/index.html`);
  const sbCsp = sbPlay.headers.get('content-security-policy') ?? '';
  assert.match(sbCsp, /https:\/\/demoabc123\.supabase\.co/);
  assert.match(sbCsp, /wss:\/\/demoabc123\.supabase\.co/);
}));

test('playableAd and fullstack are mutually exclusive and playableAd locks CSP connect-src none', () => withServer(async ({ origin, service }) => {
  const { game } = await service.create({
    prompt: 'Tap coins playable ad',
    genre: 'casual',
    style: 'minimal',
    setting: 'modern',
    multiplayer: false,
    orientation: 'portrait',
    playableAd: true,
    fullstack: true,
  });
  assert.equal(game.playableAd, true);
  assert.equal(game.fullstack, undefined);
  assert.equal(game.targetPlatform, 'playable');

  const playRes = await fetch(`${origin}/api/games/${game.id}/play/index.html`);
  assert.equal(playRes.status, 200);
  const csp = playRes.headers.get('content-security-policy') ?? '';
  assert.match(csp, /connect-src 'none'/);

  const enableBlocked = await apiJson(`${origin}/api/games/${game.id}/backend/enable`, {
    method: 'POST',
    body: JSON.stringify({ provider: 'local' }),
  });
  assert.equal(enableBlocked.status, 409);
  assert.equal(enableBlocked.body.code, 'PLAYABLE_AD_LOCKED');

  await assert.rejects(
    service.updateMeta(game.id, { fullstack: true }),
    /Playable ads forbid backend network calls/,
  );
}));

function sendRawHttp(url: string, options: { method: string; headers?: Record<string, string>; body?: string }) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
    const req = httpRequest(url, { method: options.method, headers: options.headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on('end', () => resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

test('server handler allows sandboxed iframe Origin:null CORS preflight and player runtime calls while protecting control plane', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'openmotion-fullstack-cors-'));
  const store = new WorkspaceStore(workspace);
  const service = gameProjectsFor(workspace);
  const server = createServer((req, res) => {
    void handler(req, res, store, {});
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = `http://127.0.0.1:${addr.port}`;
  try {
    const { game } = await service.create({
      prompt: 'Sandboxed cloud runner',
      genre: 'casual',
      style: 'minimal',
      setting: 'modern',
      multiplayer: false,
      fullstack: true,
      targetPlatform: 'web',
    });

    const preflight = await sendRawHttp(`${origin}/motion-api/games/${game.id}/backend/auth/guest`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'null',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], '*');

    const guestRes = await sendRawHttp(`${origin}/motion-api/games/${game.id}/backend/auth/guest`, {
      method: 'POST',
      headers: {
        Origin: 'null',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nickname: 'SandboxPlayer' }),
    });
    assert.equal(guestRes.status, 201);
    assert.equal(guestRes.headers['access-control-allow-origin'], '*');
    const guestBody = JSON.parse(guestRes.text);
    assert.ok(guestBody.token);
    assert.equal(guestBody.user.nickname, 'SandboxPlayer');

    // Control-plane mutations from opaque Origin: null remain blocked (403)
    const blockedControl = await sendRawHttp(`${origin}/motion-api/games/${game.id}/backend/config`, {
      method: 'PATCH',
      headers: {
        Origin: 'null',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ provider: 'none' }),
    });
    assert.equal(blockedControl.status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(workspace, { recursive: true, force: true });
  }
});
