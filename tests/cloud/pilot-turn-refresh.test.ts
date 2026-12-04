import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InMemoryAuthStore, createAuthRoutes } from '../../src/auth/index.ts';
import { REFRESH_REUSE_GRACE_SEC } from '../../src/auth/oauth21.ts';
import {
  PILOT_TURN_GRANT_TTL_SEC,
  isPilotTurnGrantLive,
  issuePilotTurnTokens,
  refreshPilotTurnTokens,
} from '../../src/auth/pilot-turn-grants.ts';
import {
  DEFAULT_PILOT_TURN_TOKEN_TTL_SEC,
  signPilotTurnRefreshToken,
  verifyPilotTurnRefreshToken,
  verifyPilotTurnToken,
  type PilotTurnClaims,
} from '../../src/auth/pilot-turn-token.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { parseConfig } from '../../src/infra/config.ts';

const SECRET = '0'.repeat(32);
const PILOT_CLIENT_ID = 'amr-pilot';
const PILOT_CLIENT_SECRET = 'p'.repeat(40);
const CLAIMS: PilotTurnClaims = {
  workspaceId: '0f0c3b8e-1d2a-4c5b-9e7f-1234567890ab',
  userId: '7a6b5c4d-3e2f-4a1b-8c9d-abcdef012345',
  gameId: 'game-1',
  chatId: 'chat-1',
  turnId: 'og-turn:chat-1:req-1',
};

const active = async () => true;

async function invalidGrant(promise: Promise<unknown>, reason: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof CloudError);
    assert.equal(error.status, 400);
    assert.match(error.message, /^invalid_grant: /);
    assert.match(error.message, reason);
    return true;
  });
}

/** Moves the last rotation of the turn's grant back in time, past the reuse grace window. */
function ageRotation(store: InMemoryAuthStore, seconds: number): void {
  const grant = store.pilotTurnGrants.get(CLAIMS.turnId)!;
  grant.rotatedAt = new Date(Date.now() - seconds * 1000);
}

describe('Pilot turn token refresh (OPEND-6188)', () => {
  it('issues a 15-minute access token and a refresh token of the first generation', async () => {
    const store = new InMemoryAuthStore();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    assert.equal(tokens.expiresIn, DEFAULT_PILOT_TURN_TOKEN_TTL_SEC);
    assert.equal(DEFAULT_PILOT_TURN_TOKEN_TTL_SEC, 15 * 60);
    assert.deepEqual(verifyPilotTurnToken(tokens.accessToken, SECRET), CLAIMS);
    const refresh = verifyPilotTurnRefreshToken(tokens.refreshToken, SECRET);
    assert.equal(refresh?.generation, 0);
    const grant = store.pilotTurnGrants.get(CLAIMS.turnId)!;
    assert.notEqual(grant.refreshNonceHash, refresh?.nonce, 'only a hash of the nonce is stored');
    assert.ok(Math.abs(grant.expiresAt.getTime() - (Date.now() + PILOT_TURN_GRANT_TTL_SEC * 1000)) < 5_000);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);
    assert.equal(await isPilotTurnGrantLive(store, { ...CLAIMS, gameId: 'game-2' }), false);
  });

  it('rotates the refresh token on every refresh while the turn runs', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    assert.deepEqual(verifyPilotTurnToken(second.accessToken, SECRET), CLAIMS);
    assert.equal(verifyPilotTurnRefreshToken(second.refreshToken, SECRET)?.generation, 1);
    const third = await refreshPilotTurnTokens(store, SECRET, second.refreshToken, active);
    assert.equal(verifyPilotTurnRefreshToken(third.refreshToken, SECRET)?.generation, 2);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);
  });

  it('refuses an earlier refresh token right after a rotation without revoking the turn', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, first.refreshToken, active), /already used/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true, 'a concurrent refresh is not theft');
    await refreshPilotTurnTokens(store, SECRET, second.refreshToken, active);
  });

  it('revokes the whole turn when an earlier refresh token comes back after the grace window', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    ageRotation(store, REFRESH_REUSE_GRACE_SEC + 1);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, first.refreshToken, active), /already used/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, second.refreshToken, active), /invalid or expired/);
  });

  it('revokes the turn when a token two generations old comes back, even inside the grace window', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    await refreshPilotTurnTokens(store, SECRET, second.refreshToken, active);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, first.refreshToken, active), /already used/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);
  });

  it('refuses to refresh and revokes the grant once the turn is no longer running', async () => {
    const store = new InMemoryAuthStore();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const checked: PilotTurnClaims[] = [];
    await invalidGrant(
      refreshPilotTurnTokens(store, SECRET, tokens.refreshToken, async claims => {
        checked.push(claims);
        return false;
      }),
      /turn has ended/,
    );
    assert.deepEqual(checked, [CLAIMS]);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);
  });

  it('refuses forged, foreign, expired and revoked refresh tokens', async () => {
    const store = new InMemoryAuthStore();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const refresh = verifyPilotTurnRefreshToken(tokens.refreshToken, SECRET)!;
    const forged = signPilotTurnRefreshToken(refresh, '1'.repeat(32));
    const unknownTurn = signPilotTurnRefreshToken({ ...refresh, turnId: 'og-turn:chat-1:req-2' }, SECRET);
    const otherGame = signPilotTurnRefreshToken({ ...refresh, gameId: 'game-2' }, SECRET);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, forged, active), /invalid/);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, 'og_ptr_garbage', active), /invalid/);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, unknownTurn, active), /invalid or expired/);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, otherGame, active), /invalid or expired/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);

    store.pilotTurnGrants.get(CLAIMS.turnId)!.expiresAt = new Date(Date.now() - 1000);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, tokens.refreshToken, active), /invalid or expired/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);

    const revoked = new InMemoryAuthStore();
    const issued = await issuePilotTurnTokens(revoked, SECRET, CLAIMS);
    await revoked.revokePilotTurnGrant(CLAIMS.turnId);
    await invalidGrant(refreshPilotTurnTokens(revoked, SECRET, issued.refreshToken, active), /invalid or expired/);
    await assert.rejects(issuePilotTurnTokens(revoked, SECRET, CLAIMS), /revoked/);
  });
});

function routeConfig(overrides: Record<string, string> = {}) {
  return parseConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    APP_PUBLIC_ORIGIN: 'https://game.example.test',
    AUTH_MODE: 'oidc',
    SESSION_SECRET: SECRET,
    OIDC_ISSUER: 'https://amr-api.example.test/api/auth',
    OIDC_CLIENT_ID: 'opengame-cloud',
    MODEL_GATEWAY_MODE: 'mock',
    // External Agent OAuth is off; Pilot's client still refreshes.
    MCP_OAUTH_MODE: 'delegated',
    PILOT_OAUTH_CLIENT_ID: PILOT_CLIENT_ID,
    PILOT_OAUTH_CLIENT_SECRET: PILOT_CLIENT_SECRET,
    ...overrides,
  });
}

function basic(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
}

describe('POST /oauth/token for the Pilot client (OPEND-6188)', () => {
  async function setup() {
    const store = new InMemoryAuthStore();
    const app = createAuthRoutes({ config: routeConfig(), store, isPilotTurnActive: active });
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
      app.request('https://game.example.test/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
        body: new URLSearchParams(body).toString(),
      });
    return { store, tokens, post };
  }

  it('returns a new token pair to Pilot authenticated with HTTP Basic', async () => {
    const { tokens, post } = await setup();
    const res = await post(
      { grant_type: 'refresh_token', refresh_token: tokens.refreshToken },
      { Authorization: basic(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET) },
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.token_type, 'Bearer');
    assert.equal(body.expires_in, 15 * 60);
    assert.deepEqual(verifyPilotTurnToken(body.access_token as string, SECRET), CLAIMS);
    assert.equal(verifyPilotTurnRefreshToken(body.refresh_token as string, SECRET)?.generation, 1);
  });

  it('accepts client credentials in the form body', async () => {
    const { tokens, post } = await setup();
    const res = await post({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: PILOT_CLIENT_ID,
      client_secret: PILOT_CLIENT_SECRET,
    });
    assert.equal(res.status, 200);
  });

  it('rejects a wrong client secret, another grant type and a used refresh token', async () => {
    const { tokens, post } = await setup();
    let res = await post(
      { grant_type: 'refresh_token', refresh_token: tokens.refreshToken },
      { Authorization: basic(PILOT_CLIENT_ID, 'q'.repeat(40)) },
    );
    assert.equal(res.status, 401);
    assert.equal(((await res.json()) as { error: string }).error, 'invalid_client');

    res = await post(
      { grant_type: 'authorization_code', code: 'x' },
      { Authorization: basic(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET) },
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, 'unsupported_grant_type');

    const auth = { Authorization: basic(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET) };
    assert.equal((await post({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, auth)).status, 200);
    res = await post({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, auth);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, 'invalid_grant');
  });

  it('leaves other clients to the external Agent OAuth mode', async () => {
    const { tokens, post } = await setup();
    const res = await post({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: 'someone-else' });
    assert.equal(res.status, 404);
  });

  it('requires the Pilot client ID and secret together', () => {
    assert.throws(() => routeConfig({ PILOT_OAUTH_CLIENT_SECRET: '' }), /PILOT_OAUTH_CLIENT_ID and PILOT_OAUTH_CLIENT_SECRET/);
    assert.throws(() => routeConfig({ PILOT_OAUTH_CLIENT_SECRET: 'too-short' }), /PILOT_OAUTH_CLIENT_SECRET/);
  });
});
