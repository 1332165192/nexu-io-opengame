import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDbPool, DEFAULT_PG_STATEMENT_TIMEOUT_MS } from '../../src/db/client.ts';
import { parseConfig } from '../../src/infra/config.ts';

function baseProdCloudEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    APP_PRODUCT: 'opengame',
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_TRACKING_ENV: 'production',
    NODE_ENV: 'production',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://opengame.example.test',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'opengame-cloud',
    SESSION_SECRET: 's'.repeat(32),
    MODEL_GATEWAY_MODE: 'opendesign',
    OPENDESIGN_INTERNAL_API_TOKEN: 't'.repeat(32),
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
    REDIS_URL: 'redis://127.0.0.1:6379',
    APP_TELEMETRY: '0',
    ...overrides,
  };
}

describe('Production cloud startup latch and PG statement_timeout', () => {
  it('accepts a valid hardened production cloud configuration', () => {
    const config = parseConfig(
      baseProdCloudEnv({
        PILOT_URLS: 'https://pilot-1.internal,https://pilot-2.internal',
        PILOT_GRANT_ENCRYPTION_KEY: 'k'.repeat(32),
      }),
    );
    assert.equal(config.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(config.APP_TRACKING_ENV, 'production');
    assert.equal(config.ALLOW_INSECURE_DEV_AUTH, false);
    assert.equal(config.PAT_AUTH_ENABLED, false);
    assert.equal(config.MODEL_GATEWAY_MODE, 'opendesign');
    assert.equal(config.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE, false);
    assert.equal(config.PG_STATEMENT_TIMEOUT_MS, 30_000);
  });

  it('rejects ALLOW_INSECURE_DEV_AUTH=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ ALLOW_INSECURE_DEV_AUTH: 'true' })),
      /INVALID_CONFIG: ALLOW_INSECURE_DEV_AUTH cannot be enabled in production cloud mode\./,
    );
  });

  it('rejects PAT_AUTH_ENABLED=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ PAT_AUTH_ENABLED: 'true' })),
      /INVALID_CONFIG: PAT_AUTH_ENABLED cannot be enabled in production cloud mode\./,
    );
  });

  it('rejects MODEL_GATEWAY_MODE=mock in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ MODEL_GATEWAY_MODE: 'mock' })),
      /INVALID_CONFIG: MODEL_GATEWAY_MODE=mock cannot be used in production cloud mode\./,
    );
  });

  it('rejects APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true' })),
      /INVALID_CONFIG: APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE cannot be enabled in production cloud mode\./,
    );
  });

  it('requires PILOT_GRANT_ENCRYPTION_KEY when PILOT_URLS is configured in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ PILOT_URLS: 'https://pilot.internal' })),
      /INVALID_CONFIG: PILOT_GRANT_ENCRYPTION_KEY is required in production cloud mode when PILOT_URLS is configured\./,
    );

    // Empty/whitespace PILOT_URLS does not require PILOT_GRANT_ENCRYPTION_KEY.
    const noPilot = parseConfig(baseProdCloudEnv({ PILOT_URLS: '   ,  ' }));
    assert.equal(noPilot.PILOT_GRANT_ENCRYPTION_KEY, undefined);
  });

  it('permits controlled test overrides when APP_TRACKING_ENV=test in cloud mode', () => {
    const testCloud = parseConfig({
      APP_PRODUCT: 'opengame',
      APP_DEPLOYMENT_MODE: 'cloud',
      APP_TRACKING_ENV: 'test',
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://test.opengame.example.test',
      AUTH_MODE: 'dev',
      ALLOW_INSECURE_DEV_AUTH: 'true',
      PAT_AUTH_ENABLED: 'true',
      MODEL_GATEWAY_MODE: 'mock',
      APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true',
      PILOT_URLS: 'http://127.0.0.1:9001',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame_test',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });
    assert.equal(testCloud.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(testCloud.ALLOW_INSECURE_DEV_AUTH, true);
    assert.equal(testCloud.PAT_AUTH_ENABLED, true);
    assert.equal(testCloud.MODEL_GATEWAY_MODE, 'mock');
    assert.equal(testCloud.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE, true);
  });

  it('parses PG_STATEMENT_TIMEOUT_MS and wires statement_timeout into createDbPool', async () => {
    assert.equal(DEFAULT_PG_STATEMENT_TIMEOUT_MS, 30_000);
    assert.equal(parseConfig(baseProdCloudEnv()).PG_STATEMENT_TIMEOUT_MS, 30_000);
    assert.equal(parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: '' })).PG_STATEMENT_TIMEOUT_MS, 30_000);
    assert.equal(parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: '0' })).PG_STATEMENT_TIMEOUT_MS, 0);
    assert.equal(parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: '45000' })).PG_STATEMENT_TIMEOUT_MS, 45_000);

    for (const invalid of ['-1', '999', '1.5', 'not-a-number']) {
      assert.throws(() => parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: invalid })), /INVALID_CONFIG/, invalid);
    }

    const connectionString = 'postgres://postgres:postgres@127.0.0.1:5432/opengame';
    const defaultPool = createDbPool({ connectionString });
    const customPool = createDbPool({ connectionString, statementTimeoutMs: 12_000 });
    const disabledPool = createDbPool({ connectionString, statementTimeoutMs: 0 });
    try {
      assert.equal(defaultPool.options.statement_timeout, 30_000);
      assert.equal(customPool.options.statement_timeout, 12_000);
      assert.equal(disabledPool.options.statement_timeout, 0);
    } finally {
      await Promise.all([defaultPool.end(), customPool.end(), disabledPool.end()]);
    }
  });
});
