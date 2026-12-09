import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDbPool, DEFAULT_PG_STATEMENT_TIMEOUT_MS } from '../../src/db/client.ts';
import { createMigrationPool } from '../../src/db/migrate.ts';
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
        APP_GAME_ARCHIVE_IMPORT_ENABLED: 'false',
        PILOT_URLS: 'https://pilot-1.internal,https://pilot-2.internal',
        PILOT_GRANT_ENCRYPTION_KEY: 'k'.repeat(32),
        PILOT_OAUTH_CLIENT_ID: 'pilot-cloud-client',
        PILOT_OAUTH_CLIENT_SECRET: 'p'.repeat(32),
      }),
    );
    assert.equal(config.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(config.APP_TRACKING_ENV, 'production');
    assert.equal(config.AUTH_MODE, 'oidc');
    assert.equal(config.ALLOW_INSECURE_DEV_AUTH, false);
    assert.equal(config.PAT_AUTH_ENABLED, false);
    assert.equal(config.MODEL_GATEWAY_MODE, 'opendesign');
    assert.equal(config.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE, false);
    assert.equal(config.APP_GAME_ARCHIVE_IMPORT_ENABLED, false);
    assert.equal(config.PILOT_GRANT_ENCRYPTION_KEY, 'k'.repeat(32));
    assert.equal(config.PILOT_OAUTH_CLIENT_SECRET, 'p'.repeat(32));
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

  it('rejects AUTH_MODE=dev in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ AUTH_MODE: 'dev' })),
      /INVALID_CONFIG: AUTH_MODE must be oidc in production cloud mode\./,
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

  it('rejects APP_GAME_ARCHIVE_IMPORT_ENABLED=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true' })),
      /INVALID_CONFIG: APP_GAME_ARCHIVE_IMPORT_ENABLED cannot be enabled in production cloud mode\./,
    );
  });

  it('requires PILOT_GRANT_ENCRYPTION_KEY and PILOT_OAUTH_CLIENT_SECRET when PILOT_URLS is configured in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ PILOT_URLS: 'https://pilot.internal' })),
      /INVALID_CONFIG: PILOT_GRANT_ENCRYPTION_KEY is required in production cloud mode when PILOT_URLS is configured\./,
    );

    assert.throws(
      () =>
        parseConfig(
          baseProdCloudEnv({
            PILOT_URLS: 'https://pilot.internal',
            PILOT_GRANT_ENCRYPTION_KEY: 'k'.repeat(32),
          }),
        ),
      /INVALID_CONFIG: PILOT_OAUTH_CLIENT_SECRET is required in production cloud mode when PILOT_URLS is configured\./,
    );

    // Empty/whitespace PILOT_URLS does not require Pilot secrets.
    const noPilot = parseConfig(baseProdCloudEnv({ PILOT_URLS: '   ,  ' }));
    assert.equal(noPilot.PILOT_GRANT_ENCRYPTION_KEY, undefined);
    assert.equal(noPilot.PILOT_OAUTH_CLIENT_SECRET, undefined);
  });

  it('fails closed when NODE_ENV=production in cloud mode and APP_TRACKING_ENV is unset, empty, prod, or unknown', () => {
    for (const trackingEnv of [undefined, '', 'prod', 'unknown']) {
      assert.throws(
        () => parseConfig(baseProdCloudEnv({ APP_TRACKING_ENV: trackingEnv, MODEL_GATEWAY_MODE: 'mock' })),
        /INVALID_CONFIG: MODEL_GATEWAY_MODE=mock cannot be used in production cloud mode\./,
        `expected latch for APP_TRACKING_ENV=${String(trackingEnv)}`,
      );
      assert.throws(
        () => parseConfig(baseProdCloudEnv({ APP_TRACKING_ENV: trackingEnv, AUTH_MODE: 'dev' })),
        /INVALID_CONFIG: AUTH_MODE must be oidc in production cloud mode\./,
        `expected AUTH_MODE latch for APP_TRACKING_ENV=${String(trackingEnv)}`,
      );
    }

    // APP_TRACKING_ENV=prod or production also activates the latch regardless of NODE_ENV.
    for (const trackingEnv of ['production', 'prod']) {
      assert.throws(
        () =>
          parseConfig(
            baseProdCloudEnv({
              NODE_ENV: 'development',
              APP_TRACKING_ENV: trackingEnv,
              APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true',
            }),
          ),
        /INVALID_CONFIG: APP_GAME_ARCHIVE_IMPORT_ENABLED cannot be enabled in production cloud mode\./,
        `expected latch for NODE_ENV=development with APP_TRACKING_ENV=${trackingEnv}`,
      );
    }
  });

  it('permits controlled non-prod overrides when APP_TRACKING_ENV is in the non-prod allowlist even with NODE_ENV=production', () => {
    for (const trackingEnv of ['test', 'development']) {
      const nonProdCloud = parseConfig({
        APP_PRODUCT: 'opengame',
        APP_DEPLOYMENT_MODE: 'cloud',
        APP_TRACKING_ENV: trackingEnv,
        NODE_ENV: 'production',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: `https://${trackingEnv}.opengame.example.test`,
        AUTH_MODE: 'dev',
        ALLOW_INSECURE_DEV_AUTH: 'true',
        PAT_AUTH_ENABLED: 'true',
        MODEL_GATEWAY_MODE: 'mock',
        APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true',
        APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true',
        PILOT_URLS: 'http://127.0.0.1:9001',
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame_test',
        REDIS_URL: 'redis://127.0.0.1:6379',
      });
      assert.equal(nonProdCloud.APP_DEPLOYMENT_MODE, 'cloud', trackingEnv);
      assert.equal(nonProdCloud.AUTH_MODE, 'dev', trackingEnv);
      assert.equal(nonProdCloud.ALLOW_INSECURE_DEV_AUTH, true, trackingEnv);
      assert.equal(nonProdCloud.PAT_AUTH_ENABLED, true, trackingEnv);
      assert.equal(nonProdCloud.MODEL_GATEWAY_MODE, 'mock', trackingEnv);
      assert.equal(nonProdCloud.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE, true, trackingEnv);
      assert.equal(nonProdCloud.APP_GAME_ARCHIVE_IMPORT_ENABLED, true, trackingEnv);
    }

    // staging/preview are also exempted from the cloud latch (passing through to Tracking v2's strict 3-state check).
    for (const trackingEnv of ['staging', 'preview']) {
      assert.throws(
        () =>
          parseConfig({
            APP_PRODUCT: 'opengame',
            APP_DEPLOYMENT_MODE: 'cloud',
            APP_TRACKING_ENV: trackingEnv,
            NODE_ENV: 'production',
            WORKER_ROLE: 'api',
            APP_PUBLIC_ORIGIN: `https://${trackingEnv}.opengame.example.test`,
            AUTH_MODE: 'dev',
            ALLOW_INSECURE_DEV_AUTH: 'true',
            PAT_AUTH_ENABLED: 'true',
            MODEL_GATEWAY_MODE: 'mock',
            APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true',
            APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true',
            PILOT_URLS: 'http://127.0.0.1:9001',
            DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame_test',
            REDIS_URL: 'redis://127.0.0.1:6379',
          }),
        /INVALID_CONFIG: Unregistered APP_TRACKING_ENV/,
        trackingEnv,
      );
    }
  });

  it('parses PG_STATEMENT_TIMEOUT_MS, wires statement_timeout into createDbPool, and exempts migration pools by default', async () => {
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
    const migrationPool = createMigrationPool({ connectionString });
    const customMigrationPool = createMigrationPool({ connectionString, statementTimeoutMs: 120_000 });
    try {
      assert.equal(defaultPool.options.statement_timeout, 30_000);
      assert.equal(customPool.options.statement_timeout, 12_000);
      assert.equal(disabledPool.options.statement_timeout, 0);
      assert.equal(migrationPool.options.statement_timeout, 0);
      assert.equal(customMigrationPool.options.statement_timeout, 120_000);
    } finally {
      await Promise.all([
        defaultPool.end(),
        customPool.end(),
        disabledPool.end(),
        migrationPool.end(),
        customMigrationPool.end(),
      ]);
    }
  });
});
