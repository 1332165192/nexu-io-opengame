import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createCloudBridge, CloudBridgeConfigError, prepareCloudEnvironment, type CloudBridge } from '../gateway/cloud-bridge.ts';
import { configuredRemixShelf, shelfRemixFileList, shelfRemixWriter } from '../gateway/cloud/shelf-remix.ts';

const PUBLIC_ORIGIN = 'https://app.example.test';
const WORKSPACE_A = '00000000-0000-4000-8000-00000000000a';
const WORKSPACE_B = '00000000-0000-4000-8000-00000000000b';

describe('cloud bridge environment', () => {
  it('requires explicit Shelf configuration and a real creation receipt', async () => {
    assert.equal(configuredRemixShelf({}), undefined);
    assert.throws(() => configuredRemixShelf({ APP_SHELF_URL: 'http://127.0.0.1' }), /service token/);
    const writer = shelfRemixWriter({ createProject: async () => ({ projectId: 'stub-test', revision: '0' }) }, WORKSPACE_A);
    await assert.rejects(writer({ requestId: 'retry', title: 'Game', files: new Map() }), /persisted project/);
  });

  it('rejects a changing Shelf revision across directory pages', async () => {
    const list = shelfRemixFileList({ list: async ({ cursor }) => cursor
      ? { revision: '2', entries: [] } : { revision: '1', entries: [], nextCursor: 'next' } });
    await assert.rejects(list('project'), { status: 409 });
  });
  it('requires a data directory', () => {
    assert.throws(() => prepareCloudEnvironment({ dataDir: ' ', publicOrigin: PUBLIC_ORIGIN }, {}), CloudBridgeConfigError);
  });

  it('derives the server environment from the cloud configuration, ignoring preset values', () => {
    const env: NodeJS.ProcessEnv = {
      APP_DEPLOYMENT_MODE: 'local',
      APP_PUBLIC_ORIGIN: 'https://other.example',
      APP_DATA_DIR: '/elsewhere',
      APP_SHARED_EDITOR: '1',
    };
    const prepared = prepareCloudEnvironment({ dataDir: '/data', publicOrigin: `${PUBLIC_ORIGIN}/` }, env);
    assert.equal(env.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(env.APP_PUBLIC_ORIGIN, PUBLIC_ORIGIN);
    assert.equal(env.APP_DATA_DIR, path.resolve('/data'));
    assert.equal(env.APP_SHARED_EDITOR, '0');
    assert.equal(prepared.dataDir, path.resolve('/data'));
  });
});

describe('cloud bridge requests', () => {
  let dataDir: string;
  let bridge: CloudBridge;
  let server: Server;
  let base: string;

  before(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'cloud-bridge-'));
    bridge = await createCloudBridge({ dataDir, publicOrigin: PUBLIC_ORIGIN });
    // Stands in for the cloud API: the workspace comes from the authenticated session there.
    server = createServer((req, res) => {
      bridge.handleRequest(req, res, String(req.headers['x-test-workspace'] ?? '')).catch(error => {
        res.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await bridge.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dataDir, { recursive: true, force: true });
  });

  const request = (workspace: string, url: string, init: RequestInit = {}) =>
    fetch(`${base}${url}`, {
      ...init,
      headers: { 'x-test-workspace': workspace, origin: PUBLIC_ORIGIN, ...(init.headers ?? {}) },
    });

  it('runs server.ts in the cloud deployment mode', () => {
    assert.equal(process.env.APP_DEPLOYMENT_MODE, 'cloud');
  });

  it('keeps conversations of different workspaces apart', async () => {
    const created = await request(WORKSPACE_A, '/motion-api/super-agent/chats', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(created.status, 200, await created.clone().text());
    const { conversation } = (await created.json()) as { conversation: { id: string } };
    assert.ok(conversation.id);

    const listA = await request(WORKSPACE_A, '/motion-api/super-agent/chats');
    assert.equal(listA.status, 200);
    const idsA = ((await listA.json()) as { conversations: Array<{ id: string }> }).conversations.map(chat => chat.id);
    assert.ok(idsA.includes(conversation.id));

    const listB = await request(WORKSPACE_B, '/motion-api/super-agent/chats');
    assert.equal(listB.status, 200);
    const idsB = ((await listB.json()) as { conversations: Array<{ id: string }> }).conversations.map(chat => chat.id);
    assert.ok(!idsB.includes(conversation.id));

    assert.ok(existsSync(path.join(dataDir, 'ws', WORKSPACE_A)));
    assert.ok(existsSync(path.join(dataDir, 'ws', WORKSPACE_B)));
  });

  it('serves the game catalog and the Agent runtime directory', async () => {
    const games = await request(WORKSPACE_A, '/motion-api/games');
    assert.equal(games.status, 200, await games.clone().text());
    const runtimes = await request(WORKSPACE_A, '/motion-api/agent-runtimes');
    assert.equal(runtimes.status, 200, await runtimes.clone().text());
    const directory = (await runtimes.json()) as { deploymentMode: string; localDirectAvailable: boolean; runtimes: Array<{ id: string; status: string }> };
    assert.equal(directory.deploymentMode, 'cloud');
    assert.equal(directory.localDirectAvailable, false);
    // Only Pilot is offered; it is offline here because no Pilot address is configured.
    assert.deepEqual(directory.runtimes.map(runtime => [runtime.id, runtime.status]), [['service:pilot', 'offline']]);
  });

  it('serves the Agent directories under the cloud-api prefix and closes local Agent changes', async () => {
    const runtimes = await request(WORKSPACE_A, '/cloud-api/agent-runtimes');
    assert.equal(runtimes.status, 200, await runtimes.clone().text());
    assert.equal(((await runtimes.json()) as { deploymentMode: string }).deploymentMode, 'cloud');

    const agents = await request(WORKSPACE_A, '/cloud-api/settings/agents');
    assert.equal(agents.status, 200, await agents.clone().text());
    assert.deepEqual(await agents.json(), { agents: [], default: null });

    for (const [method, url] of [
      ['PUT', '/cloud-api/agent-runtimes/default'],
      ['POST', '/cloud-api/agent-runtimes/bridge/tokens'],
      ['POST', '/cloud-api/settings/agents/check'],
      ['POST', '/motion-api/agent-runtimes/services'],
    ] as const) {
      const res = await request(WORKSPACE_A, url, { method, headers: { 'content-type': 'application/json' }, body: '{}' });
      assert.equal(res.status, 403, `${method} ${url}`);
      assert.equal(((await res.json()) as { code: string }).code, 'RUNTIME_NOT_AVAILABLE');
    }
  });

  it('checks the runtime and the cloud model before a turn starts', async () => {
    const created = await request(WORKSPACE_A, '/cloud-api/super-agent/chats', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const { conversation } = (await created.json()) as { conversation: { id: string } };
    const turn = (body: Record<string, unknown>) => request(WORKSPACE_A, `/cloud-api/super-agent/chats/${conversation.id}/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Make a game', ...body }),
    });

    const bridge = await turn({ requestId: 'turn-bridge', runtimeId: 'bridge:machine' });
    assert.equal(bridge.status, 403);
    assert.equal(((await bridge.json()) as { code: string }).code, 'RUNTIME_NOT_AVAILABLE');

    const warn = console.warn;
    console.warn = () => {};
    try {
      const noModels = await turn({ requestId: 'turn-no-models', model: 'default' });
      assert.equal(noModels.status, 503);
      assert.equal(((await noModels.json()) as { code: string }).code, 'CLOUD_MODELS_UNAVAILABLE');
    } finally {
      console.warn = warn;
    }
  });

  it('accepts writes when a proxy rewrote the Host header', async () => {
    // fetch() does not let callers set Host, so send this one with node:http.
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(`${base}/motion-api/super-agent/chats`, {
        method: 'POST',
        headers: {
          host: 'api.internal:4173',
          origin: PUBLIC_ORIGIN,
          'content-type': 'application/json',
          'x-test-workspace': WORKSPACE_A,
        },
      }, res => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end('{}');
    });
    assert.equal(status, 200);
  });

  it('rejects a workspace id that is not a UUID', async () => {
    const res = await request('../escape', '/motion-api/super-agent/chats');
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { code: string }).code, 'INVALID_WORKSPACE');
    assert.ok(!existsSync(path.join(dataDir, 'escape')));
  });
});
