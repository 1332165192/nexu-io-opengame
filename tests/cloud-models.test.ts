import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CloudTurnError,
  cloudModelAcceptsImages,
  createCloudModelReader,
  normalizeModelList,
  resolveCloudTurnModel,
  splitModelValue,
  type CloudModel,
} from '../gateway/cloud/pilot/models.ts';
import { cloudRuntimeDirectory } from '../gateway/agent-runtimes.ts';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID } from '../shared/agent-runtimes.ts';

const HAIKU = { provider: 'vela', id: 'claude-haiku-5.5', label: 'Claude Haiku 5.5', default: true };
const SONNET = { provider: 'vela', id: 'claude-sonnet-5.5', label: 'Claude Sonnet 5.5', default: false };
const MODELS = normalizeModelList([HAIKU, SONNET]);
const quiet = <T>(run: () => Promise<T>) => {
  const warn = console.warn;
  console.warn = () => {};
  return run().finally(() => { console.warn = warn; });
};

describe('cloud model list', () => {
  it('builds one option per model and keeps a single default', () => {
    const models = normalizeModelList([SONNET, HAIKU, { ...SONNET, default: true }]);
    assert.deepEqual(models.map(model => [model.value, model.label, model.isDefault]), [
      ['vela/claude-sonnet-5.5', 'Claude Sonnet 5.5', false],
      ['vela/claude-haiku-5.5', 'Claude Haiku 5.5', true],
    ]);
  });

  it('defaults to the first model when Pilot marks none, and skips malformed entries', () => {
    const models = normalizeModelList([
      { provider: 'bad/provider', id: 'x', label: 'x' },
      { provider: 'vela', id: '', label: 'empty' },
      { provider: 'vela', id: 'a'.repeat(301) },
      null,
      { provider: 'vela', id: 'plain' },
      { ...SONNET, default: false },
    ]);
    assert.deepEqual(models.map(model => [model.value, model.label, model.isDefault]), [
      ['vela/plain', 'plain', true],
      ['vela/claude-sonnet-5.5', 'Claude Sonnet 5.5', false],
    ]);
  });

  it('splits stored values at the first slash only', () => {
    assert.deepEqual(splitModelValue('vela/org/model'), { provider: 'vela', id: 'org/model' });
    assert.equal(splitModelValue('no-slash'), null);
    assert.equal(splitModelValue('/model'), null);
    assert.equal(splitModelValue('vela/'), null);
  });

  it('asks Pilot on every read', async () => {
    let calls = 0;
    const read = createCloudModelReader(async () => { calls += 1; return { models: [HAIKU] }; });
    await read();
    await read();
    assert.equal(calls, 2);
  });

  it('keeps only the last successful result and uses it when Pilot cannot answer', async () => {
    const answers: Array<unknown[] | Error> = [[HAIKU], [SONNET], new Error('down')];
    const read = createCloudModelReader(async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return { models: next };
    });
    assert.deepEqual((await read())?.map(model => model.id), ['claude-haiku-5.5']);
    assert.deepEqual((await read())?.map(model => model.id), ['claude-sonnet-5.5']);
    assert.deepEqual((await quiet(read))?.map(model => model.id), ['claude-sonnet-5.5']);
  });

  it('reports no list when Pilot fails before any success, including a slow answer', async () => {
    assert.equal(await quiet(createCloudModelReader(async () => { throw new Error('down'); })), null);
    const slow = (signal: AbortSignal) => new Promise<{ models: unknown }>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
    const started = Date.now();
    assert.equal(await quiet(createCloudModelReader(slow, 30)), null);
    assert.ok(Date.now() - started < 1_000);
  });
});

describe('cloud runtime directory', () => {
  it('offers only Pilot, with every model as an option of one Agent', () => {
    const directory = cloudRuntimeDirectory(MODELS, 'https://app.example.test');
    assert.equal(directory.deploymentMode, 'cloud');
    assert.equal(directory.localDirectAvailable, false);
    assert.equal(directory.defaultRuntimeId, PILOT_RUNTIME_ID);
    assert.equal(directory.runtimes.length, 1);
    const [pilot] = directory.runtimes;
    assert.equal(pilot!.status, 'online');
    assert.deepEqual(pilot!.runnableAgentIds, [PILOT_AGENT_ID]);
    assert.deepEqual(pilot!.agents[0]!.models.map(model => [model.id, model.label, model.default ?? false]), [
      ['vela/claude-haiku-5.5', 'Claude Haiku 5.5', true],
      ['vela/claude-sonnet-5.5', 'Claude Sonnet 5.5', false],
    ]);
  });

  it('reports Pilot offline when the list is unavailable or empty', () => {
    for (const models of [null, []]) {
      const [pilot] = cloudRuntimeDirectory(models, 'https://app.example.test').runtimes;
      assert.equal(pilot!.status, 'offline');
      assert.deepEqual(pilot!.runnableAgentIds, []);
    }
  });
});

describe('cloud turn model', () => {
  const load = (models: CloudModel[] | null) => async () => models;
  const rejects = (promise: Promise<unknown>, status: number, code: string) =>
    assert.rejects(promise, (error: unknown) => error instanceof CloudTurnError && error.status === status && error.code === code);

  it('records the concrete default model instead of "default"', async () => {
    assert.equal(await resolveCloudTurnModel({}, { model: 'default' }, PILOT_RUNTIME_ID, load(MODELS)), 'vela/claude-haiku-5.5');
    assert.equal(await resolveCloudTurnModel({}, {}, PILOT_RUNTIME_ID, load(MODELS)), 'vela/claude-haiku-5.5');
  });

  it('resolves a retired automatic choice on an unstarted chat while honoring explicit requests', async () => {
    const chat = { model: 'deepseek/deepseek-v4-flash' };
    const current = normalizeModelList([{ provider: 'deepseek', id: 'deepseek-v4.1-flash', default: true }]);
    assert.equal(await resolveCloudTurnModel(chat, { model: 'default' }, PILOT_RUNTIME_ID, load(current)), current[0]!.value);
    await rejects(resolveCloudTurnModel(chat, { model: chat.model }, PILOT_RUNTIME_ID, load(current)), 400, 'MODEL_UNAVAILABLE');
    assert.equal(await resolveCloudTurnModel({ ...chat, threadId: 'started' }, { model: 'default' }, PILOT_RUNTIME_ID, load(current)), chat.model);
  });

  it('accepts a listed model and moves a request for this computer to Pilot', async () => {
    assert.equal(
      await resolveCloudTurnModel({}, { runtimeId: 'local', model: 'vela/claude-sonnet-5.5' }, PILOT_RUNTIME_ID, load(MODELS)),
      'vela/claude-sonnet-5.5',
    );
  });

  it('refuses bridge machines and other services', async () => {
    await rejects(resolveCloudTurnModel({}, { runtimeId: 'bridge:abc' }, PILOT_RUNTIME_ID, load(MODELS)), 403, 'RUNTIME_NOT_AVAILABLE');
    await rejects(resolveCloudTurnModel({}, { runtimeId: 'service:custom' }, PILOT_RUNTIME_ID, load(MODELS)), 403, 'RUNTIME_NOT_AVAILABLE');
  });

  it('refuses a model that is not in the list', async () => {
    await rejects(resolveCloudTurnModel({}, { model: 'vela/retired' }, PILOT_RUNTIME_ID, load(MODELS)), 400, 'MODEL_UNAVAILABLE');
  });

  it('reports cloud models unavailable when the list cannot be read or is empty', async () => {
    await rejects(resolveCloudTurnModel({}, {}, PILOT_RUNTIME_ID, load(null)), 503, 'CLOUD_MODELS_UNAVAILABLE');
    await rejects(resolveCloudTurnModel({}, {}, PILOT_RUNTIME_ID, load([])), 503, 'CLOUD_MODELS_UNAVAILABLE');
  });

  it('keeps the model once the conversation has a Pilot session', async () => {
    const chat = { runtimeId: PILOT_RUNTIME_ID, model: 'vela/claude-haiku-5.5', threadId: 'session-1' };
    let asked = false;
    const loader = async () => { asked = true; return MODELS; };
    assert.equal(await resolveCloudTurnModel(chat, { model: 'default' }, PILOT_RUNTIME_ID, loader), 'vela/claude-haiku-5.5');
    assert.equal(await resolveCloudTurnModel(chat, { model: 'vela/claude-haiku-5.5' }, PILOT_RUNTIME_ID, loader), 'vela/claude-haiku-5.5');
    assert.equal(asked, false);
    await rejects(resolveCloudTurnModel(chat, { model: 'vela/claude-sonnet-5.5' }, PILOT_RUNTIME_ID, loader), 400, 'MODEL_LOCKED');
  });

  it('lets the user pick again when no session was created yet', async () => {
    const chat = { runtimeId: PILOT_RUNTIME_ID, model: 'vela/claude-haiku-5.5' };
    assert.equal(await resolveCloudTurnModel(chat, { model: 'vela/claude-sonnet-5.5' }, PILOT_RUNTIME_ID, load(MODELS)), 'vela/claude-sonnet-5.5');
  });
});

describe('cloud model image input', () => {
  it('reads whether a model takes images from Pilot\'s input modalities; a model without them takes text only', async () => {
    const client = {
      async listModels() {
        return { models: [{ ...HAIKU, inputModalities: ['text' as const, 'image' as const] }, SONNET] };
      },
    };
    assert.equal(await cloudModelAcceptsImages(client, 'vela/claude-haiku-5.5'), true);
    assert.equal(await cloudModelAcceptsImages(client, 'vela/claude-sonnet-5.5'), false);
    assert.equal(await cloudModelAcceptsImages(client, 'vela/missing'), false);
    assert.equal(await cloudModelAcceptsImages(client, 'not-a-model-value'), false);
  });
});
