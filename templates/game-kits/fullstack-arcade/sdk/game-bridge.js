// Unified OpenMotion Full-Stack GameBridge SDK
// Pluggable transport drivers: LocalBackendDriver, SupabaseRestDriver, MockDriver (?omMockCloud=1 or offline).
import { gameBackendConfig } from './game-config.js';

const memoryStore = new Map();
const mockQuery = new URLSearchParams(location.search).has('omMockCloud');

function detectApiBase(gameId) {
  const path = location.pathname;
  const idx = path.indexOf('/play/');
  if (idx >= 0) return path.slice(0, idx) + '/backend';
  return '/api/games/' + encodeURIComponent(gameId || 'default') + '/backend';
}

const storage = {
  async get(key) {
    try {
      const val = localStorage.getItem(key);
      if (val !== null) return val;
    } catch {}
    if (window.__omBridgeStorage) {
      try {
        const relayed = await window.__omBridgeStorage.get(key);
        if (relayed !== null && relayed !== undefined) return relayed;
      } catch {}
    }
    return memoryStore.get(key) ?? null;
  },
  async set(key, value) {
    memoryStore.set(key, value);
    try { localStorage.setItem(key, value); } catch {}
    if (window.__omBridgeStorage) {
      try { await window.__omBridgeStorage.set(key, value); } catch {}
    }
  },
  async remove(key) {
    memoryStore.delete(key);
    try { localStorage.removeItem(key); } catch {}
    if (window.__omBridgeStorage) {
      try { await window.__omBridgeStorage.remove(key); } catch {}
    }
  },
};

const SESSION_KEY = `om_fs_token:${location.pathname.split('/play/')[0]}`;

const mockState = {
  user: {
    id: 'mock-player-1',
    email: null,
    nickname: 'MockRunner',
    isAnonymous: true,
    platform: 'web',
    bestScore: 120,
  },
  save: {
    userId: 'mock-player-1',
    slot: 'default',
    revision: 1,
    level: 1,
    coins: 25,
    payload: {},
  },
  leaderboard: [
    { rank: 1, userId: 'mock-ace', nickname: 'CyberAce', score: 88, platform: 'web' },
    { rank: 2, userId: 'mock-player-1', nickname: 'MockRunner', score: 42, platform: 'web' },
  ],
};

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const err = new Error(data.error || data.msg || data.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    err.latest = data.latest;
    throw err;
  }
  return data;
}

class MockDriver {
  constructor() {
    this.activeRun = null;
  }
  async restoreSession(token) {
    if (!token) return null;
    return { user: { ...mockState.user }, save: { ...mockState.save } };
  }
  async signInGuest(nickname) {
    mockState.user = { ...mockState.user, ...(nickname ? { nickname } : {}) };
    return { token: 'mock-jwt', user: { ...mockState.user } };
  }
  async signUp(email, _password, nickname) {
    mockState.user = {
      ...mockState.user,
      email,
      nickname: nickname || email.split('@')[0],
      isAnonymous: false,
    };
    return { token: 'mock-jwt', user: { ...mockState.user } };
  }
  async login(email) {
    mockState.user = { ...mockState.user, email, isAnonymous: false };
    return { token: 'mock-jwt', user: { ...mockState.user } };
  }
  async linkAccount(_token, email, _password, nickname) {
    mockState.user = {
      ...mockState.user,
      email,
      nickname: nickname || mockState.user.nickname,
      isAnonymous: false,
    };
    return { token: 'mock-jwt', user: { ...mockState.user }, upgradedFromGuest: true };
  }
  async exchangePlatformAuth(_code, platform, nickname) {
    mockState.user = {
      ...mockState.user,
      platform: platform || 'wechat',
      nickname: nickname || `${(platform || 'wechat').toUpperCase()}_Mock`,
      isAnonymous: false,
    };
    return { token: 'mock-jwt', user: { ...mockState.user }, exchangedFrom: platform || 'wechat' };
  }
  async logout() {
    return { ok: true };
  }
  async loadSave() {
    return { ...mockState.save };
  }
  async saveProgress(_token, _slot, body) {
    mockState.save = {
      ...mockState.save,
      level: body.level,
      coins: body.coins,
      payload: body.payload,
      revision: mockState.save.revision + 1,
    };
    return { ...mockState.save };
  }
  async startRun() {
    this.activeRun = { runId: 'mock-run-1', seed: 'mockseed', startedAtMs: Date.now() };
    return this.activeRun;
  }
  async submitScore(_token, { score }) {
    mockState.user.bestScore = Math.max(score, mockState.user.bestScore);
    return { accepted: true, rank: 1, bestScore: mockState.user.bestScore };
  }
  async getLeaderboard(_token, board) {
    return {
      boardId: board,
      entries: [...mockState.leaderboard],
      me: mockState.leaderboard[1],
      total: mockState.leaderboard.length,
    };
  }
}

class LocalBackendDriver {
  constructor(config) {
    this.apiBase = detectApiBase(config.gameId);
    this.platform = config.targetPlatform || 'web';
  }
  request(path, method = 'GET', body, token = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetchJson(`${this.apiBase}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  restoreSession(token) {
    return this.request('/auth/session', 'GET', undefined, token);
  }
  signInGuest(nickname) {
    return this.request('/auth/guest', 'POST', { nickname, platform: this.platform });
  }
  signUp(email, password, nickname) {
    return this.request('/auth/signup', 'POST', { email, password, nickname, platform: this.platform });
  }
  login(email, password) {
    return this.request('/auth/login', 'POST', { email, password });
  }
  linkAccount(token, email, password, nickname) {
    return this.request('/auth/link', 'POST', { email, password, nickname }, token);
  }
  exchangePlatformAuth(code, platform, nickname) {
    return this.request('/functions/auth-platform-exchange', 'POST', { code, platform, nickname });
  }
  logout(token) {
    return this.request('/auth/logout', 'POST', {}, token);
  }
  async loadSave(token, slot) {
    const res = await this.request(`/db/save?slot=${encodeURIComponent(slot)}`, 'GET', undefined, token);
    return res.save;
  }
  async saveProgress(token, _slot, body) {
    const res = await this.request('/db/save', 'PUT', body, token);
    return res.save;
  }
  startRun(token) {
    return this.request('/functions/start-game-run', 'POST', {}, token);
  }
  submitScore(token, payload) {
    return this.request('/functions/submit-score-verify', 'POST', payload, token);
  }
  getLeaderboard(token, board, limit) {
    return this.request(`/db/leaderboard?board=${encodeURIComponent(board)}&limit=${limit}`, 'GET', undefined, token);
  }
}

class SupabaseRestDriver {
  constructor(config) {
    this.baseUrl = String(config.projectUrl || '').replace(/\/+$/, '');
    this.anonKey = String(config.anonKey || '');
    this.platform = config.targetPlatform || 'web';
  }
  headers(token) {
    const h = {
      'Content-Type': 'application/json',
      apikey: this.anonKey,
    };
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }
  mapUser(raw, fallbackNickname) {
    if (!raw) return null;
    const meta = raw.user_metadata || {};
    return {
      id: raw.id,
      email: raw.email || null,
      nickname: meta.nickname || (raw.email ? raw.email.split('@')[0] : fallbackNickname || 'Player'),
      isAnonymous: Boolean(raw.is_anonymous),
      platform: this.platform,
      bestScore: 0,
    };
  }
  async restoreSession(token) {
    const userRes = await fetchJson(`${this.baseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: this.headers(token),
    });
    const user = this.mapUser(userRes);
    const save = await this.loadSave(token, 'default').catch(() => null);
    return { user, save };
  }
  async signInGuest(nickname) {
    const data = await fetchJson(`${this.baseUrl}/auth/v1/signup`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ data: { nickname: nickname || 'Guest', is_anonymous: true } }),
    });
    return {
      token: data.access_token || data.session?.access_token,
      user: this.mapUser(data.user || data.session?.user, nickname || 'Guest'),
    };
  }
  async signUp(email, password, nickname) {
    const data = await fetchJson(`${this.baseUrl}/auth/v1/signup`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password, data: { nickname } }),
    });
    return {
      token: data.access_token || data.session?.access_token,
      user: this.mapUser(data.user || data.session?.user, nickname),
    };
  }
  async login(email, password) {
    const data = await fetchJson(`${this.baseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password }),
    });
    return {
      token: data.access_token,
      user: this.mapUser(data.user),
    };
  }
  async linkAccount(token, email, password, nickname) {
    const data = await fetchJson(`${this.baseUrl}/auth/v1/user`, {
      method: 'PUT',
      headers: this.headers(token),
      body: JSON.stringify({ email, password, data: nickname ? { nickname } : undefined }),
    });
    return {
      token,
      user: this.mapUser(data.user || data, nickname),
      upgradedFromGuest: true,
    };
  }
  exchangePlatformAuth(code, platform, nickname) {
    return fetchJson(`${this.baseUrl}/functions/v1/auth-platform-exchange`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ code, platform, nickname }),
    });
  }
  async logout(token) {
    return fetchJson(`${this.baseUrl}/auth/v1/logout`, {
      method: 'POST',
      headers: this.headers(token),
    });
  }
  async loadSave(token, slot) {
    const rows = await fetchJson(
      `${this.baseUrl}/rest/v1/game_saves?slot=eq.${encodeURIComponent(slot)}&select=*`,
      { method: 'GET', headers: this.headers(token) },
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    return {
      userId: row.user_id,
      slot: row.slot,
      revision: row.revision,
      level: row.level,
      coins: row.coins,
      payload: row.payload || {},
      updatedAt: row.updated_at,
    };
  }
  async saveProgress(token, slot, body, userId) {
    const current = await this.loadSave(token, slot);
    if (current && typeof body.expectedRevision === 'number' && body.expectedRevision !== current.revision) {
      const err = new Error('Save revision conflict');
      err.status = 409;
      err.code = 'REVISION_CONFLICT';
      err.latest = current;
      throw err;
    }
    const nextRevision = (current?.revision ?? 0) + 1;
    const rows = await fetchJson(`${this.baseUrl}/rest/v1/game_saves`, {
      method: 'POST',
      headers: {
        ...this.headers(token),
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: JSON.stringify({
        user_id: userId,
        slot,
        revision: nextRevision,
        level: body.level,
        coins: body.coins,
        payload: body.payload,
        updated_at: new Date().toISOString(),
      }),
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row
      ? {
          userId: row.user_id,
          slot: row.slot,
          revision: row.revision,
          level: row.level,
          coins: row.coins,
          payload: row.payload || {},
          updatedAt: row.updated_at,
        }
      : null;
  }
  startRun(token) {
    return fetchJson(`${this.baseUrl}/functions/v1/start-game-run`, {
      method: 'POST',
      headers: this.headers(token),
      body: JSON.stringify({}),
    });
  }
  submitScore(token, payload) {
    return fetchJson(`${this.baseUrl}/functions/v1/submit-score-verify`, {
      method: 'POST',
      headers: this.headers(token),
      body: JSON.stringify(payload),
    });
  }
  async getLeaderboard(token, board, limit) {
    const rows = await fetchJson(
      `${this.baseUrl}/rest/v1/leaderboard_scores?board_id=eq.${encodeURIComponent(board)}&order=score.desc,created_at.asc&limit=${limit}&select=*`,
      { method: 'GET', headers: this.headers(token) },
    );
    const entries = (Array.isArray(rows) ? rows : []).map((row, idx) => ({
      rank: idx + 1,
      id: row.id,
      userId: row.user_id,
      nickname: row.nickname,
      score: row.score,
      platform: row.platform,
      createdAt: row.created_at,
    }));
    return { boardId: board, entries, me: null, total: entries.length };
  }
}

function createDriver(config) {
  if (mockQuery || config.provider === 'none') return new MockDriver();
  if (config.provider === 'supabase' && config.projectUrl && config.anonKey) {
    return new SupabaseRestDriver(config);
  }
  return new LocalBackendDriver(config);
}

class GameBridgeClient {
  constructor() {
    this.token = null;
    this.user = null;
    this.save = null;
    this.activeRun = null;
    this.config = gameBackendConfig;
    this.driver = createDriver(this.config);
  }

  getConfig() {
    return this.config;
  }

  getProvider() {
    if (mockQuery) return 'mock';
    return this.config.provider || 'local';
  }

  isMockMode() {
    return mockQuery;
  }

  isEnabled() {
    return mockQuery || this.config.provider !== 'none';
  }

  async restoreSession() {
    if (!this.isEnabled()) return null;
    const savedToken = mockQuery ? 'mock-jwt' : await storage.get(SESSION_KEY);
    if (!savedToken) return null;
    this.token = savedToken;
    try {
      const data = await this.driver.restoreSession(savedToken);
      if (!data) return null;
      this.user = data.user;
      this.save = data.save ?? null;
      return data;
    } catch {
      this.token = null;
      this.user = null;
      await storage.remove(SESSION_KEY);
      return null;
    }
  }

  async ensureSession(nickname) {
    if (this.user && this.token) return { user: this.user, save: this.save };
    const restored = await this.restoreSession();
    if (restored?.user) return restored;
    if ((this.config.authProviders || ['anonymous']).includes('anonymous')) {
      return this.signInGuest(nickname);
    }
    return null;
  }

  async signInGuest(nickname) {
    const res = await this.driver.signInGuest(nickname);
    this.token = res.token;
    this.user = res.user;
    if (res.token && !mockQuery) await storage.set(SESSION_KEY, res.token);
    await this.loadSave().catch(() => null);
    return res;
  }

  async signUp(email, password, nickname) {
    const res = await this.driver.signUp(email, password, nickname);
    this.token = res.token;
    this.user = res.user;
    if (res.token && !mockQuery) await storage.set(SESSION_KEY, res.token);
    await this.loadSave().catch(() => null);
    return res;
  }

  async login(email, password) {
    const res = await this.driver.login(email, password);
    this.token = res.token;
    this.user = res.user;
    if (res.token && !mockQuery) await storage.set(SESSION_KEY, res.token);
    await this.loadSave().catch(() => null);
    return res;
  }

  signIn(email, password) {
    return this.login(email, password);
  }

  async linkAccount(email, password, nickname) {
    if (!this.token) await this.ensureSession();
    const res = await this.driver.linkAccount(this.token, email, password, nickname);
    this.token = res.token || this.token;
    this.user = res.user;
    if (this.token && !mockQuery) await storage.set(SESSION_KEY, this.token);
    return res;
  }

  async exchangePlatformAuth(code, platform, nickname) {
    const res = await this.driver.exchangePlatformAuth(
      code,
      platform || this.config.targetPlatform || 'wechat',
      nickname,
    );
    this.token = res.token;
    this.user = res.user;
    if (res.token && !mockQuery) await storage.set(SESSION_KEY, res.token);
    await this.loadSave().catch(() => null);
    return res;
  }

  async logout() {
    const prevToken = this.token;
    this.token = null;
    this.user = null;
    this.save = null;
    this.activeRun = null;
    await storage.remove(SESSION_KEY);
    if (!mockQuery && prevToken) {
      await this.driver.logout(prevToken).catch(() => {});
    }
  }

  signOut() {
    return this.logout();
  }

  async loadSave(slot = 'default') {
    if (!this.token) return null;
    const save = await this.driver.loadSave(this.token, slot);
    this.save = save;
    return save;
  }

  async saveProgress(patch, slot = 'default') {
    if (!this.token) await this.ensureSession();
    if (!this.token) return null;
    const body = {
      slot,
      ...(typeof this.save?.revision === 'number' ? { expectedRevision: this.save.revision } : {}),
      level: patch.level ?? this.save?.level ?? 1,
      coins: patch.coins ?? this.save?.coins ?? 0,
      payload: { ...(this.save?.payload || {}), ...(patch.payload || {}) },
    };
    try {
      const saved = await this.driver.saveProgress(this.token, slot, body, this.user?.id);
      this.save = saved;
      return saved;
    } catch (err) {
      if (err.status === 409) {
        const fresh = err.latest || await this.loadSave(slot);
        const retryBody = {
          slot,
          ...(typeof fresh?.revision === 'number' ? { expectedRevision: fresh.revision } : {}),
          level: Math.max(body.level, fresh?.level ?? 1),
          coins: Math.max(body.coins, fresh?.coins ?? 0),
          payload: { ...(fresh?.payload || {}), ...body.payload },
        };
        const retried = await this.driver.saveProgress(this.token, slot, retryBody, this.user?.id);
        this.save = retried;
        return retried;
      }
      throw err;
    }
  }

  async startRun() {
    if (!this.token) await this.ensureSession();
    if (!this.token) return null;
    const run = await this.driver.startRun(this.token);
    this.activeRun = { ...run, startedAtMs: Date.now() };
    return this.activeRun;
  }

  async submitScore(inputOrScore, maybeBoard = 'main') {
    const score = typeof inputOrScore === 'object' && inputOrScore !== null
      ? inputOrScore.score
      : inputOrScore;
    const board = typeof inputOrScore === 'object' && inputOrScore !== null
      ? (inputOrScore.board || 'main')
      : maybeBoard;
    const explicitDuration = typeof inputOrScore === 'object' && inputOrScore !== null
      ? inputOrScore.durationMs
      : undefined;
    const explicitRunId = typeof inputOrScore === 'object' && inputOrScore !== null
      ? inputOrScore.runId
      : undefined;

    if (!this.token) await this.ensureSession();
    if (!this.token) return null;
    if (!explicitRunId && !this.activeRun) await this.startRun();
    const durationMs = explicitDuration ?? Math.max(0, Date.now() - (this.activeRun?.startedAtMs ?? Date.now()));
    const runId = explicitRunId ?? this.activeRun?.runId;
    this.activeRun = null;
    const res = await this.driver.submitScore(this.token, {
      runId,
      score,
      durationMs,
      board,
      platform: this.config.targetPlatform || 'web',
    });
    if (this.user && typeof res.bestScore === 'number') {
      this.user.bestScore = res.bestScore;
    }
    return res;
  }

  submitVerifiedScore(score, board = 'main') {
    return this.submitScore({ score, board });
  }

  async getLeaderboard(board = 'main', limit = 10) {
    return this.driver.getLeaderboard(this.token, board, limit);
  }
}

export const GameBridge = new GameBridgeClient();
window.GameBridge = GameBridge;
