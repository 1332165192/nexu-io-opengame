import assert from 'node:assert/strict';
import { access, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import { DefaultWechatCiRunner, inspectWechatProject } from '../../src/services/wechat-ci-runner.ts';
import { WechatCredentialCipher } from '../../src/services/wechat-credentials.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';

const actor: AuthContext = { userId: 'user', workspaceId: 'workspace', role: 'owner', scopes: [], authMode: 'dev', authMethod: 'dev_bypass' };
const config = { NODE_ENV: 'test', AUTH_MODE: 'dev', ALLOW_INSECURE_DEV_AUTH: false } as const;

test('AES-GCM authenticates the ciphertext, nonce, version and credential identity', () => {
  const cipher = new WechatCredentialCipher(config);
  const bytes = 'test private material';
  const sealed = cipher.seal(actor, 'appid', bytes);
  const open = (value: typeof sealed) => new WechatCredentialCipher(config).open(actor, 'appid', value).toString();
  assert.equal(open(sealed), bytes);
  assert.notEqual(cipher.seal(actor, 'appid', bytes).encryptedPrivateKey, sealed.encryptedPrivateKey);
  assert.throws(() => open({ ...sealed, keyVersion: 2 }));
  for (const offset of [0, 12, 28]) {
    const changed = Buffer.from(sealed.encryptedPrivateKey, 'base64');
    changed[offset] ^= 1;
    assert.throws(() => open({ ...sealed, encryptedPrivateKey: changed.toString('base64') }));
  }
  assert.throws(() => cipher.open({ ...actor, workspaceId: 'other' }, 'appid', sealed));
  assert.throws(() => cipher.open(actor, 'other', sealed));
  for (const cfg of [{ ...config, NODE_ENV: 'production', ALLOW_INSECURE_DEV_AUTH: true } as const,
    { ...config, AUTH_MODE: 'oidc' } as const]) {
    const disabled = new WechatCredentialCipher(cfg);
    assert.throws(() => disabled.seal(actor, 'appid', bytes), { code: 'WECHAT_KEY_UNCONFIGURED' });
    assert.throws(() => disabled.open(actor, 'appid', sealed), { code: 'WECHAT_KEY_UNCONFIGURED' });
  }
});

test('the worker receives only the pinned Shelf package and a private temporary key, with cleanup on failure and success', async () => {
  const data = new Map([['wechat-minigame/game.js', 'game'], ['wechat-minigame/game.json', '{}'],
    ['wechat-minigame/port-report.json', '{"smokeTest":"passed"}'], ['index.html', 'unrelated']]);
  const shelf = {
    async getRevision() { return { revision: '42' }; },
    async list(input) {
      assert.equal(input.prefix, 'wechat-minigame');
      assert.equal(input.revision, '42');
      return { revision: '42', entries: [...data].map(([path, text]) => ({ kind: 'file', path, etag: 'etag', size: text.length })) };
    },
    async read(input) {
      assert.equal(input.revision, '42');
      assert.ok(input.path.startsWith('wechat-minigame/'));
      return { status: 'ok', revision: '42', etag: 'etag', body: Buffer.from(data.get(input.path)!) };
    },
  } satisfies Pick<ShelfClient, 'getRevision' | 'list' | 'read'>;
  const files = new GameBundleFiles('/unused', shelf as unknown as ShelfClient);
  const project = await inspectWechatProject(files, { id: 'game', ownerUserId: 'user', workspaceId: 'ws', shelfProjectId: 'shelf-id' });
  assert.equal(project.status.portReady, true);
  for (const fail of [true, false]) {
    let dir = '';
    const ci = new DefaultWechatCiRunner(async job => {
      dir = path.dirname(job.privateKeyPath);
      assert.equal((await stat(job.privateKeyPath)).mode & 0o777, 0o600);
      assert.equal((await stat(dir)).mode & 0o777, 0o700);
      assert.equal(await readFile(job.privateKeyPath, 'utf8'), 'fixture key');
      assert.equal(await readFile(path.join(job.projectPath, 'game.js'), 'utf8'), 'game');
      await assert.rejects(access(path.join(job.projectPath, 'upload.key')));
      await assert.rejects(access(path.join(job.projectPath, 'index.html')));
      if (fail) throw new Error('worker interrupted');
      await writeFile(job.qrcodeOutputDest!, 'preview');
    });
    const run = ci.run({ kind: 'preview', appid: 'fixture', materialize: project.materialize, openKey: () => Buffer.from('fixture key') });
    if (fail) await assert.rejects(run, /worker interrupted/);
    else assert.equal((await run).png?.toString(), 'preview');
    await assert.rejects(access(dir), { code: 'ENOENT' });
  }
});

test('PostgreSQL persists upload intent across connections and releases the game lock after failure',
  { skip: !process.env.OPENMOTION_TEST_DATABASE_URL }, async () => {
    const { randomUUID } = await import('node:crypto');
    const { createDbHandle } = await import('../../src/db/client.ts');
    const { runMigrations } = await import('../../src/db/migrate.ts');
    const { WechatPublishStore } = await import('../../src/services/wechat-publish-store.ts');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const db = createDbHandle({ connectionString });
    const owner = { ...actor, workspaceId: randomUUID(), userId: randomUUID() };
    const store = new WechatPublishStore(db.db);
    try {
      await assert.rejects(store.locked(owner, 'game', async access => {
        const state = await access.read();
        state.upload = { state: 'unknown', version: '1.0.0', desc: 'Test', at: new Date().toISOString() };
        await access.write(state);
        assert.deepEqual((await store.access(owner, 'game').read()).upload, state.upload);
        await assert.rejects(store.locked(owner, 'game', async () => {}), { code: 'BUSY', status: 409 });
        throw new Error('interrupted');
      }), /interrupted/);
      assert.equal(await store.locked(owner, 'game', async access => (await access.read()).upload?.state), 'unknown');
    } finally {
      try { await db.pool.query('delete from wechat_publish_states where workspace_id = $1', [owner.workspaceId]); }
      finally { await db.close(); }
    }
  });
