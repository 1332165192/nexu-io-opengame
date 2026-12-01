import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createOpenGameBridge, OpenGameConfigError, prepareCloudEnvironment, type OpenGameBridge } from '../gateway/cloud-bridge.ts';

const PUBLIC_ORIGIN = 'https://app.opengame.test';
const WORKSPACE_A = '00000000-0000-4000-8000-00000000000a';
const WORKSPACE_B = '00000000-0000-4000-8000-00000000000b';

describe('cloud bridge environment', () => {
  it('requires a data directory', () => {
    assert.throws(() => prepareCloudEnvironment({ dataDir: ' ', publicOrigin: PUBLIC_ORIGIN }, {}), OpenGameConfigError);
  });

  it('refuses any deployment mode other than cloud', () => {
    for (const mode of ['local', 'hybrid']) {
      assert.throws(
        () => prepareCloudEnvironment({ dataDir: '/data', publicOrigin: PUBLIC_ORIGIN }, { MOTION_DEPLOYMENT_MODE: mode }),
        /MOTION_DEPLOYMENT_MODE must be "cloud"/,
      );
    }
  });

  it('derives MOTION_PUBLIC_ORIGIN from the app origin', () => {
    const env: NodeJS.ProcessEnv = { MOTION_PUBLIC_ORIGIN: 'https://other.example' };
    prepareCloudEnvironment({ dataDir: '/data', publicOrigin: PUBLIC_ORIGIN }, env);
    assert.equal(env.MOTION_PUBLIC_ORIGIN, PUBLIC_ORIGIN);
  });

  it('sets the cloud deployment mode and data directory when they are unset', () => {
    const env: NodeJS.ProcessEnv = {};
    const prepared = prepareCloudEnvironment({ dataDir: '/data', publicOrigin: `${PUBLIC_ORIGIN}/` }, env);
    assert.equal(env.MOTION_DEPLOYMENT_MODE, 'cloud');
    assert.equal(env.MOTION_PUBLIC_ORIGIN, PUBLIC_ORIGIN);
    assert.equal(env.MOTION_DATA_DIR, path.resolve('/data'));
    assert.equal(env.MOTION_SHARED_EDITOR, '0');
    assert.equal(prepared.dataDir, path.resolve('/data'));
  });
});

describe('cloud bridge requests', () => {
  let dataDir: string;
  let bridge: OpenGameBridge;
  let server: Server;
  let base: string;

  before(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'opengame-cloud-bridge-'));
    bridge = await createOpenGameBridge({ dataDir, publicOrigin: PUBLIC_ORIGIN });
    // Stands in for the cloud API: the workspace comes from the authenticated session there.
    server = createServer((req, res) => {
      bridge.handleOpenGame(req, res, String(req.headers['x-test-workspace'] ?? '')).catch(error => {
        res.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await bridge.closeOpenGame();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dataDir, { recursive: true, force: true });
  });

  const request = (workspace: string, url: string, init: RequestInit = {}) =>
    fetch(`${base}${url}`, {
      ...init,
      headers: { 'x-test-workspace': workspace, origin: PUBLIC_ORIGIN, ...(init.headers ?? {}) },
    });

  it('runs server.ts in the cloud deployment mode', () => {
    assert.equal(process.env.MOTION_DEPLOYMENT_MODE, 'cloud');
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
    const directory = (await runtimes.json()) as { deploymentMode: string; localDirectAvailable: boolean; runtimes: unknown[] };
    assert.equal(directory.deploymentMode, 'cloud');
    assert.equal(directory.localDirectAvailable, false);
    assert.deepEqual(directory.runtimes, []);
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
