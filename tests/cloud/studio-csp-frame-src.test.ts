import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { COMMUNITY_MORE_GAMES, CURATED_COMMUNITY_SHOWCASE } from '../../shared/community-games.ts';
import { EXTERNAL_PLAYABLE_PROVIDER_HOSTS } from '../../shared/external-playable-feed.ts';
import { InMemoryAuthCache, InMemoryAuthStore } from '../../src/auth/index.ts';
import { buildStudioDocumentSecurityHeaders, createApiApp } from '../../src/entrypoints/api.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { normalizeStrictHttpsCspOrigin, parseStudioCspExtraFrameOrigins } from '../../src/infra/studio-csp.ts';

function parseFrameSrcTokens(csp: string): string[] {
  const directive = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('frame-src '));
  assert.ok(directive, `Missing frame-src directive in CSP: ${csp}`);
  return directive.slice('frame-src '.length).split(/\s+/).filter(Boolean);
}

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.open-design.ai', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion', REDIS_URL: 'redis://127.0.0.1:6379',
    ...overrides,
  });
}

describe('Studio document CSP frame-src allowlist', () => {
  it('derives default embeddable community and external playable origins while excluding non-embeddable entries', () => {
    const headers = buildStudioDocumentSecurityHeaders({ previewOrigin: 'https://preview.open-design.ai' });
    assert.equal(headers['Content-Security-Policy'], undefined);
    const csp = headers['Content-Security-Policy-Report-Only'];
    assert.ok(csp, 'Expected Content-Security-Policy-Report-Only header');
    const tokens = parseFrameSrcTokens(csp);
    assert.equal(new Set(tokens).size, tokens.length, 'frame-src tokens must be deduplicated');

    for (const required of [
      "'self'", 'blob:', 'https://accounts.google.com/gsi/', 'https://preview.open-design.ai',
      'https://littleprince.dev', 'https://bridge-mind.github.io', 'https://voxel-musou.vercel.app',
      'https://www.onlinegames.io', 'https://onlinegames.io', 'https://playgama.com',
      'https://sausi-7.github.io', 'https://html5.gamedistribution.com', 'https://play.famobi.com',
    ]) assert.ok(tokens.includes(required), `Expected ${required} in frame-src`);
    for (const hosts of Object.values(EXTERNAL_PLAYABLE_PROVIDER_HOSTS)) {
      for (const host of hosts.embed) assert.ok(tokens.includes(`https://${host}`));
    }
    for (const excluded of ['https://img.gamedistribution.com', 'https://img.cdn.famobi.com', 'https://claude.ai', 'https://tesana.com']) {
      assert.ok(!tokens.includes(excluded), `Expected ${excluded} excluded from frame-src`);
    }
    for (const entry of [...CURATED_COMMUNITY_SHOWCASE, ...COMMUNITY_MORE_GAMES]) {
      if (entry.embeddable !== true) assert.ok(!tokens.includes(new URL(entry.url).origin));
    }
  });

  it('strictly validates and normalizes STUDIO_CSP_EXTRA_FRAME_ORIGINS and ignores unsafe tokens', () => {
    assert.equal(normalizeStrictHttpsCspOrigin('HTTPS://Partner.Example.COM/'), 'https://partner.example.com');
    assert.equal(normalizeStrictHttpsCspOrigin('https://partner.example.com:443'), 'https://partner.example.com');
    assert.equal(normalizeStrictHttpsCspOrigin('https://partner.example.com:8443'), 'https://partner.example.com:8443');
    for (const unsafe of [
      '*', 'https://*.partner.example.com', 'https://%2a.partner.example.com', 'http://insecure.example.com',
      'javascript:alert(1)', 'data:text/html,<h1>x</h1>', 'blob:https://partner.example.com/123',
      'https://user:pass@creds.example.com', 'https://@empty-user.example.com', 'https://path.example.com/game',
      'https://dot.example.com/.', 'https://double.example.com//', 'https://query.example.com?a=1',
      'https://query-empty.example.com?', 'https://hash.example.com#top',
      "https://inject.example.com; script-src 'unsafe-eval'", "'unsafe-inline'", 'partner.example.com',
      'https:missing-slashes.example.com',
    ]) assert.equal(normalizeStrictHttpsCspOrigin(unsafe), null, `Expected unsafe token rejected: ${unsafe}`);

    const rawEnv = [
      'https://partner-a.example.com,', 'HTTPS://Partner-B.Example.COM/', 'https://partner-a.example.com:443',
      'https://partner-c.example.com:8443', '*', 'http://insecure.example.com', 'javascript:alert(1)',
      'data:text/html', 'https://user:pass@creds.example.com', 'https://path.example.com/embed',
    ].join('\n  ');
    const parsed = parseStudioCspExtraFrameOrigins(rawEnv);
    assert.deepEqual(parsed.origins, ['https://partner-a.example.com', 'https://partner-b.example.com', 'https://partner-c.example.com:8443']);
    assert.deepEqual(parsed.rejected, [
      '*', 'http://insecure.example.com', 'javascript:alert(1)', 'data:text/html',
      'https://user:pass@creds.example.com', 'https://path.example.com/embed',
    ]);
    const parsedArray = parseStudioCspExtraFrameOrigins([
      'https://partner-a.example.com', 'data:text/html,hi', "https://bad.example.com; script-src 'unsafe-eval'",
    ]);
    assert.deepEqual(parsedArray.origins, ['https://partner-a.example.com']);
    assert.deepEqual(parsedArray.rejected, ['data:text/html,hi', "https://bad.example.com; script-src 'unsafe-eval'"]);

    const csp = buildStudioDocumentSecurityHeaders({ extraFrameOrigins: rawEnv })['Content-Security-Policy-Report-Only']!;
    const tokens = parseFrameSrcTokens(csp);
    for (const ok of ['https://partner-a.example.com', 'https://partner-b.example.com', 'https://partner-c.example.com:8443']) assert.ok(tokens.includes(ok));
    for (const no of ['*', 'http://insecure.example.com', 'https://creds.example.com', 'https://path.example.com']) assert.ok(!tokens.includes(no));
    assert.doesNotMatch(csp, /javascript:|data:text\/html|unsafe-eval/);
  });

  it('serves computed Content-Security-Policy-Report-Only with configured extra origins on the Studio HTML endpoint', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-studio-csp-'));
    try {
      await mkdir(path.join(tmpRoot, 'studio', 'build'), { recursive: true });
      await writeFile(path.join(tmpRoot, 'studio', 'build', 'index.html'), '<!doctype html><html><head></head><body>studio</body></html>');
      const warnings: string[] = [];
      const logger = createLogger({ level: 'warn', sink: (level, line) => { if (level === 'warn') warnings.push(line); } });
      const config = makeConfig({
        STUDIO_CSP_EXTRA_FRAME_ORIGINS:
          'https://partner-one.example.com, https://partner-two.example.com:8443, *, http://bad.example.com, https://user:secret@bad.example.com',
      });
      const { app } = createApiApp({
        config, logger, db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
        authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), disableWelcomeBootstrap: true, runtimeRoot: tmpRoot,
      });

      assert.equal(warnings.length, 1, 'Expected one startup warning for rejected STUDIO_CSP_EXTRA_FRAME_ORIGINS');
      assert.doesNotMatch(warnings[0]!, /secret/, 'Credentials in rejected origins must be redacted in logs');

      const res = await app.request('/');
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-security-policy'), null);
      const csp = res.headers.get('content-security-policy-report-only') ?? '';
      const tokens = parseFrameSrcTokens(csp);
      for (const expected of [
        "'self'", 'blob:', 'https://accounts.google.com/gsi/', 'https://preview.open-design.ai',
        'https://littleprince.dev', 'https://playgama.com',
        'https://partner-one.example.com', 'https://partner-two.example.com:8443',
      ]) assert.ok(tokens.includes(expected), `Expected ${expected} in served frame-src`);
      for (const excluded of ['*', 'http://bad.example.com', 'https://bad.example.com', 'https://claude.ai', 'https://tesana.com']) {
        assert.ok(!tokens.includes(excluded), `Expected ${excluded} excluded from served frame-src`);
      }

      const etag = res.headers.get('etag');
      assert.ok(etag);
      const notModified = await app.request('/', { headers: { 'If-None-Match': etag } });
      assert.equal(notModified.status, 304);
      assert.equal(notModified.headers.get('content-security-policy-report-only'), csp);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
