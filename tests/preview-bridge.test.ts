import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildPreviewBridgeScript } from '../shared/preview-bridge.ts';

test('preview bridge suppresses only Cloudflare beacon script load errors', () => {
  const script = buildPreviewBridgeScript('preview_test').match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(script);
  const errors: { text: string; line?: number }[] = [];
  const window = new EventTarget();
  Object.assign(window, { parent: { postMessage: (message: typeof errors[number]) => errors.push(message) } });
  runInNewContext(script[1], {
    window, URL, location: new URL('https://preview.example/game/'),
    document: {
      readyState: 'loading', addEventListener() {},
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    },
    setTimeout() {},
  });

  function resourceError(localName: string, src: string) {
    const event = new Event('error');
    Object.defineProperty(event, 'target', { value: { localName, src } });
    window.dispatchEvent(event);
  }

  const beacon = 'https://static.cloudflareinsights.com/beacon.min.js';
  resourceError('script', beacon);
  resourceError('script', `${beacon}/vcd15cbe1992f4f16?cache=1`);
  assert.equal(errors.length, 0);

  for (const [tag, src] of [
    ['img', beacon],
    ['script', 'https://preview.example/game/main.js'],
    ['script', 'http://static.cloudflareinsights.com/beacon.min.js'],
    ['script', 'https://static.cloudflareinsights.com.example/beacon.min.js'],
    ['script', 'https://static.cloudflareinsights.com/other.js'],
    ['script', `${beacon}/v123/main.js`],
  ]) {
    resourceError(tag, src);
    assert.equal(errors.pop()?.text, `Failed to load resource: ${src}`);
  }

  window.dispatchEvent(Object.assign(new Event('error'), { message: 'Game loop failed', filename: beacon, lineno: 17 }));
  assert.equal(errors[0]?.text, 'Game loop failed');
  assert.equal(errors[0]?.line, 17);
});
