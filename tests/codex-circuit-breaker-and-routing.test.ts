import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from './fixtures.ts';
import { clearLocalAgentResolveCache, codexDetailUpstreamCode, generateCodexImage } from '../gateway/agents.ts';
import { gatewayFor, ModelGateway } from '../gateway/service.ts';
import { withErrorMeta } from '../gateway/network.ts';
import { mediaUse, resetBalanceLowRecords } from '../gateway/media-use.ts';
import { capabilityDiscover, capabilityRun, jobManage } from '../gateway/capability-center.ts';
import { assetOperation } from '../gateway/asset-operations.ts';
import { createTracker, validProperties } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import type { HostContext } from '../tracking/host.ts';
import {
  extractCodexExitCode,
  extractUpstreamErrorCode,
  mediaGenerationError,
  mediaGenerationErrorCategory,
} from '../tracking/tool-fields.ts';

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

const availableCodexAgent = () => [{
  id: 'codex',
  label: 'Codex',
  installed: true,
  authenticated: true,
  imageGeneration: true,
  available: true,
  reason: 'Local Codex is authenticated and image generation is enabled',
}];

const codexHost: HostContext = {
  host_agent: 'codex',
  host_agent_source: 'mcp_client_info',
  mcp_client_name: 'codex-mcp-client',
};

const makeNonCodexHost = (agent: HostContext['host_agent']): HostContext => ({
  host_agent: agent,
  host_agent_source: 'mcp_client_info',
  mcp_client_name: agent,
});

function fakeTracker() {
  const events: any[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'mcp',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      events.push(...batch);
      return 'accepted';
    },
  });
  return { tracking, events };
}

async function withTelemetryEnvUnlocked<T>(fn: () => Promise<T>): Promise<T> {
  const prevTelemetry = process.env.OPENMOTION_TELEMETRY;
  const prevDnt = process.env.DO_NOT_TRACK;
  delete process.env.OPENMOTION_TELEMETRY;
  delete process.env.DO_NOT_TRACK;
  try {
    return await fn();
  } finally {
    if (prevTelemetry === undefined) delete process.env.OPENMOTION_TELEMETRY;
    else process.env.OPENMOTION_TELEMETRY = prevTelemetry;
    if (prevDnt === undefined) delete process.env.DO_NOT_TRACK;
    else process.env.DO_NOT_TRACK = prevDnt;
  }
}

test('Codex circuit breaker trips immediately on 1st definitive unavailability error and fast-fails queued bursts', () => fixture(async store => {
  for (const upstreamCode of [
    'codex_proxy_auth_required',
    'codex_auth_required',
    'codex_forbidden',
    'codex_tool_unsupported',
  ] as const) {
    const { tracking, events } = fakeTracker();
    let codexExecCalls = 0;
    const gateway = new ModelGateway(store, {
      tracking,
      maxConcurrentJobs: 1,
      detect: async () => availableCodexAgent(),
      codex: async () => {
        codexExecCalls++;
        throw withErrorMeta(new Error(`Codex failed: ${upstreamCode}`), {
          upstreamCode,
          errorSource: 'local',
          exitCode: 1,
        });
      },
    });
    try {
      const jobs = [];
      for (let i = 0; i < 4; i++) {
        jobs.push(await gateway.submit(
          { modality: 'image', model: 'codex:image-generation', prompt: `Burst ${upstreamCode} ${i}`, library: {} },
          codexHost,
          { entrySurface: 'mcp_assets_use' },
        ));
      }
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));

      assert.equal(codexExecCalls, 1, `${upstreamCode}: should stop queued burst after 1st definitive failure`);
      assert.equal(gateway.codexCircuitStatus().open, true, `${upstreamCode}: circuit should be open`);
      assert.equal(gateway.codexCircuitStatus().lastFailureCode, upstreamCode);

      for (let i = 0; i < jobs.length; i++) {
        const persisted = await gateway.getJob(jobs[i].id);
        assert.equal(persisted.state, 'failed', `${upstreamCode}: job ${i} should be failed`);
        if (i > 0) {
          assert.match(persisted.error ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/, `${upstreamCode}: queued job ${i} should fail fast with circuit-open message`);
          assert.equal(persisted.errorCode, 'PROVIDER_UNAVAILABLE');
        }
      }

      // Subsequent submit while circuit is open rejects fast with CODEX_IMAGE_CIRCUIT_OPEN.
      await assert.rejects(
        gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'After open', library: {} }, codexHost),
        /CODEX_IMAGE_CIRCUIT_OPEN:.*OpenDesign Plus/i,
      );
      assert.equal(codexExecCalls, 1, `${upstreamCode}: submit rejection must never spawn codex exec`);

      while (tracking.pending() > 0) await tracking.flush();
      const results = events.filter(e => e.event === 'media_generation_result');
      const firstResult = results.find(e => e.properties.job_id === jobs[0].id);
      assert.equal(firstResult?.properties.upstream_error_code, upstreamCode);
      assert.equal(firstResult?.properties.codex_exit_code, 1);
      for (let i = 1; i < jobs.length; i++) {
        const fastFailed = results.find(e => e.properties.job_id === jobs[i].id);
        assert.equal(fastFailed?.properties.upstream_error_code, 'codex_circuit_open');
        assert.equal(fastFailed?.properties.error_code, 'PROVIDER_UNAVAILABLE');
        assert.equal(fastFailed?.properties.failure_phase, 'precheck');
      }
      const rejected = events.find(e => e.event === 'media_generation_rejected' && e.properties.rejection_reason === 'CODEX_CIRCUIT_OPEN');
      assert.ok(rejected, `${upstreamCode}: subsequent submit should record CODEX_CIRCUIT_OPEN rejection`);
      assert.equal(rejected.properties.rejection_category, 'provider_unavailable');
    } finally {
      await gateway.close();
    }
  }
}));

test('Codex circuit breaker trips after 2 consecutive runtime failures and resets on success, recheck, configureProvider, cooldown, or restart', () => fixture(async store => {
  let mode: 'exit_nonzero' | 'network' | 'safety' | 'ok' = 'exit_nonzero';
  let codexExecCalls = 0;
  const gateway = new ModelGateway(store, {
    maxConcurrentJobs: 1,
    codexCircuitCooldownMs: 60,
    detect: async () => availableCodexAgent(),
    codex: async () => {
      codexExecCalls++;
      if (mode === 'ok') return png1x1;
      if (mode === 'safety') {
        throw withErrorMeta(new Error('Rejected by safety policy'), {
          upstreamCode: 'content_policy_violation',
          errorSource: 'local',
        });
      }
      if (mode === 'network') {
        throw withErrorMeta(new Error('Codex image generation exited (1)\nECONNREFUSED'), {
          upstreamCode: 'codex_network_error',
          errorSource: 'local',
          exitCode: 1,
        });
      }
      throw withErrorMeta(new Error('Codex image generation exited (2)'), {
        upstreamCode: 'codex_exit_nonzero',
        errorSource: 'local',
        exitCode: 2,
      });
    },
  });

  try {
    // 1. Non-breaker failure (content_policy_violation) does not trip or increment breaker.
    mode = 'safety';
    const safeJob = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Safety test', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(safeJob.id)).state, 'failed');
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 0);

    // 2. First runtime failure does NOT trip circuit; subsequent success resets count to 0.
    mode = 'exit_nonzero';
    const fail1 = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Fail once', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(fail1.id)).state, 'failed');
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 1);

    mode = 'ok';
    const ok1 = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Recover once', library: {} }, codexHost);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(ok1.id)).state, 'completed');
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 0);

    // 3. Two consecutive runtime failures (exit_nonzero -> network) trip circuit and stop remaining burst jobs.
    codexExecCalls = 0;
    mode = 'exit_nonzero';
    const burst = [];
    for (let i = 0; i < 4; i++) {
      burst.push(await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Runtime burst ${i}`, library: {} }, codexHost));
    }
    // 1st job fails -> count=1, circuit stays closed.
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal(codexExecCalls, 1);
    assert.equal(gateway.codexCircuitStatus().open, false);

    // 2nd job fails with codex_network_error -> count=2, circuit opens & immediately fast-fails burst[2] and burst[3].
    mode = 'network';
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal(codexExecCalls, 2);
    assert.equal(gateway.codexCircuitStatus().open, true);
    assert.equal(gateway.codexCircuitStatus().lastFailureCode, 'codex_network_error');
    assert.equal((await gateway.getJob(burst[2].id)).state, 'failed');
    assert.match((await gateway.getJob(burst[2].id)).error ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/);
    assert.equal((await gateway.getJob(burst[3].id)).state, 'failed');
    assert.match((await gateway.getJob(burst[3].id)).error ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/);

    // 4. Cooldown expiration automatically resets circuit.
    await delay(80);
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(gateway.codexCircuitStatus().consecutiveFailures, 0);

    // 5. Re-trip and verify explicit provider recheck (`status(true)`) resets circuit.
    mode = 'exit_nonzero';
    for (let i = 0; i < 2; i++) {
      await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Retrip A ${i}`, library: {} }, codexHost);
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
    }
    assert.equal(gateway.codexCircuitStatus().open, true);
    const refreshedStatus = await gateway.status(true);
    assert.equal(gateway.codexCircuitStatus().open, false);
    assert.equal(refreshedStatus.providers.find(p => p.id === 'codex')?.available, true);

    // 6. Re-trip and verify `configureProvider('codex', ...)` resets circuit.
    for (let i = 0; i < 2; i++) {
      await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Retrip B ${i}`, library: {} }, codexHost);
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
    }
    assert.equal(gateway.codexCircuitStatus().open, true);
    await gateway.configureProvider('codex', { enabled: true });
    assert.equal(gateway.codexCircuitStatus().open, false);
  } finally {
    await gateway.close();
  }
}));

test('Codex circuit open returns actionable upgrade and settings handoffs across inspect, job status, and capabilityRun', t => withTelemetryEnvUnlocked(() => fixture(async store => {
  resetBalanceLowRecords();
  const gateway = gatewayFor(store);
  gateway.options.maxConcurrentJobs = 1;
  gateway.options.detect = async () => availableCodexAgent();
  gateway.options.codex = async () => {
    throw withErrorMeta(new Error('401 Unauthorized'), {
      upstreamCode: 'codex_auth_required',
      errorSource: 'local',
      exitCode: 1,
    });
  };
  t.after(() => gateway.close());

  let accountState: 'signed-out' | 'signed-in' = 'signed-out';
  let accountPlan: 'free' | 'go' = 'free';
  t.mock.method(gateway.account, 'summary', async () => ({
    state: accountState,
    plan: accountState === 'signed-in' ? accountPlan : undefined,
    billingUnavailable: false,
  }));
  t.mock.method(gateway.account, 'mediaModels', async () => []);

  // Trip the Codex circuit breaker via a single auth failure.
  const job = await gateway.submit(
    { modality: 'image', model: 'codex:image-generation', prompt: 'Hero banner', library: {} },
    codexHost,
    { entrySurface: 'mcp_assets_use' },
  );
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(entry => entry.done));
  assert.equal(gateway.codexCircuitStatus().open, true);

  // Signed-out inspect + job status return settingsHandoff (agent_media_signed_out) and codexRecovery.
  const signedOutInspect: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, codexHost);
  assert.equal(signedOutInspect.providers.find((p: any) => p.id === 'codex')?.available, false);
  assert.match(signedOutInspect.providers.find((p: any) => p.id === 'codex')?.reason ?? '', /^CODEX_IMAGE_CIRCUIT_OPEN:/);
  assert.equal(signedOutInspect.settingsHandoff?.arguments?.entry, 'agent_media_signed_out');
  assert.equal(signedOutInspect.codexRecovery?.code, 'CODEX_IMAGE_CIRCUIT_OPEN');
  assert.equal(signedOutInspect.codexRecovery?.paused, true);

  const signedOutStatus: any = await jobManage(store, { action: 'status', jobId: job.id }, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(signedOutStatus.codexRecovery?.code, 'CODEX_IMAGE_CIRCUIT_OPEN');
  assert.equal(signedOutStatus.settingsHandoff?.arguments?.entry, 'agent_media_signed_out');
  assert.equal(Object.hasOwn(signedOutStatus, 'upgrade'), false);

  // Signed-in Free account gets OpenDesign Plus upgrade link + deduplicated _upgradeLinkResult on MCP polls, and nothing on GUI polls.
  accountState = 'signed-in';
  accountPlan = 'free';
  const guiStatus: any = await assetOperation(store, { action: 'status', jobId: job.id }, undefined, undefined, 'gui', codexHost);
  assert.equal(Object.hasOwn(guiStatus, 'codexRecovery'), false);
  assert.equal(Object.hasOwn(guiStatus, 'upgrade'), false);
  assert.equal(Object.hasOwn(guiStatus, '_upgradeLinkResult'), false);

  const freeFirstPoll: any = await assetOperation(store, { action: 'status', jobId: job.id }, undefined, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(freeFirstPoll.codexRecovery?.code, 'CODEX_IMAGE_CIRCUIT_OPEN');
  assert.equal(freeFirstPoll.settingsHandoff?.arguments?.entry, 'agent_media_upgrade_free');
  assert.equal(freeFirstPoll.upgrade?.plan, 'plus');
  assert.equal(freeFirstPoll._upgradeLinkResult?.entry_from, 'agent_media_upgrade_free');

  const freeSecondPoll: any = await jobManage(store, { action: 'status', jobId: job.id }, undefined, 'mcp', codexHost, 'mcp_stdio');
  assert.equal(freeSecondPoll.upgrade?.entryId, freeFirstPoll.upgrade?.entryId);
  assert.equal(Object.hasOwn(freeSecondPoll, '_upgradeLinkResult'), false, 'second poll must deduplicate _upgradeLinkResult');

  // capabilityRun dryRun and live reject with CODEX_IMAGE_CIRCUIT_OPEN when targeting codex:image-generation.
  await assert.rejects(
    capabilityRun(store, { capabilityId: 'text-to-image', model: 'codex:image-generation', prompt: 'Hero', dryRun: true }, undefined, 'mcp', codexHost),
    { message: /^CODEX_IMAGE_CIRCUIT_OPEN:/ },
  );
  await assert.rejects(
    capabilityRun(store, { capabilityId: 'text-to-image', prompt: 'Hero', requestId: 'cap-circuit-open' }, undefined, 'mcp', codexHost),
    { message: /^CODEX_IMAGE_CIRCUIT_OPEN:/ },
  );
})));

test('cross-host silent auto-routing skips codex:image-generation for non-Codex hosts while preserving Codex host, explicit opt-in, and explicit model calls', t => fixture(async store => {
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => availableCodexAgent();
  gateway.options.codex = async () => png1x1;
  t.after(() => gateway.close());
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-out', billingUnavailable: false }));

  // 1. Non-Codex hosts without explicit opt-in do NOT auto-pick codex:image-generation.
  for (const agent of ['grok-build', 'qoder', 'deepseek', 'antigravity', 'claude', 'opencode', 'cursor', 'workbuddy'] as const) {
    const host = makeNonCodexHost(agent);
    const status = await gateway.status(false, { host });
    const imageCap = status.capabilities.find(c => c.modality === 'image');
    assert.equal(imageCap?.available, false, `${agent}: image capability should not silently auto-enable via codex`);
    assert.equal(imageCap?.selectedModelId, undefined, `${agent}: should not auto-select codex:image-generation`);

    await assert.rejects(
      gateway.submit({ modality: 'image', prompt: 'Pixel knight', library: {} }, host),
      /Selected model is unavailable.*OpenDesign Plus/i,
    );

    const inspected: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, host);
    assert.equal(inspected.providers.find((p: any) => p.id === 'codex')?.available, false, `${agent}: inspect should not expose codex as auto-available`);
    assert.equal(inspected.settingsHandoff?.arguments?.entry, 'agent_media_signed_out');

    const modelsRes: any = await mediaUse(store, { action: 'models', modality: 'image' }, undefined, host);
    assert.deepEqual(modelsRes.providers, [], `${agent}: default models discovery should exclude codex`);
    assert.equal(modelsRes.setupRequired, true);

    const discovered: any = await capabilityDiscover(store, { action: 'list', modality: 'image' }, undefined, 'mcp', host);
    const t2i = discovered.capabilities.find((c: any) => c.id === 'text-to-image');
    assert.equal(t2i?.available, false, `${agent}: text-to-image should not auto-route to codex`);
    assert.equal(t2i?.compatibleModelCount, 0);

    await assert.rejects(
      capabilityRun(store, { capabilityId: 'text-to-image', prompt: 'Pixel knight', requestId: `req-${agent}` }, undefined, 'mcp', host),
      /CAPABILITY_UNAVAILABLE:.*OpenDesign Plus/i,
    );
  }

  // 2. Explicit model: 'codex:image-generation' STILL works on non-Codex hosts without opt-in.
  const claudeHost = makeNonCodexHost('claude');
  const explicitModels: any = await mediaUse(store, { action: 'models', provider: 'codex', modality: 'image' }, undefined, claudeHost);
  assert.deepEqual(explicitModels.providers, ['codex']);

  const explicitSubmit = await gateway.submit(
    { modality: 'image', model: 'codex:image-generation', prompt: 'Explicit codex on claude', library: {} },
    claudeHost,
  );
  assert.equal(explicitSubmit.model.id, 'codex:image-generation');
  const explicitCapRun: any = await capabilityRun(
    store,
    { capabilityId: 'text-to-image', model: 'codex:image-generation', prompt: 'Explicit cap codex', requestId: 'req-claude-explicit' },
    undefined,
    'mcp',
    claudeHost,
  );
  assert.equal(explicitCapRun.selectedModel, 'codex:image-generation');

  // 3. Codex host (and unspecified host) keeps full backward compatibility for auto-routing.
  const codexStatus = await gateway.status(false, { host: codexHost });
  assert.equal(codexStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const codexInspect: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, codexHost);
  assert.equal(codexInspect.providers.find((p: any) => p.id === 'codex')?.available, true);
  const codexDiscovered: any = await capabilityDiscover(store, { action: 'list', modality: 'image' }, undefined, 'mcp', codexHost);
  assert.equal(codexDiscovered.capabilities.find((c: any) => c.id === 'text-to-image')?.available, true);
  assert.equal(codexDiscovered.capabilities.find((c: any) => c.id === 'text-to-image')?.recommendedModel, 'codex:image-generation');

  // 4. Explicit saved routes.image = 'codex:image-generation' unlocks auto-routing on non-Codex hosts.
  await gateway.setRoute('image', 'codex:image-generation');
  const routedStatus = await gateway.status(false, { host: claudeHost });
  assert.equal(routedStatus.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const routedCapRun: any = await capabilityRun(
    store,
    { capabilityId: 'text-to-image', prompt: 'Saved route codex', requestId: 'req-claude-route', dryRun: true },
    undefined,
    'mcp',
    claudeHost,
  );
  assert.equal(routedCapRun.selectedModel, 'codex:image-generation');

  // Clear route and verify explicit `configureProvider('codex', { enabled: true })` also unlocks auto-routing on non-Codex hosts.
  await gateway.setRoute('image', null);
  assert.equal((await gateway.status(false, { host: claudeHost })).capabilities.find(c => c.modality === 'image')?.available, false);
  await gateway.configureProvider('codex', { enabled: true });
  assert.equal((await gateway.status(false, { host: claudeHost })).capabilities.find(c => c.modality === 'image')?.selectedModelId, 'codex:image-generation');
  const enabledInspect: any = await mediaUse(store, { action: 'inspect', modality: 'image' }, undefined, claudeHost);
  assert.equal(enabledInspect.providers.find((p: any) => p.id === 'codex')?.available, true);
}));

test('fine-grained Codex stderr classification maps network, forbidden, tool unsupported, and sandbox errors and propagates bounded codex_exit_code telemetry', { skip: process.platform === 'win32' }, () => fixture(async store => {
  // 1. Direct classification unit assertions for all new closed enum buckets.
  for (const [sample, expectedCode, expectedError, expectedCategory] of [
    ['connect ECONNREFUSED 127.0.0.1:7890', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['request failed: ETIMEDOUT while connecting', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['getaddrinfo ENOTFOUND api.openai.com', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['read ECONNRESET during upload', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['TLS handshake failed: self-signed certificate in certificate chain', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['proxy connection failed to upstream host', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['TypeError: fetch failed', 'codex_network_error', 'NETWORK_ERROR', 'network_download'],
    ['HTTP 403 Forbidden from image service', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['error: unsupported_country_region_territory', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['OpenAI services are not available in your region', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['permission denied for image tool on workspace account', 'codex_forbidden', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['image_generation tool is not supported by custom proxy', 'codex_tool_unsupported', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['400 Bad Request: unsupported tool type', 'codex_tool_unsupported', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['Responses API is not supported on this endpoint', 'codex_tool_unsupported', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['spawn ENOENT codex-helper', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['Error: EACCES: permission denied, open /tmp/x', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['bwrap: sandbox setup failed', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
    ['cmd.exe wrapper failed to execute', 'codex_sandbox_error', 'PROVIDER_UNAVAILABLE', 'provider_unavailable'],
  ] as const) {
    const code = codexDetailUpstreamCode(sample, 'codex_exit_nonzero');
    assert.equal(code, expectedCode, `codexDetailUpstreamCode(${sample})`);
    const err = withErrorMeta(new Error(sample), { upstreamCode: code, errorSource: 'local', exitCode: 1 });
    assert.equal(mediaGenerationError(err, 'generating'), expectedError, `mediaGenerationError(${sample})`);
    assert.equal(mediaGenerationErrorCategory(expectedError, 'generating', 'byok_agent'), expectedCategory, `category(${sample})`);
  }

  // 2. End-to-end subprocess + ModelGateway telemetry check: stderr is classified, raw stderr never leaks to telemetry, and bounded codex_exit_code is emitted.
  const prevBin = process.env.CODEX_BIN;
  const fakeCodex = path.join(store.directory, 'fake-codex-stderr-diag');
  try {
    await writeFile(fakeCodex, `#!${process.execPath}
process.stdin.resume();
process.stdin.on('end', () => {
  process.stderr.write('Error: HTTP 403 Forbidden (unsupported_country_region_territory) SECRET_STDERR_MARKER_XYZ\\n');
  process.exit(42);
});
`);
    await chmod(fakeCodex, 0o755);
    process.env.CODEX_BIN = fakeCodex;
    clearLocalAgentResolveCache();

    const directWork = path.join(store.directory, 'codex-direct-403');
    await mkdir(directWork, { recursive: true });
    await assert.rejects(
      generateCodexImage('Test region block', directWork, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_forbidden'
        && extractCodexExitCode(err) === 42
        && mediaGenerationError(err, 'generating') === 'PROVIDER_UNAVAILABLE',
    );

    const { tracking, events } = fakeTracker();
    const gateway = new ModelGateway(store, {
      tracking,
      detect: async () => availableCodexAgent(),
    });
    try {
      const job = await gateway.submit(
        { modality: 'image', model: 'codex:image-generation', prompt: 'Telemetry check', library: {} },
        codexHost,
        { entrySurface: 'mcp_assets_use' },
      );
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(entry => entry.done));
      while (tracking.pending() > 0) await tracking.flush();

      const resultEvent = events.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
      assert.ok(resultEvent, 'expected media_generation_result event');
      assert.equal(resultEvent.properties.upstream_error_code, 'codex_forbidden');
      assert.equal(resultEvent.properties.codex_exit_code, 42);
      assert.equal(resultEvent.properties.error_code, 'PROVIDER_UNAVAILABLE');
      assert.equal(resultEvent.properties.error_category, 'provider_unavailable');
      assert.doesNotMatch(JSON.stringify(resultEvent), /SECRET_STDERR_MARKER_XYZ/, 'raw stderr must never enter telemetry');
      assert.equal(validProperties(omEvents, 'media_generation_result', resultEvent.properties), true);
    } finally {
      await gateway.close();
    }

    // 3. Telemetry schema bounds check for codex_exit_code.
    const baseResultProps = {
      modality: 'image',
      job_id: crypto.randomUUID(),
      job_state: 'failed',
      asset_count: 0,
    };
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 1 }), true);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 137 }), true);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: -1073741819 }), true);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: '1' }), false);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 1.5 }), false);
    assert.equal(validProperties(omEvents, 'media_generation_result', { ...baseResultProps, codex_exit_code: 9_999_999_999 }), false);
  } finally {
    if (prevBin === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = prevBin;
    clearLocalAgentResolveCache();
  }
}));
