// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  captureLandingAttribution,
  classifyReferrerKind,
  parseExternalReferringDomain,
  resetLandingAttributionForTests,
} from './landingAttribution';

beforeEach(() => {
  resetLandingAttributionForTests();
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  resetLandingAttributionForTests();
  Reflect.deleteProperty(navigator, 'doNotTrack');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

it('parses external referring domains safely without leaking paths or query strings', () => {
  expect(parseExternalReferringDomain('https://github.com/nexu-io/opengame?token=secret', 'apps.open-design.ai')).toBe('github.com');
  expect(parseExternalReferringDomain('https://open-design.ai/pricing', 'apps.open-design.ai')).toBe('open-design.ai');
  expect(parseExternalReferringDomain('https://apps.open-design.ai/studio', 'apps.open-design.ai')).toBeUndefined();
  expect(parseExternalReferringDomain('javascript:alert(1)', 'apps.open-design.ai')).toBeUndefined();
  expect(parseExternalReferringDomain('', 'apps.open-design.ai')).toBeUndefined();

  expect(classifyReferrerKind(undefined)).toBe('direct');
  expect(classifyReferrerKind('open-design.ai')).toBe('internal');
  expect(classifyReferrerKind('www.google.com')).toBe('search');
  expect(classifyReferrerKind('x.com')).toBe('x');
  expect(classifyReferrerKind('github.com')).toBe('other');
});

it('captures real UTM and referrer on first landing and persists across SPA navigation', async () => {
  const requests: Array<{ url: string; body?: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, body: init?.body as string | undefined });
    return new Response(JSON.stringify({ enabled: true }));
  }));

  Object.defineProperty(document, 'referrer', {
    value: 'https://github.com/nexu-io/opengame/blob/main/README.md?secret=1',
    configurable: true,
  });
  window.history.replaceState({}, '', '/?utm_source=github&utm_medium=readme&utm_campaign=launch_2026&utm_content=hero&utm_term=game');

  const tracking = await import('./tracking');
  await tracking.initializeTracking();
  await tracking.trackMotion('page_view', {
    page_name: 'explore',
    view_id: crypto.randomUUID(),
    embedded: false,
    has_project: false,
  });

  // Simulate SPA route navigation clearing URL query params and referrer.
  window.history.replaceState({}, '', '/studio');
  Object.defineProperty(document, 'referrer', { value: '', configurable: true });
  await tracking.trackMotion('ui_click', {
    page_name: 'studio',
    area: 'workspace',
    element: 'new_creation',
  });
  await tracking.flushMotionTracking();

  const payload = JSON.parse(requests[1].body!);
  expect(payload.events).toHaveLength(2);
  for (const ev of payload.events) {
    expect(ev.properties.utm_source).toBe('github');
    expect(ev.properties.utm_medium).toBe('readme');
    expect(ev.properties.utm_campaign).toBe('launch_2026');
    expect(ev.properties.utm_content).toBe('hero');
    expect(ev.properties.utm_term).toBe('game');
    expect(ev.properties.referring_domain).toBe('github.com');
    expect(ev.properties.referrer_kind).toBe('other');
  }
  expect(JSON.stringify(payload)).not.toContain('secret');
  expect(JSON.stringify(payload)).not.toContain('README.md');
});

it('suppresses landing attribution capture when Do Not Track is enabled', () => {
  const res = captureLandingAttribution({
    search: '?utm_source=github',
    referrer: 'https://github.com/nexu-io/opengame',
    hostname: 'apps.open-design.ai',
    dnt: true,
  });
  expect(res).toEqual({});
});
