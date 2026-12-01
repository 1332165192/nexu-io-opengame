import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { AmrPilotAuthClient, AmrPilotAuthError, amrPilotAuthFromConfig } from '../../src/auth/amr-pilot-auth.ts';
import { parseConfig } from '../../src/infra/config.ts';

const baseUrl = 'https://amr.example.test';
const serviceToken = 'dummy-service-token-'.repeat(2);
const identity = { actor: 'amr-actor', workspace: 'amr-workspace' };
const grant = { ...identity, id: 'grant-1', token: `amr-grant-${'x'.repeat(43)}`, expires: '9999-01-01T00:00:00Z' };

test('Pilot authorization configuration validates the service token and uses the OpenDesign URL fallback', () => {
  const env = { DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock' };
  assert.equal(amrPilotAuthFromConfig(parseConfig(env)), undefined);
  assert.throws(() => parseConfig({ ...env, OPENGAME_INTERNAL_API_TOKEN: 'short' }), /OPENGAME_INTERNAL_API_TOKEN/);
  const config = parseConfig({ ...env, OPENGAME_INTERNAL_API_TOKEN: serviceToken, OPENDESIGN_API_URL: baseUrl });
  assert.equal(config.AMR_API_INTERNAL_URL, baseUrl);
  assert.ok(amrPilotAuthFromConfig(config));
});

test('Pilot grant issuance and revocation use the AMR contract', async () => {
  const calls: unknown[] = [];
  const auth = new AmrPilotAuthClient({
    baseUrl, serviceToken,
    fetch: async (url, init) => {
      assert.equal(new Headers(init?.headers).get('x-opengame-service-token'), serviceToken);
      assert.equal(init?.redirect, 'error');
      calls.push([String(url), init?.method, JSON.parse(String(init?.body))]);
      return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(grant, { status: 201 });
    },
  });
  assert.deepEqual(await auth.issuePilotGrant(identity), grant);
  await auth.revokePilotGrant(grant);
  assert.deepEqual(calls, [
    [`${baseUrl}/api/internal/pilot/authorizations`, 'POST', identity],
    [`${baseUrl}/api/internal/pilot/authorizations/grant-1`, 'DELETE', { actor: identity.actor }],
  ]);
});

test('Pilot errors report structured failures without exposing tokens from the response', async () => {
  const auth = new AmrPilotAuthClient({
    baseUrl, serviceToken,
    fetch: async () => Response.json({ token: grant.token, error: serviceToken }, { status: 503 }),
  });
  await assert.rejects(auth.issuePilotGrant(identity), error => {
    assert.ok(error instanceof AmrPilotAuthError);
    assert.equal(error.operation, 'issue-grant');
    assert.equal(error.code, 'unexpected_status');
    assert.equal(error.status, 503);
    assert.ok(!error.message.includes(serviceToken) && !error.message.includes(grant.token));
    return true;
  });
});


test('Pilot authorization aborts a timed-out AMR request', async () => {
  const auth = new AmrPilotAuthClient({
    baseUrl, serviceToken, timeoutMs: 10,
    fetch: async (_url, init) => {
      await delay(1_000, undefined, { signal: init?.signal ?? undefined });
      return Response.json(grant, { status: 201 });
    },
  });
  await assert.rejects(auth.issuePilotGrant(identity), {
    name: 'AmrPilotAuthError', operation: 'issue-grant', code: 'request_failed',
  });
});
