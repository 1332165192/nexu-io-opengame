import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import {
  CLOUD_V2_CLIENT_EVENTS,
  createCloudTracking,
  isCloudBrowserEventAllowed,
} from '../../src/cloud-tracking.ts';
import { WorkUsableMilestoneService } from '../../src/services/work-usable-milestones.ts';
import {
  COLD_ARCHIVE_TTL_DAYS,
  LocalFsColdArchiveBackend,
  StoragePortColdArchiveBackend,
  TurnColdArchiveService,
  redactColdArchiveText,
} from '../../src/services/turn-cold-archive.ts';
import {
  enrichTurnArchiveRecordsForLabeling,
  runOfflineTurnLabelingBatch,
  selectTurnForLabeling,
} from '../../src/services/turn-labeler.ts';
import type { TurnColdArchiveRecord } from '../../src/services/turn-cold-archive.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import {
  trackingTurnRuns,
  workFeedback,
  workUsableMilestones,
} from '../../src/db/schema/tracking-v2.ts';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import {
  DEFAULT_TURN_RUNS_RETENTION_MS,
  reconcileLostCloudTasks,
  resolveTurnLostTimeoutMs,
} from '../../src/services/tracking-reconciliation.ts';
import { exportInternalPrincipalsDimension } from '../../src/services/tracking-dimensions.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { gameFileRoutes, publicPreviewRoutes } from '../../src/routes/games/publication.ts';
import { GameWebPublishService } from '../../src/services/game-web-publish.ts';
import type { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import type { GamePublication, GamePublicationStore } from '../../src/services/game-publication-store.ts';
import type { GameProjectReadPort } from '../../src/services/game-ports.ts';
import { createApiApp, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  AmrIdentityClient,
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  createAuthRoutes,
  createBrowserSession,
  oneTapChallengeCookieName,
} from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import type { Database } from '../../src/db/client.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import {
  InternalPrincipalsMatcher,
  deterministicV2EventId,
  exportV2SchemaSnapshot,
} from '../../tracking/v2/index.ts';
import { detectBreakingSchemaChanges } from '../../scripts/check-tracking-v2.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';
import { externalGameTools } from '../../shared/external-game-mcp.ts';
import { PublishApprovals, LocalPublishApprovalStore } from '../../shared/publish-approval.ts';
import { normalizeToolName } from '../../tracking/v2/contract.ts';

interface CapturedPosthogEvent {
  event: string;
  uuid: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

function createPosthogCapture() {
  const events: CapturedPosthogEvent[] = [];
  const fetchFn: typeof fetch = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: CapturedPosthogEvent[] };
    events.push(...(parsed.batch ?? []));
    return Response.json({ status: 1 });
  };
  return { events, fetchFn };
}

const TEST_RUN_ID = '44444444-4444-4444-8444-444444444444';

function baseTestEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    APP_TRACKING_ENABLED: '1',
    APP_POSTHOG_TOKEN: 'phc_test_v2_token',
    APP_POSTHOG_HOST: 'https://us.i.posthog.com',
    APP_TRACKING_ENV: 'test',
    APP_TRACKING_TEST_RUN_ID: TEST_RUN_ID,
    ...overrides,
  };
}

describe('OpenDesign Tracking v2 — Environment Leak Gates & Config Safety', () => {
  it('fails closed in NODE_ENV=production when APP_TRACKING_ENV is missing, and defaults off in local dev', () => {
    const prodMissing = createCloudTracking('1.0.0', {
      NODE_ENV: 'production',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_prod_key',
    });
    assert.equal(prodMissing.isEnabled(), false);

    const localDefault = createCloudTracking('1.0.0', {
      NODE_ENV: 'development',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_dev_key',
    });
    assert.equal(localDefault.isEnabled(), false);
  });

  it('alerts and disables on unregistered APP_TRACKING_ENV (e.g. staging)', () => {
    const alerts: string[] = [];
    const handle = createCloudTracking(
      '1.0.0',
      baseTestEnv({ APP_TRACKING_ENV: 'staging' }),
      { onUnregisteredEnv: (raw) => alerts.push(raw) },
    );
    assert.equal(handle.isEnabled(), false);
    assert.deepEqual(alerts, ['staging']);
  });

  it('rejects prod/non-prod API key mismatch and malformed APP_POSTHOG_HOST', () => {
    const mismatched = createCloudTracking(
      '1.0.0',
      baseTestEnv({
        APP_TRACKING_ENV: 'production',
        APP_TRACKING_PROD_API_KEY: 'same_key',
        APP_TRACKING_NONPROD_API_KEY: 'same_key',
      }),
    );
    assert.equal(mismatched.isEnabled(), false);

    // Active API key must match environment (prod cannot use non-prod key, non-prod cannot use prod key)
    const prodUsingNonProdKey = createCloudTracking(
      '1.0.0',
      baseTestEnv({
        APP_TRACKING_ENV: 'production',
        APP_POSTHOG_TOKEN: 'phc_nonprod_key',
        APP_TRACKING_PROD_API_KEY: 'phc_prod_key',
        APP_TRACKING_NONPROD_API_KEY: 'phc_nonprod_key',
      }),
    );
    assert.equal(prodUsingNonProdKey.isEnabled(), false);

    const testUsingProdKey = createCloudTracking(
      '1.0.0',
      baseTestEnv({
        APP_TRACKING_ENV: 'test',
        APP_POSTHOG_TOKEN: 'phc_prod_key',
        APP_TRACKING_PROD_API_KEY: 'phc_prod_key',
        APP_TRACKING_NONPROD_API_KEY: 'phc_nonprod_key',
      }),
    );
    assert.equal(testUsingProdKey.isEnabled(), false);

    const badHost = createCloudTracking(
      '1.0.0',
      baseTestEnv({ APP_POSTHOG_HOST: 'http://evil.example.com/ingest' }),
    );
    assert.equal(badHost.isEnabled(), false);
  });

  it('enforces production hostname allowlist and aggregates unknown hosts in daily summary', async () => {
    const capture = createPosthogCapture();
    const handle = createCloudTracking(
      '1.2.3',
      {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_prod_valid_key',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'production',
        APP_COMMIT: 'abcdef1',
      },
      {
        posthogFetch: capture.fetchFn,
        prodHostAllowlist: ['app.open-design.ai', 'open-design.ai'],
      },
    );
    assert.equal(handle.isEnabled(), true);
    assert.equal(handle.env(), 'production');

    const deviceId = randomUUID();
    const visitId = randomUUID();
    const packet = {
      event_name: 'page_viewed',
      event_id: randomUUID(),
      occurred_at: new Date().toISOString(),
      visit_id: visitId,
      properties: { page: 'explore' },
    };

    // Unlisted preview/rogue host must be dropped in production
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [packet] },
        { host: 'pr-123.preview.vercel.app', userAgent: 'Mozilla/5.0' },
      ),
      0,
    );
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [packet] },
        { host: 'pr-123.preview.vercel.app', userAgent: 'Mozilla/5.0' },
      ),
      0,
    );

    // Allowlisted production host succeeds and NEVER carries test_run_id
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [packet] },
        { host: 'app.open-design.ai', userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' },
      ),
      1,
    );

    const summary = handle.flushUnknownHostSummary();
    assert.equal(summary.hosts['pr-123.preview.vercel.app'], 2);
    assert.equal(Object.values(summary.hosts).reduce((a, b) => a + b, 0), 2);

    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.env, 'production');
    assert.equal(capture.events[0]!.properties.test_run_id, undefined);
    assert.equal(capture.events[0]!.properties.app_commit, 'abcdef1');
  });

  it('exposes protocol: v2 in browserConfig and rejects all legacy v1 event names in cloud allowlist', () => {
    const handle = createCloudTracking('2.0.0', baseTestEnv());
    const cfg = handle.browserConfig();
    assert.equal(cfg.protocol, 'v2');
    assert.equal(cfg.env, 'test');
    assert.equal(cfg.testRunId, TEST_RUN_ID);
    assert.equal(cfg.surface, 'cloud_web');

    assert.deepEqual(
      [...CLOUD_V2_CLIENT_EVENTS].sort(),
      ['element_clicked', 'element_viewed', 'page_viewed', 'search_finished', 'work_load_finished'],
    );
    assert.equal(isCloudBrowserEventAllowed({ event_name: 'page_viewed' }), true);
    assert.equal(isCloudBrowserEventAllowed({ event: 'page_view' }), false);
    assert.equal(isCloudBrowserEventAllowed({ event: 'ui_click' }), false);
    assert.equal(isCloudBrowserEventAllowed({ event: 'onetap_prompt_attempt' }), false);
    assert.equal(isCloudBrowserEventAllowed({ event: 'web_sign_in_result' }), false);
  });

  it('rejects legacy v1 api/account_sign_in_result/ui_click packets via browser batch under pure v2 direct replacement', async () => {
    const capture = createPosthogCapture();
    const tracker = createCloudTracking(
      '1.6.0',
      baseTestEnv({
        APP_PRODUCT: 'opengame',
      }),
      {
        posthogFetch: capture.fetchFn,
        serviceEntrypoint: 'api',
      },
    );

    assert.equal(
      tracker.acceptBrowserBatch({
        events: [
          {
            event_id: randomUUID(),
            event_name: 'ui_click',
            entrypoint: 'api',
            occurred_at: new Date().toISOString(),
            properties: { page_name: 'home', area: 'workspace', element: 'new_creation' },
          },
          {
            event_id: randomUUID(),
            event_name: 'account_sign_in_result',
            entrypoint: 'api',
            occurred_at: new Date().toISOString(),
            properties: {
              attempt_id: randomUUID(),
              outcome: 'success',
              connector_version: 'web-oidc',
              resumed: false,
              duration_ms: 1,
            },
          },
        ],
      }),
      0,
    );

    await tracker.flush({ timeoutMs: 2000 });
    await tracker.shutdown({ timeoutMs: 1000 });
    assert.equal(capture.events.length, 0);
  });
});

describe('OpenDesign Tracking v2 — Client Batch Ingestion, Privacy & Enrichment', () => {
  it('accepts all 5 v2 client events with common envelope, bot/geo/internal enrichment, and PII query redaction', async () => {
    const capture = createPosthogCapture();
    const internalMatcher = new InternalPrincipalsMatcher([
      { principalType: 'email_domain', principalId: 'powerformer.com' },
      { principalType: 'account', principalId: 'acct_staff_1' },
    ]);
    const handle = createCloudTracking('2.1.0', baseTestEnv(), {
      posthogFetch: capture.fetchFn,
      internalPrincipals: internalMatcher,
    });

    const deviceId = randomUUID();
    const visitId = randomUUID();
    const searchId = randomUUID();
    const loadId = randomUUID();

    const accepted = handle.acceptBrowserBatch(
      {
        device_id: deviceId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            studio: 'game',
            work_type: 'game',
            visit_id: visitId,
            locale: 'zh-CN',
            timezone: 'Asia/Shanghai',
            utc_offset_minutes: 480,
            properties: { page: 'explore', scene: 'gallery', referrer_kind: 'x', utm_source: 'launch', load_ms: 420 },
          },
          {
            event_name: 'element_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            properties: {
              page: 'explore',
              area: 'onetap_prompt',
              element: 'prompt',
              hook_id: 'onetap_prompt',
              entry_id: 'entry_1',
            },
          },
          {
            event_name: 'element_clicked',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            properties: {
              page: 'explore',
              area: 'onetap_prompt',
              element: 'dismiss',
              option_value: 'close_button',
              hook_id: 'onetap_prompt',
              entry_id: 'entry_1',
            },
          },
          {
            event_name: 'search_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            properties: {
              search_id: searchId,
              search_scope: 'work',
              query_text: `reach alice@example.com at https://evil.test/x ${['sk', 'live', '1234567890123456'].join('_')}`,
              result_count: 5,
              duration_ms: 88,
            },
          },
          {
            event_name: 'work_load_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            trace_id: loadId,
            studio: 'game',
            work_type: 'game',
            properties: {
              load_id: loadId,
              work_id: 'work_game_1',
              load_scene: 'share_page',
              share_id: 'share_slug_1',
              is_owner_view: false,
              outcome: 'success',
              duration_ms: 910,
            },
          },
        ],
      },
      {
        accountId: 'acct_staff_1',
        externalWorkspaceId: 'ws_ext_team_9',
        workspaceType: 'team',
        email: 'dev@powerformer.com',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        headers: { 'cf-ipcountry': 'US', 'cf-region-code': 'CA' },
        host: 'app.open-design.ai',
      },
    );

    assert.equal(accepted, 5);
    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 5);

    const byName = new Map(capture.events.map((e) => [e.event, e]));
    const pv = byName.get('page_viewed')!.properties;
    assert.equal(pv.product, 'opendesign');
    assert.equal(pv.schema_version, 2);
    assert.equal(pv.emitter, 'client');
    assert.equal(pv.env, 'test');
    assert.equal(pv.test_run_id, TEST_RUN_ID);
    assert.equal(pv.account_id, 'acct_staff_1');
    assert.equal(pv.workspace_id, 'ws_ext_team_9');
    assert.equal(pv.workspace_type, 'team');
    assert.equal(pv.distinct_id, 'acct_staff_1');
    assert.equal(pv.is_internal, true);
    assert.equal(pv.is_bot, false);
    assert.equal(pv.country, 'US');
    assert.equal(pv.region, 'CA');
    assert.equal(pv.device_type, 'desktop');
    assert.equal(pv.os, 'macos');
    assert.equal(pv.browser, 'chrome');
    assert.equal(pv.$geoip_disable, true);

    const search = byName.get('search_finished')!.properties;
    assert.equal(typeof search.query_text, 'string');
    assert.doesNotMatch(String(search.query_text), /alice@example\.com|https:\/\/evil\.test|sk_live_/);
  });

  it('rejects legacy events, privacy violations, spoofed identity keys, DNT, and work_load_finished outcome=lost', async () => {
    const capture = createPosthogCapture();
    const drops: string[] = [];
    const handle = createCloudTracking('2.1.0', baseTestEnv(), {
      posthogFetch: capture.fetchFn,
      onDroppedEvent: (reason) => drops.push(reason),
    });

    const deviceId = randomUUID();
    const visitId = randomUUID();

    // DNT drops entire batch
    assert.equal(
      handle.acceptBrowserBatch(
        {
          device_id: deviceId,
          events: [{ event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home' } }],
        },
        { doNotTrack: true },
      ),
      0,
    );

    // Malicious/invalid/legacy packets all rejected fail-closed
    const badBatch = [
      { event: 'ui_click', visit_id: visitId, properties: { page_name: 'studio', area: 'header', element: 'x' } },
      { event_name: 'page_viewed', visit_id: visitId, prompt: 'user secret', properties: { page: 'home' } },
      { event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home', email: 'a@b.com' } },
      { event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home', unknown_extra: 'x' } },
      { event_name: 'page_viewed', visit_id: visitId, app_user_id: 'usr_victim', properties: { page: 'home' } },
      { event_name: 'page_viewed', visit_id: visitId, account_id: 'usr_victim', properties: { page: 'home' } },
      {
        event_name: 'work_load_finished',
        visit_id: visitId,
        properties: {
          load_id: randomUUID(),
          work_id: 'work_1',
          load_scene: 'gallery',
          is_owner_view: false,
          outcome: 'success',
          duration_ms: 100,
        }, // Missing required trace_id
      },
      {
        event_name: 'page_viewed',
        visit_id: visitId,
        page: 'home',
        sneaky_flat_extra: 'should_fail_closed',
      },
      {
        event_name: 'work_load_finished',
        visit_id: visitId,
        trace_id: randomUUID(),
        properties: {
          load_id: randomUUID(),
          work_id: 'work_1',
          load_scene: 'gallery',
          is_owner_view: false,
          outcome: 'lost',
          duration_ms: 100,
        },
      },
      {
        event_name: 'work_load_finished',
        visit_id: visitId,
        trace_id: randomUUID(),
        properties: {
          load_id: randomUUID(),
          work_id: 'work_1',
          load_scene: 'share_page',
          // Missing share_id & is_owner_view
          outcome: 'success',
          duration_ms: 100,
        },
      },
    ];

    assert.equal(handle.acceptBrowserBatch({ device_id: deviceId, events: badBatch }), 0);

    // Crawler UA sets is_bot=true cleanly
    assert.equal(
      handle.acceptBrowserBatch(
        {
          device_id: deviceId,
          events: [{ event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home' } }],
        },
        { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      ),
      1,
    );

    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.is_bot, true);
    assert.ok(drops.includes('non_v2_client_event'));
    assert.ok(drops.includes('forbidden_property_key'));
    assert.ok(drops.includes('client_spoofed_identity_key'));
  });
});

describe('OpenDesign Tracking v2 — All 8 Server Events, Strict Nulls, Arrays & Dedup', () => {
  it('emits all 8 OpenDesign server v2 events with strict null client fields, preserved array<enum>, and deterministic dedup', async () => {
    const capture = createPosthogCapture();
    const handle = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });

    const actor = {
      accountId: 'acct_creator_1',
      workspaceId: 'ws_ext_personal_1',
      workspaceType: 'personal' as const,
      studio: 'game' as const,
      workType: 'game' as const,
      surface: 'cloud_web' as const,
    };

    const workId = 'work_01';
    const chatId = 'chat_01';
    const turnId = 'turn_01';
    const toolCallId = 'tc_01';
    const genId = 'gen_01';
    const exportId = 'exp_01';
    const shareId = 'share_01';
    const subId = 'sub_01';

    assert.equal(
      handle.trackWorkCreated(actor, { work_id: workId, create_mode: 'brief', caller: 'user', chat_id: chatId }),
      true,
    );
    // Duplicate work_created with same work_id deduplicates
    assert.equal(
      handle.trackWorkCreated(actor, { work_id: workId, create_mode: 'brief', caller: 'user', chat_id: chatId }),
      false,
    );

    assert.equal(
      handle.trackWorkUsableReached(actor, {
        work_id: workId,
        usable_seq: 1,
        since_created_ms: 12_500,
        verification: 'playtest_passed',
        has_manual_edit: false,
        chat_id: chatId,
        turn_id: turnId,
      }),
      true,
    );

    assert.equal(
      handle.trackTurnFinished(actor, {
        turn_id: turnId,
        chat_id: chatId,
        work_id: workId,
        turn_index: 1,
        is_work_usable_before_turn: false,
        outcome: 'success',
        duration_ms: 4200,
        first_output_ms: 650,
        is_work_modified: true,
        is_usable_after_turn: true,
        tool_call_count: 2,
        tool_failure_count: 0,
        tool_sequence: ['opendesign_init', 'playtest_verify'],
        attachment_count: 2,
        attachment_kinds: ['file', 'runtime_errors'],
        model_id: 'claude-sonnet-4-5',
        input_tokens: 1500,
        output_tokens: 800,
        cached_input_tokens: 400,
        is_context_compacted: false,
      }),
      true,
    );

    assert.equal(
      handle.trackToolCallFinished(
        { ...actor, surface: 'external_mcp' },
        {
          tool_call_id: toolCallId,
          tool_name: 'opendesign_verify',
          caller: 'external_client',
          client_app: 'cursor',
          work_id: workId,
          outcome: 'success',
          duration_ms: 320,
          is_internal_probe: false,
        },
      ),
      true,
    );

    assert.equal(
      handle.trackGenerationFinished(actor, {
        generation_id: genId,
        modality: 'image',
        model_id: 'seedream-5.5',
        model_provider: 'seedream',
        billing_route: 'platform',
        caller: 'own_agent',
        work_id: workId,
        chat_id: chatId,
        turn_id: turnId,
        outcome: 'success',
        duration_ms: 2100,
        queue_ms: 180,
        attempt_no: 1,
      }),
      true,
    );

    assert.equal(
      handle.trackExportFinished(
        { ...actor, studio: 'motion', workType: 'motion' },
        {
          export_id: exportId,
          work_id: workId,
          format: 'mp4',
          caller: 'user',
          outcome: 'success',
          duration_ms: 8800,
          attempt_no: 1,
          has_manual_edit: true,
        },
      ),
      true,
    );

    assert.equal(
      handle.trackShareCreated(actor, {
        share_id: shareId,
        work_id: workId,
        share_target: 'cloud_link',
        caller: 'user',
        is_regenerated: false,
      }),
      true,
    );

    assert.equal(
      handle.trackFeedbackSubmitted(actor, {
        submission_id: subId,
        feedback_id: 'fb_01',
        feedback_scene: 'turn',
        action: 'rate',
        rating: 'negative',
        reason_tags: ['game_controls_broken', 'incomplete_result'],
        has_note: true,
        work_id: workId,
        chat_id: chatId,
        turn_id: turnId,
      }),
      true,
    );

    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 8);

    const byName = new Map(capture.events.map((e) => [e.event, e]));
    for (const evt of capture.events) {
      assert.equal(evt.properties.product, 'opendesign');
      assert.equal(evt.properties.schema_version, 2);
      assert.equal(evt.properties.emitter, 'server');
      assert.equal(evt.properties.is_bot, false);
      assert.equal(evt.properties.device_id, null);
      assert.equal(evt.properties.visit_id, null);
      assert.equal(evt.properties.country, null);
      assert.equal(evt.properties.region, null);
      assert.equal(evt.properties.device_type, null);
      assert.equal(evt.properties.$geoip_disable, true);
    }

    assert.equal(byName.get('work_created')!.uuid, deterministicV2EventId('work_created', workId));
    assert.deepEqual(byName.get('turn_finished')!.properties.tool_sequence, ['opendesign_init', 'playtest_verify']);
    assert.deepEqual(byName.get('turn_finished')!.properties.attachment_kinds, ['file', 'runtime_errors']);
    assert.deepEqual(byName.get('feedback_submitted')!.properties.reason_tags, [
      'game_controls_broken',
      'incomplete_result',
    ]);
    assert.equal(byName.get('feedback_submitted')!.properties.note, undefined);
  });
});

describe('OpenDesign Tracking v2 — Milestones, P1 Cold Archive, Offline Labeling & CI Schema Lock', () => {
  it('WorkUsableMilestoneService sequences usable_seq monotonically, deduplicates retries, and tracks manual edits', async () => {
    const svc = new WorkUsableMilestoneService(null);
    const createdAt = new Date('2026-12-01T10:00:00.000Z');
    await svc.recordWorkCreated({
      workId: 'work_m1',
      workType: 'motion',
      studio: 'motion',
      authorAccountId: 'acct_1',
      workspaceId: 'ws_1',
      createMode: 'brief',
      createdAt,
    });

    const first = await svc.recordUsableReached({
      workId: 'work_m1',
      workType: 'motion',
      dedupKey: 'export:exp_1',
      verification: 'export_completed',
      now: new Date('2026-12-01T10:01:00.000Z'),
    });
    assert.equal(first.inserted, true);
    assert.equal(first.usableSeq, 1);
    assert.equal(first.sinceCreatedMs, 60_000);
    assert.equal(await svc.isWorkUsable('work_m1'), true);

    // Retry with same dedupKey does NOT increment usableSeq
    const dup = await svc.recordUsableReached({
      workId: 'work_m1',
      workType: 'motion',
      dedupKey: 'export:exp_1',
      verification: 'export_completed',
      now: new Date('2026-12-01T10:01:30.000Z'),
    });
    assert.equal(dup.inserted, false);
    assert.equal(dup.usableSeq, 1);

    await svc.markManualEdit('work_m1');

    const second = await svc.recordUsableReached({
      workId: 'work_m1',
      workType: 'motion',
      dedupKey: 'export:exp_2',
      verification: 'export_completed',
      hasManualEdit: true,
      now: new Date('2026-12-01T10:05:00.000Z'),
    });
    assert.equal(second.inserted, true);
    assert.equal(second.usableSeq, 2);
  });

  it('P1 reconcileLostCloudTasks reconciles stale turns, generations, and exports idempotently', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const now = new Date('2026-12-08T12:00:00.000Z');
    const startedAt = new Date('2026-12-08T09:00:00.000Z');

    let turnSettled = false;
    let genSettled = false;
    let expSettled = false;

    const staleTurnRow = {
      turnId: 'turn_stuck_1',
      chatId: 'chat_stuck_1',
      workId: 'work_stuck_1',
      accountId: 'acct_stuck_1',
      workspaceId: 'ws_ext_stuck_1',
      workspaceType: 'personal',
      studio: 'game',
      workType: 'game',
      turnIndex: 2,
      isWorkUsableBeforeTurn: false,
      modelId: 'claude-sonnet-4-5',
      attachmentCount: 0,
      attachmentKindsJson: null,
      startedAt,
      state: 'running',
    };
    const staleGenRow = {
      id: 'gen_stuck_1',
      workspaceId: 'local_ws_1',
      projectId: 'work_stuck_1',
      type: 'media_generate',
      status: 'running',
      createdAt: startedAt,
      startedAt,
      inputPayload: {
        modality: 'image',
        model: 'seedream-5.5',
        modelProvider: 'seedream',
        billingRoute: 'platform',
        caller: 'user',
        userId: 'acct_stuck_1',
        externalWorkspaceId: 'ws_ext_stuck_1',
        workspaceType: 'personal',
        attemptNo: 1,
      },
    };
    const staleExpRow = {
      id: 'exp_stuck_1',
      workspaceId: 'local_ws_1',
      projectId: 'work_stuck_2',
      type: 'export_render',
      status: 'running',
      createdAt: startedAt,
      startedAt,
      inputPayload: {
        format: 'mp4',
        caller: 'user',
        userId: 'acct_stuck_1',
        externalWorkspaceId: 'ws_ext_stuck_1',
        workspaceType: 'personal',
        attemptNo: 1,
      },
    };

    let updateCall = 0;
    let prunedOnce = false;
    const capturedWhereSql: Array<{ sql: string; params: unknown[] }> = [];
    const capturedDeleteWhereSql: Array<{ sql: string; params: unknown[] }> = [];
    const pgDialect = new PgDialect();
    const fakeDb = {
      update() {
        const idx = updateCall++;
        return {
          set() {
            return {
              where(expr: SQL) {
                capturedWhereSql.push(pgDialect.sqlToQuery(expr));
                return {
                  async returning() {
                    if (idx === 0) {
                      if (turnSettled) return [];
                      turnSettled = true;
                      return [staleTurnRow];
                    }
                    if (idx === 1) {
                      if (genSettled) return [];
                      genSettled = true;
                      return [staleGenRow];
                    }
                    if (idx === 2) {
                      if (expSettled) return [];
                      expSettled = true;
                      return [staleExpRow];
                    }
                    return [];
                  },
                };
              },
            };
          },
        };
      },
      delete() {
        return {
          where(expr: SQL) {
            capturedDeleteWhereSql.push(pgDialect.sqlToQuery(expr));
            return {
              async returning() {
                if (prunedOnce) return [];
                prunedOnce = true;
                return [{ turnId: 'turn_expired_1' }, { turnId: 'turn_expired_2' }];
              },
            };
          },
        };
      },
      select() {
        return {
          from() {
            return {
              where() {
                const rows = [
                  { id: 'local_ws_1', externalWorkspaceId: 'ws_ext_stuck_1', workspaceType: 'personal' },
                ];
                return Object.assign(Promise.resolve(rows), {
                  limit() {
                    return Promise.resolve(rows);
                  },
                });
              },
            };
          },
        };
      },
    } as unknown as Database;

    // Verify cutoff scales strictly above configured PILOT_TURN_TIMEOUT_MINUTES (up to 24h).
    assert.equal(resolveTurnLostTimeoutMs(60), 90 * 60_000);
    assert.equal(resolveTurnLostTimeoutMs(24 * 60), (24 * 60 + 15) * 60_000);

    const configuredTurnTimeoutMs = resolveTurnLostTimeoutMs(24 * 60);
    const firstPass = await reconcileLostCloudTasks({
      db: fakeDb,
      cloudTracking: tracking,
      turnLostTimeoutMs: configuredTurnTimeoutMs,
      now,
    });
    assert.deepEqual(firstPass, { turnsLost: 1, generationsLost: 1, exportsLost: 1, turnsPruned: 2 });

    // Verify 30-day retention pruning targets only terminal settled/lost rows older than TTL.
    const deleteWhere = capturedDeleteWhereSql[0]!;
    assert.match(deleteWhere.sql, /"status" in \(\$1, \$2\)/i);
    assert.match(deleteWhere.sql, /"settled_at" < \$3/);
    const expectedRetentionIso = new Date(now.getTime() - DEFAULT_TURN_RUNS_RETENTION_MS).toISOString();
    assert.ok(
      deleteWhere.params.some((p) => (p instanceof Date ? p.toISOString() : String(p)) === expectedRetentionIso),
      'turn run retention DELETE must bind the 30-day settled_at cutoff',
    );

    // Verify the generated WHERE SQL enforces heartbeat_at cutoff AND skips live agent_turns leases.
    const turnWhere = capturedWhereSql[0]!;
    assert.match(turnWhere.sql, /"status" = \$1/);
    assert.match(turnWhere.sql, /"heartbeat_at" < \$2/);
    assert.match(turnWhere.sql, /NOT EXISTS\s*\(/i);
    assert.match(turnWhere.sql, /FROM agent_turns AS at/i);
    assert.match(turnWhere.sql, /at\.chat_id = tracking_turn_runs\.chat_id/i);
    assert.match(turnWhere.sql, /at\.holder IS NOT NULL/i);
    const expectedTurnCutoffIso = new Date(now.getTime() - configuredTurnTimeoutMs).toISOString();
    assert.ok(
      turnWhere.params.some((p) => (p instanceof Date ? p.toISOString() : String(p)) === expectedTurnCutoffIso),
      'turn reconciliation WHERE clause must bind the configured turnLostTimeoutMs cutoff',
    );

    // Second pass after rows transitioned -> 0 additional emissions and 0 pruned rows
    updateCall = 0;
    const secondPass = await reconcileLostCloudTasks({
      db: fakeDb,
      cloudTracking: tracking,
      turnLostTimeoutMs: configuredTurnTimeoutMs,
      now,
    });
    assert.deepEqual(secondPass, { turnsLost: 0, generationsLost: 0, exportsLost: 0, turnsPruned: 0 });

    // Verify env-backed internal_principals dimension export (no DB table required).
    const principalsRows = exportInternalPrincipalsDimension(
      {
        APP_TRACKING_INTERNAL_ACCOUNTS: 'acct_staff_1',
        APP_TRACKING_INTERNAL_DEVICES: 'DEV-UUID-1',
        APP_TRACKING_INTERNAL_EMAIL_DOMAINS: '@refly.ai, powerformer.net',
      },
      now,
    );
    assert.deepEqual(
      principalsRows.map((r) => [r.principal_type, r.principal_id]),
      [
        ['account', 'acct_staff_1'],
        ['device', 'dev-uuid-1'],
        ['email_domain', 'powerformer.net'],
        ['email_domain', 'refly.ai'],
      ],
    );

    // Re-emitting a duplicate `lost` for the same turn is still deduplicated by deterministic lost event_id.
    const dupLostAccepted = tracking.trackTurnFinished(
      {
        accountId: staleTurnRow.accountId,
        workspaceId: staleTurnRow.workspaceId,
        workspaceType: 'personal',
        studio: 'game',
        workType: 'game',
        surface: 'cloud_web',
        traceId: randomUUID(),
      },
      {
        turn_id: staleTurnRow.turnId,
        chat_id: staleTurnRow.chatId,
        work_id: staleTurnRow.workId,
        turn_index: staleTurnRow.turnIndex,
        outcome: 'lost',
        is_work_modified: false,
        is_usable_after_turn: false,
        is_work_usable_before_turn: false,
        duration_ms: 1000,
        tool_call_count: 0,
        tool_failure_count: 0,
        attachment_count: 0,
      },
    );
    assert.equal(dupLostAccepted, false, 'duplicate lost emission for the same turn_id must stay deduplicated');

    // Regression: if the same turn subsequently finishes cleanly, its real terminal settlement
    // MUST survive (distinct deterministic event_id from reconciled `lost`).
    const realSettlementAccepted = tracking.trackTurnFinished(
      {
        accountId: staleTurnRow.accountId,
        workspaceId: staleTurnRow.workspaceId,
        workspaceType: 'personal',
        studio: 'game',
        workType: 'game',
        surface: 'cloud_web',
        traceId: randomUUID(),
      },
      {
        turn_id: staleTurnRow.turnId,
        chat_id: staleTurnRow.chatId,
        work_id: staleTurnRow.workId,
        turn_index: staleTurnRow.turnIndex,
        outcome: 'success',
        is_work_modified: true,
        is_usable_after_turn: true,
        is_work_usable_before_turn: false,
        duration_ms: 5_000,
        model_id: 'claude-sonnet-4-5',
        tool_call_count: 2,
        tool_failure_count: 0,
        tool_sequence: ['file_write', 'opendesign_verify'],
        attachment_count: 0,
      },
    );
    assert.equal(realSettlementAccepted, true, 'real turn completion after a lost reconciliation must not be dropped');

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 4);
    const lostEvents = capture.events.filter((e) => e.properties.outcome === 'lost');
    const successTurn = capture.events.find(
      (e) => e.event === 'turn_finished' && e.properties.outcome === 'success',
    );
    const lostTurn = capture.events.find(
      (e) => e.event === 'turn_finished' && e.properties.outcome === 'lost',
    );
    assert.equal(lostEvents.length, 3);
    assert.deepEqual(
      lostEvents.map((e) => e.event).sort(),
      ['export_finished', 'generation_finished', 'turn_finished'],
    );
    for (const evt of lostEvents) {
      assert.equal(evt.properties.failure_category, undefined);
      assert.equal(evt.properties.failure_code, undefined);
    }
    assert.ok(lostTurn && successTurn);
    assert.equal(lostTurn.uuid, deterministicV2EventId('turn_finished', staleTurnRow.turnId, 'lost'));
    assert.equal(successTurn.uuid, deterministicV2EventId('turn_finished', staleTurnRow.turnId));
    assert.notEqual(lostTurn.uuid, successTurn.uuid);
  });

  it('TurnColdArchiveService respects disabled flag, redacts PII, prunes 30-day TTL, and runs stratified offline labeling', async () => {
    const disabledArchive = new TurnColdArchiveService({ enabled: false });
    assert.equal(
      await disabledArchive.writeTurnRecord({
        turnId: 't0',
        chatId: 'c0',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: new Date().toISOString(),
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: [],
        attachmentKinds: [],
        userText: 'secret',
      }),
      null,
    );

    const redacted = redactColdArchiveText(
      `Contact me at dev@example.com or https://secret.site/tok ${['sk', 'live', 'abcdefghijklmnop'].join('_')} 192.168.1.5 +1-415-555-1234`,
    );
    assert.doesNotMatch(redacted, /dev@example\.com|secret\.site|sk_live_|192\.168\.1\.5|415-555-1234/);

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'od-cold-archive-'));
    try {
      const backend = new LocalFsColdArchiveBackend(tmpDir);
      const archive = new TurnColdArchiveService({ enabled: true, backend });
      const oldOccurredAt = '2026-10-01T00:00:00.000Z';
      const recentOccurredAt = '2026-12-07T08:00:00.000Z';

      await archive.writeTurnRecord({
        turnId: 'turn_expired',
        chatId: 'chat_old',
        workId: 'work_old',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: oldOccurredAt,
        accountId: 'acct_1',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a puzzle game',
      });

      const failedRec = await archive.writeTurnRecord({
        turnId: 'turn_err_1',
        chatId: 'chat_1',
        workId: 'work_1',
        workType: 'game',
        studio: 'game',
        turnIndex: 2,
        occurredAt: recentOccurredAt,
        accountId: 'acct_1',
        workspaceType: 'personal',
        outcome: 'failure',
        failureStage: 'tool',
        failureCode: 'tool_execution_failed',
        failureCategory: 'product',
        isWorkModified: false,
        isUsableAfterTurn: false,
        isWorkUsableBeforeTurn: true,
        toolSequence: ['opendesign_edit'],
        toolCalls: [
          {
            toolName: 'opendesign_edit',
            status: 'failed',
            inputText: 'edit by bob@company.com',
            outputText: `error ${['sk', 'live', '1234567890123456'].join('_')}`,
          },
        ],
        attachmentKinds: ['runtime_errors'],
        userText: 'Fix broken jump bug, email bob@company.com',
      });
      assert.ok(failedRec);
      assert.doesNotMatch(failedRec.redacted_user_intent, /bob@company\.com/);
      // Cold archive MUST be strictly anonymous: no account_id/workspace_id, only irreversible anon_session_key
      const serializedRecord = JSON.stringify(failedRec);
      assert.equal('account_id' in failedRec, false);
      assert.equal('workspace_id' in failedRec, false);
      assert.doesNotMatch(serializedRecord, /acct_1|bob@company\.com|sk_live_/);
      assert.match(failedRec.anon_session_key, /^anon_[0-9a-f]{32}$/);
      assert.equal(failedRec.redacted_tool_calls?.length, 1);
      assert.equal(failedRec.redacted_tool_calls?.[0]?.tool_name, 'opendesign_edit');

      // Verify S3/Object-storage StoragePortColdArchiveBackend round-trip + prune
      const s3Objects = new Map<string, Buffer>();
      const s3Backend = new StoragePortColdArchiveBackend({
        async putObject(key, body) {
          if (typeof body === 'string') {
            s3Objects.set(key, Buffer.from(body, 'utf8'));
          } else if (body instanceof Uint8Array) {
            s3Objects.set(key, Buffer.from(body));
          } else {
            throw new Error('Unexpected stream body in test');
          }
        },
        async getObjectBuffer(key) {
          const found = s3Objects.get(key);
          if (!found) throw new Error('NoSuchKey');
          return found;
        },
        async deleteObject(key) {
          s3Objects.delete(key);
        },
        async listKeys(prefix) {
          return [...s3Objects.keys()].filter((k) => k.startsWith(prefix));
        },
      });
      const s3Archive = new TurnColdArchiveService({ enabled: true, backend: s3Backend, salt: 'test-salt' });
      await s3Archive.writeTurnRecord({
        turnId: 'turn_s3_1',
        chatId: 'chat_s3',
        workType: 'motion',
        studio: 'motion',
        turnIndex: 1,
        occurredAt: recentOccurredAt,
        accountId: 'acct_secret_s3',
        workspaceType: 'team',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: [],
        attachmentKinds: [],
      });
      const s3Read = await s3Archive.readRecordsForDate('2026-12-07');
      assert.equal(s3Read.length, 1);
      assert.doesNotMatch(JSON.stringify(s3Read[0]), /acct_secret_s3/);
      assert.equal(await s3Archive.pruneExpired(new Date('2027-02-01T00:00:00.000Z')), 1);

      // Prune records older than 30 days
      const pruneNow = new Date(Date.parse(oldOccurredAt) + (COLD_ARCHIVE_TTL_DAYS + 2) * 86_400_000);
      const deleted = await archive.pruneExpired(pruneNow);
      assert.equal(deleted, 1);

      const remaining = await archive.readRecordsForDate('2026-12-07');
      assert.equal(remaining.length, 1);

      const capture = createPosthogCapture();
      const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
      const batchRes = await runOfflineTurnLabelingBatch({
        records: remaining,
        cloudTracking: tracking,
        labelVersion: 'v2.0',
        successSampleRate: 0.1,
      });
      assert.equal(batchRes.selected, 1);
      assert.equal(batchRes.emitted, 1);

      await tracking.shutdown({ timeoutMs: 2000 });
      assert.equal(capture.events.length, 1);
      const labeled = capture.events[0]!;
      assert.equal(labeled.event, 'turn_labeled');
      assert.equal(labeled.timestamp, recentOccurredAt);
      assert.equal(labeled.properties.emitter, 'offline');
      assert.equal(labeled.properties.account_id, null);
      assert.equal(labeled.properties.workspace_id, null);
      assert.equal(labeled.properties.workspace_type, 'personal');
      assert.match(String(labeled.properties.distinct_id), /^anon_[0-9a-f]{32}$/);
      assert.equal(labeled.properties.sample_reason, 'error_forced');
      assert.equal(labeled.properties.sample_weight, 1);
      assert.equal(labeled.properties.is_correction, true);
      assert.equal(labeled.properties.correction_kind, 'not_working');
      assert.equal(labeled.properties.failure_type, 'tool_error');
      assert.equal(labeled.properties.device_id, null);
      assert.equal(labeled.properties.is_bot, false);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('CI Schema-Lock gate catches breaking removals/tightening (including validation constraints & event flags) and permits version-bumped evolution', () => {
    const baseline = exportV2SchemaSnapshot();
    // Snapshot must serialize validation constraints for runtime-enforced fields.
    assert.equal(baseline.events.search_finished!.fields.query_text!.maxLength, 100);
    assert.equal(baseline.events.search_finished!.fields.query_text!.allowFreeText, true);
    assert.equal(baseline.events.page_viewed!.requireTraceId, false);
    assert.equal(baseline.events.page_viewed!.priority, 'P0');

    const broken = structuredClone(baseline);
    delete broken.events.turn_finished!.fields.tool_sequence;
    broken.events.page_viewed!.fields.page!.enumValues = broken.events.page_viewed!.fields.page!.enumValues!.filter(
      (v) => v !== 'share',
    );
    broken.events.work_created!.fields.template_id!.required = true;
    broken.events.search_finished!.fields.query_text!.maxLength = 10;
    broken.events.search_finished!.fields.query_text!.allowFreeText = false;
    broken.common.account_id!.pattern = '^acct_[0-9]+$';
    broken.events.feedback_submitted!.fields.score!.min = 5;
    broken.events.feedback_submitted!.fields.score!.max = 8;
    broken.events.feedback_submitted!.fields.reason_tags!.maxItems = 1;
    broken.events.page_viewed!.requireTraceId = true;
    broken.events.page_viewed!.priority = 'P1';

    const failed = detectBreakingSchemaChanges(baseline, broken);
    assert.equal(failed.ok, false);
    assert.ok(failed.violations.some((v) => v.includes('removed field events.turn_finished.tool_sequence')));
    assert.ok(failed.violations.some((v) => v.includes('removed enum value "share"')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.work_created.template_id required')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.search_finished.query_text maxLength')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.search_finished.query_text allowFreeText')));
    assert.ok(failed.violations.some((v) => v.includes('tightened/changed common.account_id pattern')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.feedback_submitted.score min')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.feedback_submitted.score max')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.feedback_submitted.reason_tags maxItems')));
    assert.ok(failed.violations.some((v) => v.includes('tightened page_viewed requireTraceId')));
    assert.ok(failed.violations.some((v) => v.includes('changed priority of page_viewed')));

    const bumped = { ...broken, schemaVersion: baseline.schemaVersion + 1 };
    assert.equal(detectBreakingSchemaChanges(baseline, bumped).ok, true);
  });
});

describe('OpenDesign Tracking v2 — HTTP Endpoints (/feedback, /internal/tracking, share __od_track)', () => {
  it('POST /motion-api/feedback emits feedback_submitted without note and /internal/tracking enforces internal token', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const INTERNAL_TOKEN = 'secret-internal-token-123';
    const capture = createPosthogCapture();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_fb_1',
      appUserId: 'acct_fb_1',
      email: 'creator@example.test',
      displayName: 'Creator',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_fb_1',
      workspaceName: 'Personal',
      role: 'owner',
    });
    const session = await createBrowserSession(store, {
      userId: projected.user.id,
      workspaceId: projected.workspace.id,
    });
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const insertedFeedbackRows: Array<Record<string, unknown>> = [];
    const fakeFeedbackDb = {
      insert() {
        return {
          values(row: Record<string, unknown>) {
            insertedFeedbackRows.push(row);
            return {
              onConflictDoUpdate() {
                return Promise.resolve();
              },
            };
          },
        };
      },
    } as unknown as Database;

    const { app, cloudTracking } = createApiApp({
      config,
      db: fakeFeedbackDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: store,
      authCache: cache,
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const fbRes = await app.request('/motion-api/feedback', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
      },
      body: JSON.stringify({
        feedbackScene: 'export',
        action: 'rate',
        rating: 'positive',
        score: 9,
        reasonTags: ['great_quality'],
        note: 'Super sharp export — my email is private@secret.test',
        exportId: 'exp_fb_1',
        workId: 'work_fb_1',
        studio: 'motion',
        workType: 'motion',
      }),
    });
    assert.equal(fbRes.status, 201);
    const fbJson = (await fbRes.json()) as { ok: boolean; submissionId: string; feedbackId: string };
    assert.equal(fbJson.ok, true);
    assert.ok(fbJson.submissionId);
    assert.ok(fbJson.feedbackId);

    // Internal tracking endpoints fail closed without valid token
    const unauthDim = await app.request('/internal/tracking/dimensions/contract-enums');
    assert.equal(unauthDim.status, 401);
    const badTokenDim = await app.request('/internal/tracking/dimensions/contract-enums', {
      headers: { 'x-internal-token': 'wrong-token' },
    });
    assert.equal(badTokenDim.status, 401);
    const okDim = await app.request('/internal/tracking/dimensions/contract-enums', {
      headers: { 'x-internal-token': INTERNAL_TOKEN },
    });
    assert.equal(okDim.status, 200);
    const dimBody = (await okDim.json()) as { rows: Array<{ enum_group: string; enum_value: string }> };
    assert.ok(dimBody.rows.length > 50);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    const fbEvt = capture.events[0]!;
    assert.equal(fbEvt.event, 'feedback_submitted');
    assert.equal(fbEvt.properties.has_note, true);
    assert.equal(fbEvt.properties.score, 9);
    assert.equal(fbEvt.properties.export_id, 'exp_fb_1');
    assert.doesNotMatch(JSON.stringify(fbEvt), /private@secret\.test|Super sharp export/);
    assert.equal(insertedFeedbackRows.length, 1);
    assert.equal(insertedFeedbackRows[0]?.note, 'Super sharp export — my email is private@secret.test');
  });

  it('publicPreviewRoutes injects deterministic v2 share script and server-stamps /share/.../__od_track', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const shareOrigin = 'https://share.open-design.ai';
    const appOrigin = 'https://app.open-design.ai';
    const slug = randomUUID();
    const rawHtml = Buffer.from('<!doctype html><html><body><a data-od-share-cta href="https://app.open-design.ai/">Remix</a></body></html>');

    const routes = publicPreviewRoutes(
      'game',
      {
        origin: shareOrigin,
        async readShare(_s, name) {
          assert.equal(name, 'index.html');
          return rawHtml;
        },
        async getShareTrackingMeta(s) {
          return s === slug ? { workId: 'work_shared_42', ownerId: 'owner_1' } : null;
        },
      },
      appOrigin,
      { cloudTracking },
    );
    const app = new Hono();
    app.route('/share/game', routes);

    const htmlRes1 = await app.request(`${shareOrigin}/share/game/${slug}/index.html`);
    const htmlRes2 = await app.request(`${shareOrigin}/share/game/${slug}/index.html`);
    assert.equal(htmlRes1.status, 200);
    const text1 = await htmlRes1.text();
    const text2 = await htmlRes2.text();
    assert.equal(text1, text2, 'Share HTML with injected v2 snippet must remain byte-for-byte deterministic');
    assert.match(text1, /data-od-tracking-v2="1"/);
    assert.match(text1, /__od_track/);
    assert.match(text1, /pkt\.trace_id=traceId/);

    // Track endpoint stamps authoritative share_id & work_id even if client attempts to spoof them
    const devId = randomUUID();
    const visId = randomUUID();
    const loadId = randomUUID();
    const trackRes = await app.request(`${shareOrigin}/share/game/${slug}/__od_track`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0',
        'cf-ipcountry': 'JP',
      },
      body: JSON.stringify({
        device_id: devId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: {
              page: 'studio', // should be overwritten to 'share'
              share_id: 'spoofed_share', // should be overwritten to slug
              work_id: 'spoofed_work', // should be overwritten to work_shared_42
              is_owner_view: true, // should be overwritten to false
              referrer_kind: 'wechat',
            },
          },
          {
            event_name: 'work_load_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            trace_id: loadId,
            properties: {
              load_id: loadId,
              work_id: 'spoofed_work',
              load_scene: 'gallery',
              share_id: 'spoofed_share',
              is_owner_view: true,
              outcome: 'success',
              duration_ms: 410,
            },
          },
          {
            // Non-share event must be ignored
            event_name: 'search_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: { search_id: randomUUID(), search_scope: 'work', query_text: 'x', result_count: 1, duration_ms: 1 },
          },
        ],
      }),
    });
    assert.equal(trackRes.status, 202);
    const trackJson = (await trackRes.json()) as { acceptedCount: number };
    assert.equal(trackJson.acceptedCount, 2);

    // DNT header suppresses beacon
    const dntRes = await app.request(`${shareOrigin}/share/game/${slug}/__od_track`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', dnt: '1' },
      body: JSON.stringify({
        device_id: devId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: { page: 'share' },
          },
        ],
      }),
    });
    assert.equal(dntRes.status, 202);
    assert.equal(((await dntRes.json()) as { acceptedCount: number }).acceptedCount, 0);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 2);
    const pvEvent = capture.events.find((e) => e.event === 'page_viewed')!;
    const loadEvent = capture.events.find((e) => e.event === 'work_load_finished')!;
    assert.equal(pvEvent.properties.page, 'share');
    assert.equal(pvEvent.properties.share_id, slug);
    assert.equal(pvEvent.properties.work_id, 'work_shared_42');
    assert.equal(pvEvent.properties.is_owner_view, false);
    assert.equal(pvEvent.properties.country, 'JP');
    assert.equal(loadEvent.properties.load_scene, 'share_page');
    assert.equal(loadEvent.properties.share_id, slug);
    assert.equal(loadEvent.properties.work_id, 'work_shared_42');
    assert.equal(loadEvent.properties.trace_id, loadId);

    // Production reverse proxy: x-forwarded-host allowlists share.open-design.ai even when internal request URL is 127.0.0.1
    const prodCapture = createPosthogCapture();
    const prodTracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_prod_key_share',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'production',
      },
      { posthogFetch: prodCapture.fetchFn, prodHostAllowlist: ['share.open-design.ai'] },
    );
    const prodRoutes = publicPreviewRoutes(
      'game',
      {
        origin: shareOrigin,
        async readShare() {
          return rawHtml;
        },
        async getShareTrackingMeta(s) {
          return s === slug ? { workId: 'work_shared_42', ownerId: 'owner_1' } : null;
        },
      },
      appOrigin,
      { cloudTracking: prodTracking },
    );
    const prodApp = new Hono();
    prodApp.route('/share/game', prodRoutes);
    const proxyRes = await prodApp.request(`http://127.0.0.1:8787/share/game/${slug}/__od_track`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-host': 'share.open-design.ai',
        'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0',
      },
      body: JSON.stringify({
        device_id: devId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: { page: 'share' },
          },
        ],
      }),
    });
    assert.equal(proxyRes.status, 202);
    assert.equal(((await proxyRes.json()) as { acceptedCount: number }).acceptedCount, 1);
    await prodTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(prodCapture.events.length, 1);

    // Rate limiting on /:slug/__od_track rejects over-budget IP and per-slug traffic with 429 BEFORE DB lookup.
    const rlCapture = createPosthogCapture();
    const rlTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: rlCapture.fetchFn });
    let metaLookups = 0;
    const rlRoutes = publicPreviewRoutes(
      'game',
      {
        origin: shareOrigin,
        async readShare() {
          return rawHtml;
        },
        async getShareTrackingMeta(s) {
          metaLookups += 1;
          return s === slug ? { workId: 'work_shared_42', ownerId: 'owner_1' } : null;
        },
      },
      appOrigin,
      {
        cloudTracking: rlTracking,
        rateLimiter: new WindowedRateLimiter(),
        trustProxyHops: 1,
        shareTrackLimits: { perIpPerMin: 2, perSlugPerMin: 3, globalPerMin: 10 },
      },
    );
    const rlApp = new Hono();
    rlApp.route('/share/game', rlRoutes);
    const sendBeacon = (clientIp: string) =>
      rlApp.request(`${shareOrigin}/share/game/${slug}/__od_track`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': clientIp,
          'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0',
        },
        body: JSON.stringify({
          device_id: devId,
          events: [
            {
              event_name: 'page_viewed',
              event_id: randomUUID(),
              occurred_at: new Date().toISOString(),
              visit_id: visId,
              properties: { page: 'share' },
            },
          ],
        }),
      });

    // IP 1: 2 requests succeed, 3rd hits per-IP 429 without calling getShareTrackingMeta
    assert.equal((await sendBeacon('203.0.113.10')).status, 202);
    assert.equal((await sendBeacon('203.0.113.10')).status, 202);
    assert.equal((await sendBeacon('203.0.113.10')).status, 429);
    assert.equal(metaLookups, 2, 'rate-limited IP must not trigger getShareTrackingMeta DB lookup');

    // IP 2: 1st request succeeds (consuming slug budget 3/3); 2nd hits per-slug 429 before DB lookup
    assert.equal((await sendBeacon('203.0.113.11')).status, 202);
    assert.equal((await sendBeacon('203.0.113.11')).status, 429);
    assert.equal(metaLookups, 3, 'per-slug rate limit must reject before getShareTrackingMeta DB lookup');
    await rlTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(rlCapture.events.length, 3);
  });

  it('prevents share_created double-count on snapshot update, skips export_finished on ?report=1, and pairs hook_id+entry_id in AMR auth handoff', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });

    // 1. GameWebPublishService: initial publish emits share_created, updating existing link does NOT, new_link DOES
    const auth: AuthContext = {
      userId: 'u_1',
      appUserId: 'acct_pub_1',
      workspaceId: 'ws_local_1',
      externalWorkspaceId: 'ws_ext_pub_1',
      workspaceType: 'personal',
      email: 'pub@example.test',
      role: 'owner',
      scopes: ['projects:read', 'projects:write'],
      authMode: 'oidc',
      authMethod: 'session_cookie',
      effectiveWriteAccess: 'writable',
    };
    let currentRow: GamePublication | null = null;
    let revSeq = 0;
    const pubStore: GamePublicationStore = {
      async byGame() {
        return currentRow;
      },
      async bySlug(slug) {
        return currentRow && currentRow.slug === slug ? currentRow : null;
      },
      async mutate(_id, update) {
        currentRow = await update(currentRow);
        return currentRow;
      },
    };
    const fakeProjects: GameProjectReadPort = {
      async getProject(_a, id) {
        const now = new Date().toISOString();
        return {
          id,
          workspaceId: auth.workspaceId,
          ownerUserId: auth.userId,
          title: 'Arcade Test',
          description: '',
          genre: 'casual',
          style: 'pixel',
          status: 'ready',
          playableAd: false,
          cover: null,
          revision: 'rev_0',
          createdAt: now,
          updatedAt: now,
          tags: [],
        };
      },
      async searchProjects() {
        return [];
      },
    };
    const fakeFiles = {
      dataDir: '/tmp',
      async inspect() {
        revSeq += 1;
        return { revision: `rev_${revSeq}`, fileCount: 2, totalBytes: 256 };
      },
      async export() {
        return Buffer.from('PK\x03\x04');
      },
    } as unknown as GameBundleFiles;
    const pubService = new GameWebPublishService({
      projects: fakeProjects,
      files: fakeFiles,
      store: pubStore,
      origin: 'https://share.open-design.ai',
      cloudTracking,
    });

    await pubService.change(auth, 'game_pub_1', 'publish'); // creates link -> emits 1
    await pubService.change(auth, 'game_pub_1', 'publish'); // updates existing link -> emits 0
    await pubService.change(auth, 'game_pub_1', 'new_link'); // regenerates link -> emits 1

    // 2. Game export route: invalid bundle emits validation/invalid_project/user; valid zip emits success once
    const exportRouter = gameFileRoutes(
      pubService,
      async (c, next) => {
        c.set('auth', auth);
        await next();
      },
      { cloudTracking },
    );
    const badBundleRes = await exportRouter.request('/game_pub_1/export?bundle=invalid');
    assert.equal(badBundleRes.status, 400);
    const okZipRes = await exportRouter.request('/game_pub_1/export');
    assert.equal(okZipRes.status, 200);

    // 3. Auth handoff: GET /auth/login pairs hook_id with auto-generated entry_id + trace_id;
    //    POST /auth/one-tap reads top-level firstTouch/lastTouch and pairs x-od-hook-id + x-od-entry-id.
    const authStore = new InMemoryAuthStore();
    const authCache = new InMemoryAuthCache();
    const authConfig = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://amr-api.open-design.ai/oauth',
      OIDC_CLIENT_ID: 'od-client',
      OIDC_CLIENT_SECRET: 'od-secret',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      OPENDESIGN_API_URL: 'https://amr-api.open-design.ai',
      OPENDESIGN_ONE_TAP_INTERNAL_URL: 'http://amr-internal.local:8080',
      OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: 'onetap-secret',
      OPENDESIGN_INTERNAL_API_TOKEN: 'internal-secret',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });
    const oidc = new OidcService(
      {
        issuer: 'https://amr-api.open-design.ai/oauth',
        clientId: 'od-client',
        clientSecret: 'od-secret',
        callbackUrl: 'https://app.open-design.ai/auth/callback',
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        discovery: {
          issuer: 'https://amr-api.open-design.ai/oauth',
          authorization_endpoint: 'https://amr-api.open-design.ai/oauth/authorize',
          token_endpoint: 'https://amr-api.open-design.ai/oauth/token',
          jwks_uri: 'https://amr-api.open-design.ai/oauth/jwks',
        },
      },
      authCache,
    );
    const capturedOneTapCalls: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const amrIdentity = new AmrIdentityClient({
      apiUrl: 'https://amr-api.open-design.ai',
      internalToken: 'internal-secret',
      oneTapApiUrl: 'http://amr-internal.local:8080',
      oneTapInternalToken: 'onetap-secret',
      fetcher: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/api/internal/auth/one-tap/exchange')) {
          const hdrs: Record<string, string> = {};
          new Headers(init?.headers).forEach((v, k) => {
            hdrs[k.toLowerCase()] = v;
          });
          capturedOneTapCalls.push({
            headers: hdrs,
            body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
          });
          return Response.json({
            ok: true,
            authUserId: 'amr_u_1',
            appUserId: 'app_u_1',
            email: 'onetap@example.test',
            name: 'OneTap User',
            image: null,
            isNewUser: false,
            planTier: 'free',
          });
        }
        return Response.json({
          active: true,
          status: 'active',
          authUserId: 'amr_u_1',
          appUserId: 'app_u_1',
          email: 'onetap@example.test',
          name: 'OneTap User',
          image: null,
          workspace: {
            workspaceId: 'ws_ext_ot_1',
            workspaceName: 'Personal',
            workspaceType: 'personal',
            workspaceMemberId: 'wm_ot_1',
            role: 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: 'writable',
          },
        });
      },
    });
    const authApp = createAuthRoutes({
      config: authConfig,
      store: authStore,
      cache: authCache,
      oidc,
      amrIdentity,
      cloudTracking,
    });

    const loginRes = await authApp.request('/auth/login?hook_id=header_signin&studio=game', {
      headers: { 'x-od-trace-id': 'trace_login_99' },
    });
    assert.equal(loginRes.status, 302);
    const redirectLocation = new URL(loginRes.headers.get('location')!);
    assert.equal(redirectLocation.searchParams.get('surface'), 'cloud_web');
    assert.equal(redirectLocation.searchParams.get('hook_id'), 'header_signin');
    assert.ok(redirectLocation.searchParams.get('entry_id'), 'hook_id must always be paired with entry_id for AMR');
    assert.equal(redirectLocation.searchParams.get('trace_id'), 'trace_login_99');

    const challengeCookie = `${oneTapChallengeCookieName('ch_1')}=challenge_binding_1`;
    const oneTapRes = await authApp.request('/auth/one-tap', {
      method: 'POST',
      headers: {
        Origin: 'https://app.open-design.ai',
        'content-type': 'application/json',
        Cookie: challengeCookie,
      },
      body: JSON.stringify({
        challengeId: 'ch_1',
        idToken: 'id_tok_1',
        firstTouch: { utm_source: 'x', referrer_kind: 'x' },
        lastTouch: { ref_share_id: 'share_99' },
      }),
    });
    assert.equal(oneTapRes.status, 200);
    assert.equal(capturedOneTapCalls.length, 1);
    const otCall = capturedOneTapCalls[0]!;
    assert.equal(otCall.headers['x-od-hook-id'], 'onetap_prompt');
    assert.ok(otCall.headers['x-od-entry-id'], 'x-od-hook-id must always be paired with x-od-entry-id');
    const sentAttr = otCall.body.attribution as Record<string, unknown>;
    assert.deepEqual(sentAttr.firstTouch, { utm_source: 'x', referrer_kind: 'x' });
    assert.deepEqual(sentAttr.lastTouch, { ref_share_id: 'share_99' });

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    const shares = capture.events.filter((e) => e.event === 'share_created');
    assert.equal(shares.length, 2, 'Updating an existing live share must not double-count share_created');
    assert.equal(shares[0]!.properties.is_regenerated, false);
    assert.equal(shares[1]!.properties.is_regenerated, true);

    const exportsEvents = capture.events.filter((e) => e.event === 'export_finished');
    assert.equal(exportsEvents.length, 2);
    const failedExport = exportsEvents.find((e) => e.properties.outcome === 'failure')!;
    assert.equal(failedExport.properties.failure_stage, 'validation');
    assert.equal(failedExport.properties.failure_code, 'invalid_project');
    assert.equal(failedExport.properties.failure_category, 'user');
  });

  it('POST /internal/tracking/label-turns enriches cold-archive records for feedback_forced and abandoned_forced stratified sampling', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const INTERNAL_TOKEN = 'secret-label-token-456';
    const now = new Date('2026-12-08T12:00:00.000Z');
    const oldTurnAt = new Date(now.getTime() - 30 * 60 * 60_000); // 30h before evaluation (>24h)
    const recentTurnAt = new Date(now.getTime() - 4 * 60 * 60_000); // 4h before evaluation (<=24h)
    const targetDate = oldTurnAt.toISOString().slice(0, 10);

    const makeArchiveRecord = (overrides: Partial<TurnColdArchiveRecord>): TurnColdArchiveRecord => ({
      turn_id: 'turn_base',
      chat_id: 'chat_base',
      anon_session_key: `anon_${'0'.repeat(32)}`,
      work_id: 'work_base',
      work_type: 'game',
      studio: 'game',
      turn_index: 1,
      occurred_at: oldTurnAt.toISOString(),
      expires_at: new Date(oldTurnAt.getTime() + 30 * 86_400_000).toISOString(),
      workspace_type: 'personal',
      outcome: 'success',
      is_work_modified: true,
      is_usable_after_turn: false,
      is_work_usable_before_turn: false,
      tool_sequence: ['opendesign_init'],
      attachment_kinds: [],
      redacted_user_intent: 'Build an arcade shooter',
      redacted_assistant_summary: 'Created initial scaffold',
      ...overrides,
    });

    // 1. Direct unit test of enrichTurnArchiveRecordsForLabeling covering all edge cases
    const feedbackRows = [
      // Active negative feedback -> feedback_forced (even if a newer export-scene row shares the turn_id)
      {
        turnId: 'turn_fb_neg',
        feedbackScene: 'turn',
        action: 'rate',
        rating: 'negative',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T07:00:00.000Z'),
      },
      {
        turnId: 'turn_fb_neg',
        feedbackScene: 'export',
        action: 'rate',
        rating: null,
        createdAt: new Date('2026-12-07T10:00:00.000Z'),
        updatedAt: new Date('2026-12-07T10:00:00.000Z'),
      },
      // Older positive superseded by newer update->negative -> feedback_forced
      {
        turnId: 'turn_fb_updated_neg',
        feedbackScene: 'turn',
        action: 'rate',
        rating: 'positive',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T07:00:00.000Z'),
      },
      {
        turnId: 'turn_fb_updated_neg',
        feedbackScene: 'turn',
        action: 'update',
        rating: 'negative',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T08:00:00.000Z'),
      },
      // Cleared feedback -> NOT feedback_forced
      {
        turnId: 'turn_fb_cleared',
        feedbackScene: 'turn',
        action: 'clear',
        rating: 'none',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T08:30:00.000Z'),
      },
      // Older negative superseded by newer positive -> NOT feedback_forced
      {
        turnId: 'turn_fb_updated_pos',
        feedbackScene: 'turn',
        action: 'rate',
        rating: 'negative',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T07:00:00.000Z'),
      },
      {
        turnId: 'turn_fb_updated_pos',
        feedbackScene: 'turn',
        action: 'update',
        rating: 'positive',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T09:00:00.000Z'),
      },
    ];

    const turnRunRows = [
      // Negative feedback turn in usable chat (isolates feedback_forced)
      {
        chatId: 'chat_fb_neg',
        workId: 'work_fb_neg',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_fb_updated_neg',
        workId: 'work_fb_updated_neg',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_fb_cleared',
        workId: 'work_fb_cleared',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_fb_updated_pos',
        workId: 'work_fb_updated_pos',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Abandoned creation chat: work_id present, not usable before, last turn >24h, no milestone -> abandoned_forced
      {
        chatId: 'chat_abandoned',
        workId: 'work_abandoned',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Turn 1 where work_id was created mid-turn (null in tracking_turn_runs, set in cold archive), >24h, no milestone -> abandoned_forced
      {
        chatId: 'chat_abandoned_midturn',
        workId: null,
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Active creation chat: Turn 1 >24h ago, Turn 2 4h ago -> NOT abandoned
      {
        chatId: 'chat_recent_active',
        workId: 'work_recent_active',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_recent_active',
        workId: 'work_recent_active',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: recentTurnAt,
        heartbeatAt: recentTurnAt,
        settledAt: recentTurnAt,
      },
      // Creation chat whose work reached usable milestone -> NOT abandoned
      {
        chatId: 'chat_usable',
        workId: 'work_usable',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Revision chat on already-usable work -> NOT abandoned
      {
        chatId: 'chat_already_usable',
        workId: 'work_already_usable',
        isWorkUsableBeforeTurn: true,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Consult chat without work_id -> NOT abandoned
      {
        chatId: 'chat_consult',
        workId: null,
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
    ];

    const milestoneRows = [
      { workId: 'work_fb_neg' },
      { workId: 'work_fb_updated_neg' },
      { workId: 'work_fb_cleared' },
      { workId: 'work_fb_updated_pos' },
      { workId: 'work_usable' },
    ];

    let selectCount = 0;
    const fakeDb = {
      select() {
        return {
          from(table: unknown) {
            selectCount += 1;
            const rowsForTable =
              table === workFeedback
                ? feedbackRows
                : table === trackingTurnRuns
                  ? turnRunRows
                  : table === workUsableMilestones
                    ? milestoneRows
                    : [];
            return {
              where() {
                return Object.assign(Promise.resolve(rowsForTable), {
                  orderBy() {
                    return Promise.resolve(rowsForTable);
                  },
                });
              },
            };
          },
        };
      },
    } as unknown as Database;

    // Empty input short-circuits with zero DB queries
    assert.deepEqual(await enrichTurnArchiveRecordsForLabeling({ db: fakeDb, records: [], now }), []);
    assert.equal(selectCount, 0);

    const inputRecords: TurnColdArchiveRecord[] = [
      makeArchiveRecord({ turn_id: 'turn_fb_neg', chat_id: 'chat_fb_neg', work_id: 'work_fb_neg' }),
      makeArchiveRecord({ turn_id: 'turn_fb_updated_neg', chat_id: 'chat_fb_updated_neg', work_id: 'work_fb_updated_neg' }),
      makeArchiveRecord({ turn_id: 'turn_fb_cleared', chat_id: 'chat_fb_cleared', work_id: 'work_fb_cleared' }),
      makeArchiveRecord({ turn_id: 'turn_fb_updated_pos', chat_id: 'chat_fb_updated_pos', work_id: 'work_fb_updated_pos' }),
      makeArchiveRecord({ turn_id: 'turn_abandoned', chat_id: 'chat_abandoned', work_id: 'work_abandoned' }),
      makeArchiveRecord({ turn_id: 'turn_abandoned_midturn', chat_id: 'chat_abandoned_midturn', work_id: 'work_abandoned_midturn' }),
      makeArchiveRecord({ turn_id: 'turn_recent_active', chat_id: 'chat_recent_active', work_id: 'work_recent_active' }),
      makeArchiveRecord({ turn_id: 'turn_usable', chat_id: 'chat_usable', work_id: 'work_usable' }),
      makeArchiveRecord({
        turn_id: 'turn_already_usable',
        chat_id: 'chat_already_usable',
        work_id: 'work_already_usable',
        is_work_usable_before_turn: true,
      }),
      makeArchiveRecord({ turn_id: 'turn_consult', chat_id: 'chat_consult', work_id: null }),
    ];

    const enriched = await enrichTurnArchiveRecordsForLabeling({ db: fakeDb, records: inputRecords, now });
    const byTurn = new Map(enriched.map((r) => [r.turn_id, r]));

    assert.equal(byTurn.get('turn_fb_neg')?.has_negative_feedback, true);
    assert.equal(byTurn.get('turn_fb_neg')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_fb_updated_neg')?.has_negative_feedback, true);
    assert.equal(byTurn.get('turn_fb_cleared')?.has_negative_feedback, false);
    assert.equal(byTurn.get('turn_fb_updated_pos')?.has_negative_feedback, false);

    assert.equal(byTurn.get('turn_abandoned')?.has_negative_feedback, false);
    assert.equal(byTurn.get('turn_abandoned')?.is_abandoned_session, true);
    assert.equal(byTurn.get('turn_abandoned_midturn')?.is_abandoned_session, true);
    assert.equal(byTurn.get('turn_recent_active')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_usable')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_already_usable')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_consult')?.is_abandoned_session, false);

    // Non-finite successSampleRate must fall back to default 0.1 instead of dropping 100% of random samples
    const nanSampleDecisions = Array.from({ length: 120 }, (_, i) =>
      selectTurnForLabeling(
        makeArchiveRecord({ turn_id: `turn_nan_rate_${i}`, has_negative_feedback: false, is_abandoned_session: false }),
        { successSampleRate: Number.NaN },
      ),
    );
    const nanSelected = nanSampleDecisions.filter((d) => d.selected);
    assert.ok(nanSelected.length > 0, 'NaN successSampleRate must fall back to default 0.1 sample rate');
    assert.equal(nanSelected[0]?.sampleReason, 'random_sample');
    assert.equal(nanSelected[0]?.sampleWeight, 10);

    // 2. End-to-end HTTP POST /internal/tracking/label-turns test against cold archive on disk
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'od-label-turns-api-'));
    try {
      const archiveOnDisk = new TurnColdArchiveService({
        enabled: true,
        backend: new LocalFsColdArchiveBackend(path.join(tmpDir, 'tracking-cold-archive')),
      });
      // Seed turns from 30h before actual Date.now() so the route's live evaluation clock sees >24h
      const liveOld = new Date(Date.now() - 30 * 60 * 60_000);
      const liveRecent = new Date(Date.now() - 2 * 60 * 60_000);
      const liveDate = liveOld.toISOString().slice(0, 10);

      await archiveOnDisk.writeTurnRecord({
        turnId: 'http_turn_fb_neg',
        chatId: 'http_chat_fb_neg',
        workId: 'http_work_fb_neg',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: liveOld.toISOString(),
        accountId: 'acct_1',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a puzzle game',
      });
      await archiveOnDisk.writeTurnRecord({
        turnId: 'http_turn_abandoned',
        chatId: 'http_chat_abandoned',
        workId: 'http_work_abandoned',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: liveOld.toISOString(),
        accountId: 'acct_2',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: false,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a platformer game',
      });
      await archiveOnDisk.writeTurnRecord({
        turnId: 'http_turn_recent',
        chatId: 'http_chat_recent',
        workId: 'http_work_recent',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: liveOld.toISOString(),
        accountId: 'acct_3',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: false,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a racing game',
      });

      const httpDb = {
        select() {
          return {
            from(table: unknown) {
              const rows =
                table === workFeedback
                  ? [
                      {
                        turnId: 'http_turn_fb_neg',
                        action: 'rate',
                        rating: 'negative',
                        createdAt: liveOld,
                        updatedAt: liveOld,
                      },
                    ]
                  : table === trackingTurnRuns
                    ? [
                        {
                          chatId: 'http_chat_fb_neg',
                          workId: 'http_work_fb_neg',
                          isWorkUsableBeforeTurn: false,
                          status: 'settled',
                          startedAt: liveOld,
                          heartbeatAt: liveOld,
                          settledAt: liveOld,
                        },
                        {
                          chatId: 'http_chat_abandoned',
                          workId: 'http_work_abandoned',
                          isWorkUsableBeforeTurn: false,
                          status: 'settled',
                          startedAt: liveOld,
                          heartbeatAt: liveOld,
                          settledAt: liveOld,
                        },
                        {
                          chatId: 'http_chat_recent',
                          workId: 'http_work_recent',
                          isWorkUsableBeforeTurn: false,
                          status: 'settled',
                          startedAt: liveRecent,
                          heartbeatAt: liveRecent,
                          settledAt: liveRecent,
                        },
                      ]
                    : table === workUsableMilestones
                      ? [{ workId: 'http_work_fb_neg' }]
                      : [];
              return {
                where() {
                  return Object.assign(Promise.resolve(rows), {
                    orderBy() {
                      return Promise.resolve(rows);
                    },
                  });
                },
              };
            },
          };
        },
      } as unknown as Database;

      const capture = createPosthogCapture();
      const config = parseConfig({
        NODE_ENV: 'test',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
        APP_DATA_DIR: tmpDir,
        APP_TRACKING_COLD_ARCHIVE_ENABLED: '1',
        AUTH_MODE: 'dev',
        SESSION_SECRET: '0'.repeat(32),
        MODEL_GATEWAY_MODE: 'mock',
        OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
        REDIS_URL: 'redis://127.0.0.1:6379',
      });
      const { app, cloudTracking: apiTracking } = createApiApp({
        config,
        db: httpDb,
        storage: {} as StoragePort,
        queues: {} as ApiQueuesPort,
        eventBus: {} as ApiEventBusPort,
        authStore: new InMemoryAuthStore(),
        authCache: new InMemoryAuthCache(),
        gateway: new MockModelGateway(),
        disableWelcomeBootstrap: true,
        trackingEnv: baseTestEnv(),
        trackingOptions: { posthogFetch: capture.fetchFn },
      });

      const res = await app.request('/internal/tracking/label-turns', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': INTERNAL_TOKEN,
        },
        body: JSON.stringify({
          date: liveDate,
          labelVersion: 'v2.1',
          successSampleRate: 0.01,
          pruneExpired: false,
        }),
      });
      assert.equal(res.status, 200);
      const resJson = (await res.json()) as { ok: boolean; scanned: number; selected: number; emitted: number };
      assert.equal(resJson.ok, true);
      assert.equal(resJson.scanned, 3);
      assert.ok(resJson.selected >= 2);

      await apiTracking.shutdown({ timeoutMs: 2000 });
      const labeledByTurn = new Map(capture.events.map((e) => [String(e.properties.turn_id), e]));
      assert.equal(labeledByTurn.get('http_turn_fb_neg')?.properties.sample_reason, 'feedback_forced');
      assert.equal(labeledByTurn.get('http_turn_fb_neg')?.properties.sample_weight, 1);
      assert.equal(labeledByTurn.get('http_turn_abandoned')?.properties.sample_reason, 'abandoned_forced');
      assert.equal(labeledByTurn.get('http_turn_abandoned')?.properties.sample_weight, 1);
      assert.notEqual(labeledByTurn.get('http_turn_recent')?.properties.sample_reason, 'abandoned_forced');
      assert.equal(targetDate.length, 10);

      // JSON null body must be handled gracefully (200 OK, not 500 TypeError)
      const nullBodyRes = await app.request('/internal/tracking/label-turns', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': INTERNAL_TOKEN,
        },
        body: 'null',
      });
      assert.equal(nullBodyRes.status, 200);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it(
    'enrichTurnArchiveRecordsForLabeling queries real PostgreSQL work_feedback, tracking_turn_runs, and work_usable_milestones for feedback_forced and abandoned_forced',
    { skip: !process.env.OPENMOTION_TEST_DATABASE_URL },
    async () => {
      const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
      await runMigrations({ connectionString });
      const handle = createDbHandle({ connectionString });
      const suffix = randomUUID().slice(0, 8);
      const now = new Date('2026-12-08T12:00:00.000Z');
      const oldAt = new Date(now.getTime() - 30 * 60 * 60_000);
      const recentAt = new Date(now.getTime() - 2 * 60 * 60_000);

      const fbTurnId = `pg_turn_fb_${suffix}`;
      const clearedTurnId = `pg_turn_cleared_${suffix}`;
      const abandonedTurnId = `pg_turn_abandoned_${suffix}`;
      const usableTurnId = `pg_turn_usable_${suffix}`;
      const activeTurnId = `pg_turn_active_${suffix}`;
      const activeTurn2Id = `pg_turn_active2_${suffix}`;

      const fbChatId = `pg_chat_fb_${suffix}`;
      const clearedChatId = `pg_chat_cleared_${suffix}`;
      const abandonedChatId = `pg_chat_abandoned_${suffix}`;
      const usableChatId = `pg_chat_usable_${suffix}`;
      const activeChatId = `pg_chat_active_${suffix}`;

      const fbWorkId = `pg_work_fb_${suffix}`;
      const clearedWorkId = `pg_work_cleared_${suffix}`;
      const abandonedWorkId = `pg_work_abandoned_${suffix}`;
      const usableWorkId = `pg_work_usable_${suffix}`;
      const activeWorkId = `pg_work_active_${suffix}`;

      try {
        // Verify idx_tracking_turn_runs_chat index was created by migrations for chat_id enrichment lookup
        const idxCheck = await handle.pool.query(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'tracking_turn_runs' AND indexname = 'idx_tracking_turn_runs_chat'`,
        );
        assert.equal(idxCheck.rows.length, 1, 'idx_tracking_turn_runs_chat index must exist after migrations');

        await handle.db.insert(workFeedback).values([
          {
            feedbackId: `turn:${fbChatId}:${fbTurnId}`,
            latestSubmissionId: randomUUID(),
            feedbackScene: 'turn',
            action: 'rate',
            rating: 'negative',
            hasNote: false,
            workId: fbWorkId,
            workType: 'game',
            chatId: fbChatId,
            turnId: fbTurnId,
            createdAt: oldAt,
            updatedAt: oldAt,
          },
          {
            // Newer export-scene score row referencing the same turnId must NOT clobber negative turn rating
            feedbackId: `export:${fbWorkId}:${fbTurnId}`,
            latestSubmissionId: randomUUID(),
            feedbackScene: 'export',
            action: 'rate',
            rating: null,
            score: 9,
            hasNote: false,
            workId: fbWorkId,
            workType: 'game',
            chatId: fbChatId,
            turnId: fbTurnId,
            createdAt: recentAt,
            updatedAt: recentAt,
          },
          {
            feedbackId: `turn:${clearedChatId}:${clearedTurnId}`,
            latestSubmissionId: randomUUID(),
            feedbackScene: 'turn',
            action: 'clear',
            rating: 'none',
            hasNote: false,
            workId: clearedWorkId,
            workType: 'game',
            chatId: clearedChatId,
            turnId: clearedTurnId,
            createdAt: oldAt,
            updatedAt: oldAt,
          },
        ]);

        await handle.db.insert(trackingTurnRuns).values([
          {
            turnId: fbTurnId,
            chatId: fbChatId,
            workId: fbWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: clearedTurnId,
            chatId: clearedChatId,
            workId: clearedWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: abandonedTurnId,
            chatId: abandonedChatId,
            workId: abandonedWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: usableTurnId,
            chatId: usableChatId,
            workId: usableWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: activeTurnId,
            chatId: activeChatId,
            workId: activeWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: activeTurn2Id,
            chatId: activeChatId,
            workId: activeWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 2,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: recentAt,
            heartbeatAt: recentAt,
            settledAt: recentAt,
          },
        ]);

        await handle.db.insert(workUsableMilestones).values([
          {
            workId: fbWorkId,
            workType: 'game',
            usableSeq: 1,
            dedupKey: `pg:${fbWorkId}:1`,
            verification: 'playtest_passed',
            chatId: fbChatId,
            turnId: fbTurnId,
            sinceCreatedMs: 1000,
            createdAt: oldAt,
          },
          {
            workId: clearedWorkId,
            workType: 'game',
            usableSeq: 1,
            dedupKey: `pg:${clearedWorkId}:1`,
            verification: 'playtest_passed',
            chatId: clearedChatId,
            turnId: clearedTurnId,
            sinceCreatedMs: 1000,
            createdAt: oldAt,
          },
          {
            workId: usableWorkId,
            workType: 'game',
            usableSeq: 1,
            dedupKey: `pg:${usableWorkId}:1`,
            verification: 'playtest_passed',
            chatId: usableChatId,
            turnId: usableTurnId,
            sinceCreatedMs: 1000,
            createdAt: oldAt,
          },
        ]);

        const mk = (turnId: string, chatId: string, workId: string): TurnColdArchiveRecord => ({
          turn_id: turnId,
          chat_id: chatId,
          anon_session_key: `anon_${'0'.repeat(32)}`,
          work_id: workId,
          work_type: 'game',
          studio: 'game',
          turn_index: 1,
          occurred_at: oldAt.toISOString(),
          expires_at: new Date(oldAt.getTime() + 30 * 86_400_000).toISOString(),
          workspace_type: 'personal',
          outcome: 'success',
          is_work_modified: true,
          is_usable_after_turn: false,
          is_work_usable_before_turn: false,
          tool_sequence: ['opendesign_init'],
          attachment_kinds: [],
          redacted_user_intent: 'Build a game',
          redacted_assistant_summary: 'Done',
        });

        const enriched = await enrichTurnArchiveRecordsForLabeling({
          db: handle.db,
          now,
          records: [
            mk(fbTurnId, fbChatId, fbWorkId),
            mk(clearedTurnId, clearedChatId, clearedWorkId),
            mk(abandonedTurnId, abandonedChatId, abandonedWorkId),
            mk(usableTurnId, usableChatId, usableWorkId),
            mk(activeTurnId, activeChatId, activeWorkId),
          ],
        });

        const capture = createPosthogCapture();
        const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
        await runOfflineTurnLabelingBatch({
          records: enriched,
          cloudTracking: tracking,
          labelVersion: 'v2.pg',
          successSampleRate: 0.01,
        });
        await tracking.shutdown({ timeoutMs: 2000 });

        const byTurn = new Map(capture.events.map((e) => [String(e.properties.turn_id), e]));
        assert.equal(byTurn.get(fbTurnId)?.properties.sample_reason, 'feedback_forced');
        assert.equal(byTurn.get(fbTurnId)?.properties.sample_weight, 1);
        assert.equal(byTurn.get(abandonedTurnId)?.properties.sample_reason, 'abandoned_forced');
        assert.equal(byTurn.get(abandonedTurnId)?.properties.sample_weight, 1);
        assert.notEqual(byTurn.get(clearedTurnId)?.properties.sample_reason, 'feedback_forced');
        assert.notEqual(byTurn.get(usableTurnId)?.properties.sample_reason, 'abandoned_forced');
        assert.notEqual(byTurn.get(activeTurnId)?.properties.sample_reason, 'abandoned_forced');
      } finally {
        await handle.pool.query('DELETE FROM work_feedback WHERE turn_id = ANY($1)', [
          [fbTurnId, clearedTurnId],
        ]);
        await handle.pool.query('DELETE FROM tracking_turn_runs WHERE chat_id = ANY($1)', [
          [fbChatId, clearedChatId, abandonedChatId, usableChatId, activeChatId],
        ]);
        await handle.pool.query('DELETE FROM work_usable_milestones WHERE work_id = ANY($1)', [
          [fbWorkId, clearedWorkId, usableWorkId],
        ]);
        await handle.close();
      }
    },
  );
});

describe('OpenDesign Tracking v2 — MCP Tool Attribution (#528 / #561 / #568)', () => {
  it('attributes Pilot Motion tools to motion studio, external game tools to game studio with client_app, and tracks publish-approval blocks', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const config = parseConfig({
      AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379/0',
    });
    const approvals = new PublishApprovals(new LocalPublishApprovalStore());
    const motionProjectId = randomUUID();
    const gameProjectId = randomUUID();
    const pilotGameId = randomUUID();

    const dispatcher = new McpToolDispatcher(
      config,
      {
        publishApprovals: approvals,
        projects: {
          async getProject() {
            return { projectId: motionProjectId, status: 'ready' };
          },
          async createProject() {
            return { projectId: motionProjectId, sessionId: randomUUID() };
          },
          async editProject() {
            return { projectId: motionProjectId };
          },
          async openPreview() {
            return { projectId: motionProjectId };
          },
          async manageProject() {
            return { projectId: motionProjectId };
          },
        },
        gamePublication: {
          async approvalSelection() {
            return { digest: 'digest-1', revision: 'rev-1' };
          },
          async status() {
            throw new Error('not used');
          },
          async change() {
            throw new Error('not used');
          },
        } as unknown as import('../../src/services/game-web-publish.ts').GameWebPublishService,
      },
      { cloudTracking: tracking },
    );

    const pilotAuth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_pilot_1',
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ext-ws-pilot-1',
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      authMethod: 'pilot_turn',
      scopes: ['mcp:tools', 'projects:read', 'projects:write', 'exports:write'],
      pilotTurn: {
        chatId: 'chat_pilot_1',
        turnId: 'turn_pilot_1',
        gameId: pilotGameId,
      },
    };

    const externalAuth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_ext_1',
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ext-ws-ext-1',
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      authMethod: 'pat',
      scopes: ['projects:read', 'projects:write', 'mcp:tools'],
    };

    // 1. Pilot turn calling a Motion tool (#561) must attribute to studio=motion and motion work_id, NOT pilotTurn.gameId.
    const pilotMotionRes = await dispatcher.dispatch(
      'openmotion_get_project',
      { projectId: motionProjectId },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.equal(pilotMotionRes.isError, undefined);

    // 2. External game tool (#528) with clientName='claude-code' attributes to studio=game, work_type=game, client_app='claude', tool_name='file_read'.
    const fileReadDef = externalGameTools.find((t) => t.name === 'opendesign_file_read')!;
    const extReadRes = await dispatcher.dispatch(
      'opendesign_file_read',
      { studio: 'game', action: 'list', projectId: gameProjectId },
      {
        auth: externalAuth,
        clientName: 'claude-code',
        supportsMcpAppsUi: false,
        externalGame: {
          definition: fileReadDef,
          call: async () => ({ studio: 'game', projectId: gameProjectId, versionId: 'r1', files: [] }),
        },
      },
    );
    assert.equal(extReadRes.isError, undefined);

    // 3. External game opendesign_present hitting #568 publication approval gate emits tool_call_finished (failure / policy_blocked / policy).
    const presentDef = externalGameTools.find((t) => t.name === 'opendesign_present')!;
    const blockedPresentRes = await dispatcher.dispatch(
      'opendesign_present',
      { studio: 'game', target: 'share', action: 'publish', projectId: gameProjectId, versionId: 'rev-1' },
      {
        auth: externalAuth,
        clientName: 'cursor',
        supportsMcpAppsUi: false,
        externalGame: {
          definition: presentDef,
          call: async () => ({ studio: 'game', projectId: gameProjectId }),
        },
      },
    );
    assert.equal(blockedPresentRes.isError, true);
    assert.equal(blockedPresentRes.structuredContent?.code, 'PUBLISH_APPROVAL_REQUIRED');

    // 4. Domain openmotion_assets_use web_publish hitting #568 approval gate emits tool_call_finished with game work_id and policy_blocked.
    const blockedAssetsPublishRes = await dispatcher.dispatch(
      'openmotion_assets_use',
      {
        action: 'web_publish',
        webPublish: { targetKind: 'game', targetId: gameProjectId, command: 'publish', revision: 'rev-1' },
      },
      { auth: externalAuth, clientName: 'codex', supportsMcpAppsUi: false },
    );
    assert.equal(blockedAssetsPublishRes.isError, true);
    assert.equal(blockedAssetsPublishRes.structuredContent?.code, 'PUBLISH_APPROVAL_REQUIRED');

    await tracking.shutdown({ timeoutMs: 2000 });

    assert.equal(capture.events.length, 4);
    const [ePilotMotion, eExtRead, eBlockedPresent, eBlockedAssets] = capture.events;

    assert.equal(ePilotMotion.event, 'tool_call_finished');
    assert.equal(ePilotMotion.properties.studio, 'motion');
    assert.equal(ePilotMotion.properties.work_type, 'motion');
    assert.equal(ePilotMotion.properties.work_id, motionProjectId);
    assert.equal(ePilotMotion.properties.caller, 'own_agent');
    assert.equal(ePilotMotion.properties.surface, 'cloud_web');
    assert.equal(ePilotMotion.properties.outcome, 'success');

    assert.equal(eExtRead.event, 'tool_call_finished');
    assert.equal(eExtRead.properties.studio, 'game');
    assert.equal(eExtRead.properties.work_type, 'game');
    assert.equal(eExtRead.properties.work_id, gameProjectId);
    assert.equal(eExtRead.properties.tool_name, 'file_read');
    assert.equal(eExtRead.properties.caller, 'external_client');
    assert.equal(eExtRead.properties.client_app, 'claude');
    assert.equal(eExtRead.properties.surface, 'external_mcp');
    assert.equal(eExtRead.properties.outcome, 'success');

    assert.equal(eBlockedPresent.event, 'tool_call_finished');
    assert.equal(eBlockedPresent.properties.studio, 'game');
    assert.equal(eBlockedPresent.properties.work_type, 'game');
    assert.equal(eBlockedPresent.properties.work_id, gameProjectId);
    assert.equal(eBlockedPresent.properties.tool_name, 'web_publish');
    assert.equal(eBlockedPresent.properties.client_app, 'cursor');
    assert.equal(eBlockedPresent.properties.outcome, 'failure');
    assert.equal(eBlockedPresent.properties.failure_code, 'policy_blocked');
    assert.equal(eBlockedPresent.properties.failure_category, 'policy');

    assert.equal(eBlockedAssets.event, 'tool_call_finished');
    assert.equal(eBlockedAssets.properties.studio, 'game');
    assert.equal(eBlockedAssets.properties.work_type, 'game');
    assert.equal(eBlockedAssets.properties.work_id, gameProjectId);
    assert.equal(eBlockedAssets.properties.client_app, 'codex');
    assert.equal(eBlockedAssets.properties.outcome, 'failure');
    assert.equal(eBlockedAssets.properties.failure_code, 'policy_blocked');
    assert.equal(eBlockedAssets.properties.failure_category, 'policy');

    // Verify normalizeToolName covers #528 / #561 / domain tools cleanly.
    assert.equal(normalizeToolName('opendesign_file_read'), 'file_read');
    assert.equal(normalizeToolName('opendesign_file_write'), 'file_write');
    assert.equal(normalizeToolName('opendesign_present'), 'browser_preview');
    assert.equal(normalizeToolName('openmotion_media_use'), 'media_generate');
    assert.equal(normalizeToolName('openmotion_game_customize'), 'opendesign_studio_action');
    assert.equal(normalizeToolName('openmotion_game_wechat'), 'web_publish');
    assert.equal(normalizeToolName('openmotion_game_community'), 'opendesign_search');
    assert.equal(normalizeToolName('openmotion_get_skill'), 'opendesign_templates');
  });
});
