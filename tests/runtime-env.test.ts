import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { findRuntimeEnvViolations } from '../scripts/check-runtime-env.ts';
import { ENV, ENV_KEYS, RuntimeEnv } from '../shared/runtime-env.ts';

describe('runtime environment', () => {
  it('prefers the current name and falls back to earlier names', () => {
    assert.equal(new RuntimeEnv({ MOTION_DATA_DIR: '/old' }).get('dataDir'), '/old');
    assert.equal(new RuntimeEnv({ APP_DATA_DIR: '/new', MOTION_DATA_DIR: '/old' }).get('dataDir'), '/new');
    assert.equal(new RuntimeEnv({ OPENMOTION_DEPLOYMENT_MODE: 'cloud' }).deploymentMode(), 'cloud');
    assert.equal(new RuntimeEnv({ APP_DEPLOYMENT_MODE: 'local', MOTION_DEPLOYMENT_MODE: 'cloud' }).deploymentMode(), 'local');
  });

  it('treats empty values as not configured and trims values', () => {
    const vars = new RuntimeEnv({ APP_DATA_DIR: '  ', MOTION_DATA_DIR: ' /data ' });
    assert.equal(vars.get('dataDir'), '/data');
    assert.equal(new RuntimeEnv({ APP_DATA_DIR: '' }).has('dataDir'), false);
  });

  it('parses switches, numbers and lists with fallbacks', () => {
    const vars = new RuntimeEnv({ APP_HEADLESS: 'yes', APP_TELEMETRY: 'off', PORT: 'abc', APP_DEV_VITE_PORT: '5180', APP_ALLOWED_HOSTS: 'a.test, ,b.test' });
    assert.equal(vars.bool('headless'), true);
    assert.equal(vars.bool('telemetry', true), false);
    assert.equal(vars.bool('desktopDevtools', true), true);
    assert.equal(vars.number('port', 4173), 4173);
    assert.equal(vars.number('devVitePort', 5173), 5180);
    assert.equal(vars.number('devBackendPort'), undefined);
    assert.deepEqual(vars.list('allowedHosts'), ['a.test', 'b.test']);
  });

  it('distinguishes an explicitly empty value from an unset one', () => {
    const vars = new RuntimeEnv({ OPENMOTION_POSTHOG_HOST: '' });
    assert.equal(vars.isSet('posthogHost'), true);
    assert.equal(vars.has('posthogHost'), false);
    assert.equal(vars.isSet('posthogKey'), false);
  });

  it('reads the current process environment even after it is replaced', (t) => {
    t.mock.property(process, 'env', { ...process.env, OPENGAME_PRISM_ENV: 'dev', APP_PRISM_ENV: undefined });
    assert.equal(new RuntimeEnv().get('prismEnv'), 'dev');
  });

  it('treats an unknown deployment mode as a local installation', () => {
    assert.equal(new RuntimeEnv({}).deploymentMode(), 'local');
    assert.equal(new RuntimeEnv({ APP_DEPLOYMENT_MODE: 'Hybrid' }).deploymentMode(), 'hybrid');
    assert.equal(new RuntimeEnv({ APP_DEPLOYMENT_MODE: 'staging' }).deploymentMode(), 'local');
  });

  it('writes every name for child processes so older builds still read the value', () => {
    assert.deepEqual(RuntimeEnv.childEnv({ dataDir: '/data', port: 4173, browserPath: undefined }), {
      APP_DATA_DIR: '/data',
      MOTION_DATA_DIR: '/data',
      PORT: '4173',
    });
    const source: Record<string, string | undefined> = { MOTION_SHARED_EDITOR: '1' };
    const vars = new RuntimeEnv(source);
    vars.set('sharedEditor', '0');
    assert.equal(source.APP_SHARED_EDITOR, '0');
    assert.equal(source.MOTION_SHARED_EDITOR, '0');
    vars.setDefault('sharedEditor', '1');
    assert.equal(vars.get('sharedEditor'), '0');
    vars.set('sharedEditor', undefined);
    assert.equal(vars.has('sharedEditor'), false);
  });

  it('reports earlier names that are the only ones set or that are overridden', () => {
    const notices = new RuntimeEnv({ MOTION_DATA_DIR: '/old', APP_HEADLESS: '1', MOTION_HEADLESS: '0', APP_PORT_UNUSED: 'x' }).legacyNotices();
    assert.deepEqual(notices, [
      'MOTION_DATA_DIR is an earlier name; set APP_DATA_DIR instead.',
      'MOTION_HEADLESS is ignored because APP_HEADLESS is set.',
    ]);
    assert.deepEqual(new RuntimeEnv(RuntimeEnv.childEnv({ dataDir: '/data' })).legacyNotices(), []);
  });

  it('uses the APP_ prefix or a standard name, with every name registered once', () => {
    const seen = new Set<string>();
    for (const key of ENV_KEYS) {
      assert.match(ENV[key].name, /^(?:APP_[A-Z0-9_]+|PORT|HOST)$/);
      for (const name of RuntimeEnv.names(key)) {
        assert.ok(!seen.has(name), name);
        seen.add(name);
      }
    }
  });
});

describe('runtime environment check', () => {
  it('flags direct access outside the class and ignores comments and other names', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'runtime-env-check-'));
    try {
      await mkdir(path.join(root, 'shared'));
      await mkdir(path.join(root, 'src'));
      await writeFile(path.join(root, 'shared/runtime-env.ts'), "export const name = 'APP_DATA_DIR';\n");
      await writeFile(path.join(root, 'reader.ts'), [
        '// MOTION_DATA_DIR is documented here',
        'const a = process.env.MOTION_DATA_DIR;',
        "const b = env['APP_HEADLESS'];",
        'const c = { OPENMOTION_TELEMETRY: "0" };',
        'const d = options.environment?.OPENMOTION_LLM_TRACE_SAMPLE_RATE;',
        'const e = process.env.CODEX_HOME;',
      ].join('\n'));
      // The cloud configuration object uses these names as field names.
      await writeFile(path.join(root, 'src/route.ts'), 'const origin = config.APP_PUBLIC_ORIGIN;\nconst port = env.PORT;\n');
      const found = (await findRuntimeEnvViolations(root)).map(item => `${item.file}:${item.line}:${item.name}`);
      assert.deepEqual(found, [
        'reader.ts:2:MOTION_DATA_DIR',
        'reader.ts:3:APP_HEADLESS',
        'reader.ts:4:OPENMOTION_TELEMETRY',
        'reader.ts:5:OPENMOTION_LLM_TRACE_SAMPLE_RATE',
        'src/route.ts:2:PORT',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
