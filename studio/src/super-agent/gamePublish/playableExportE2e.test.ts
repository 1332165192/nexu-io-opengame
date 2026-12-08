// @vitest-environment node
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { parse as parseAcorn } from 'acorn';
import { afterEach, describe, expect, it } from 'vitest';
import { gameHttp, GameProjects } from '../../../../game-projects.ts';
import { AssetLibrary } from '../../../../gateway/asset-library.ts';
import { clearPublishBundleCache } from '../../../../gateway/web-publish-bundle.ts';
import { WorkspaceStore } from '../../../../workspace.ts';
import { buildPlayablePackage, loadGameExport, unzipArchive } from './gamePackage';
import { PLAYABLE_NETWORKS } from './playableNetworks';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Valid 1x1 lossy VP8 WebP
const TINY_WEBP = Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  'base64',
);

// Minimal 52-byte 1-channel 8kHz PCM WAV (8 samples of silence)
function makeTinyWav(): Buffer {
  const buf = Buffer.alloc(52);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(44, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(8, 40);
  return buf;
}

/** Deterministic incompressible WebP-headed binary payload of controllable size (skips PNG->WebP re-encoding). */
function createIncompressibleWebp(byteLength: number): Buffer {
  const payloadLen = Math.max(16, byteLength - 20);
  const buf = Buffer.alloc(20 + payloadLen);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  buf.writeUInt32LE(payloadLen, 16);
  let seed = 0x12345678;
  for (let i = 20; i < buf.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    buf[i] = (seed >>> 16) & 0xff;
  }
  return buf;
}

/** Extracts inline classic script bodies from HTML (excluding external-src tags). */
function inlineScriptBodies(html: string): string[] {
  const bodies: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1] ?? '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const typeMatch = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
    if (type && !/^(?:text|application)\/javascript$/i.test(type)) continue;
    bodies.push(m[2] ?? '');
  }
  return bodies;
}

const tempWorkspaces: string[] = [];
const liveServers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  clearPublishBundleCache();
  await Promise.all(liveServers.splice(0).map(srv => new Promise<void>(resolve => srv.close(() => resolve()))));
  await Promise.all(tempWorkspaces.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function startLiveWorkspace() {
  const workspaceDir = await mkdtemp(path.join(tmpdir(), 'opengame-playable-e2e-'));
  tempWorkspaces.push(workspaceDir);
  const store = new WorkspaceStore(workspaceDir);
  const library = new AssetLibrary(store);
  const games = new GameProjects(workspaceDir);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const handled = await gameHttp(req, res, url, workspaceDir, async () => ({}));
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  liveServers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  clearPublishBundleCache();
  const apiFetch: typeof fetch = (input, init) => {
    const target = typeof input === 'string' && input.startsWith('/') ? `${origin}${input}` : input;
    return fetch(target, init);
  };
  return { workspaceDir, store, library, games, origin, apiFetch };
}

describe('playableExportE2e', () => {
  it('bundles AI assets, ESM/importmap, dynamic paths & Mintegral/TikTok/CN hooks across all 11 networks through live /export?bundle=classic', async () => {
    const { workspaceDir, store, library, games, apiFetch } = await startLiveWorkspace();

    const spriteSrc = path.join(workspaceDir, 'ai-sprite.png');
    await writeFile(spriteSrc, TINY_PNG);
    const preparedPng = await library.prepare(spriteSrc);
    const pngAsset = await store.lock(() => library.addLocked(preparedPng, {
      name: 'AI Hero Sprite',
      version: { source: 'generated', name: 'AI Hero Sprite' },
    }));
    const pngMediaUrl = `/motion-api/assets/${pngAsset.id}/versions/${pngAsset.versions[0]!.id}/media`;

    const bgmSrc = path.join(workspaceDir, 'ai-bgm.wav');
    const wavBytes = makeTinyWav();
    await writeFile(bgmSrc, wavBytes);
    const preparedWav: Awaited<ReturnType<AssetLibrary['prepare']>> = {
      file: bgmSrc,
      media: { modality: 'audio', mimeType: 'audio/wav', extension: 'wav', duration: 0.1 },
      bytes: wavBytes.length,
      sha256: createHash('sha256').update(wavBytes).digest('hex'),
    };
    const wavAsset = await store.lock(() => library.addLocked(preparedWav, {
      name: 'AI Theme BGM',
      version: { source: 'generated', name: 'AI Theme BGM' },
    }));
    const wavMediaUrl = `/motion-api/assets/${wavAsset.id}/versions/${wavAsset.versions[0]!.id}/media`;

    const created = await games.create({
      prompt: 'Slacking Playable E2E',
      orientation: 'landscape',
      playableAd: true,
      multiplayer: false,
    });
    const { dir: gameDir } = await games.locate(created.game.id, true);
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });
    await writeFile(path.join(gameDir, 'assets/00.webp'), TINY_WEBP);
    await writeFile(path.join(gameDir, 'assets/01.webp'), TINY_WEBP);
    await writeFile(path.join(gameDir, 'assets/cover.png'), TINY_PNG);

    await games.write(created.game.id, [
      {
        path: 'index.html',
        content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Slacking Test</title>
  <link rel="stylesheet" href="./styles/game.css">
  <script type="importmap">
  {
    "imports": {
      "core-kit": "./src/core.js"
    },
    "scopes": {
      "./nested/": {
        "nested-helper": "./vendor/nested-lib.js"
      }
    }
  }
  </script>
</head>
<body>
  <img id="hero" src="${pngMediaUrl}" alt="hero">
  <audio id="bgm" src="${wavMediaUrl}"></audio>
  <a id="card-dl" href="#card" download="slacking-poster.png">Save</a>
  <button id="cta" onclick="window.__SL_TEST__.openStore()">Install</button>
  <script type="module" src="./src/main.js"></script>
  <script type="module" src="./nested/entry.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles/game.css',
        content: `.hero-bg { background-image: url('${pngMediaUrl}'); color: #fff; }`,
      },
      {
        path: 'data/level.json',
        content: JSON.stringify({ rounds: 3, reward: 'gold' }),
      },
      {
        path: 'src/core.js',
        content: `import levelData from '../data/level.json';
export function bootCore() {
  const frames = [0, 1].map(n => './assets/' + String(n).padStart(2, '0') + '.webp');
  try { localStorage.setItem('slacking_best', String(levelData.rounds)); } catch {}
  const dl = document.createElement('a');
  dl.download = 'slacking-evolution-card.png';
  dl.setAttribute('download', 'slacking-badge.webp');
  window.gameReady?.();
  return frames;
}
export function openStore() {
  window.open('https://apps.apple.com/app/id1', '_blank');
}
export function finishGame() {
  window.gameEnd?.();
  openStore();
}
export function replayGame() {
  window.gameRetry?.();
}`,
      },
      {
        path: 'src/main.js',
        content: `import { bootCore, finishGame, openStore, replayGame } from 'core-kit';
const frames = bootCore();
window.__SL_TEST__ = { frames, finishGame, openStore, replayGame };
const bgm = new Audio('${wavMediaUrl}');
void bgm;`,
      },
      {
        path: 'vendor/nested-lib.js',
        content: `export const nestedTag = 'scoped-ok:' + String(import.meta.url || '');`,
      },
      {
        path: 'nested/entry.js',
        content: `import { nestedTag } from 'nested-helper';
window.__NESTED_TAG__ = nestedTag;`,
      },
    ]);

    // Verify default /export (without ?bundle=classic) preserves ESM/importmap for non-playable targets.
    const defaultExport = await loadGameExport(created.game.id, apiFetch);
    expect(defaultExport).not.toBeNull();
    expect(defaultExport!.html).toContain('type="importmap"');
    expect(defaultExport!.html).toContain('type="module"');

    const decoder = new TextDecoder('utf-8');
    for (const network of PLAYABLE_NETWORKS) {
      const pkg = await buildPlayablePackage(
        created.game.id,
        {
          orientation: 'landscape',
          ios: 'https://apps.apple.com/app/id1',
          android: 'https://play.google.com/store/apps/details?id=com.test',
          buttonText: 'Play Now',
          networkName: network.name,
          slug: 'slacking-test',
        },
        apiFetch,
      );

      expect({
        network: network.id,
        fails: pkg.checks.filter(c => c.tone === 'fail'),
      }).toEqual({ network: network.id, fails: [] });
      expect(pkg.checks.find(c => c.label === 'ES modules')).toMatchObject({ tone: 'ok' });
      expect(pkg.checks.find(c => c.label === 'Local files')).toMatchObject({ tone: 'ok' });
      expect(pkg.checks.find(c => c.label === 'External resources')).toMatchObject({ tone: 'ok' });
      expect(pkg.checks.find(c => c.label === 'localStorage')).toMatchObject({ tone: 'warn', notice: true });

      const raw = new Uint8Array(await pkg.blob.arrayBuffer());
      if (pkg.fileName.endsWith('.zip')) {
        const byName = await unzipArchive(raw);
        const indexHtml = decoder.decode(byName.get('index.html'));
        expect(indexHtml).not.toMatch(/type\s*=\s*["'](?:module|importmap)["']/i);
        expect(indexHtml).not.toContain('/motion-api/assets/');
        for (const [name, bytes] of byName) {
          if (/\.(?:html|css|js)$/i.test(name)) {
            expect(decoder.decode(bytes)).not.toContain('/motion-api/assets/');
          }
        }
        expect(byName.has('assets/00.webp')).toBe(true);
        expect(byName.has('assets/01.webp')).toBe(true);
        expect(byName.has('logic.js')).toBe(false);
        expect(byName.has('client.js')).toBe(false);
        for (const [name, bytes] of byName) {
          if (/\.(?:m?js|cjs)$/i.test(name)) {
            expect(() => parseAcorn(decoder.decode(bytes), { ecmaVersion: 'latest', sourceType: 'script' })).not.toThrow();
          }
        }
        for (const body of inlineScriptBodies(indexHtml)) {
          expect(() => parseAcorn(body, { ecmaVersion: 'latest', sourceType: 'script' })).not.toThrow();
        }
        if (network.id === 'google') {
          expect(indexHtml).toContain('name="ad.orientation" content="landscape"');
          expect(indexHtml).toContain('https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js');
          expect(indexHtml).toContain('ExitApi.exit(');
        }
        if (network.id === 'tiktok') {
          expect(indexHtml).toContain('https://sf16-muse-va.ibytedtos.com/obj/union-fe-nc-i18n/playable/sdk/playable-sdk.js');
          expect(indexHtml).toContain('window.openAppStore()');
          expect(JSON.parse(decoder.decode(byName.get('config.json')))).toEqual({
            playable_orientation: 2,
            playable_languages: ['zh', 'en'],
          });
        }
        if (network.id === 'douyin_playable') {
          expect(indexHtml).toContain('playableSDK.openAppStore');
          expect(JSON.parse(decoder.decode(byName.get('config.json')))).toEqual({
            playable_orientation: 2,
            playable_languages: ['zh', 'en'],
          });
        }
        if (network.id === 'tencent_playable') {
          expect(indexHtml).toContain('TencentGDT.NATIVE.doClick');
          expect(pkg.checks.find(c => c.label === 'Pure-ASCII filenames')).toMatchObject({ tone: 'ok' });
          expect(pkg.checks.find(c => c.label === 'Cross-origin tags')).toMatchObject({ tone: 'ok' });
        }
      } else {
        const html = decoder.decode(raw);
        expect(html).not.toMatch(/type\s*=\s*["'](?:module|importmap)["']/i);
        expect(html).not.toContain('/motion-api/assets/');
        expect(html).toContain('data:image/png;base64,');
        expect(html).toContain('data:audio/wav;base64,');
        expect(html).toContain('window.__OM_ASSETS__=');
        expect(html).toContain('"assets/00.webp"');
        expect(html).toContain('"assets/01.webp"');
        expect(html).not.toContain('"assets/cover.png"');
        expect(html).not.toContain('"logic.js"');
        expect(html).not.toContain('"client.js"');
        expect(html).toContain('scoped-ok:');
        expect(html).toContain('slacking_best');

        const scripts = inlineScriptBodies(html);
        expect(scripts.length).toBeGreaterThan(0);
        for (const body of scripts) {
          expect(() => parseAcorn(body, { ecmaVersion: 'latest', sourceType: 'script' })).not.toThrow();
        }

        // Verify the runtime window.__OM_ASSETS__ shim resolves dynamic sprite URLs with zero XHR.
        const assetMapScript = scripts.find(s => s.includes('window.__OM_ASSETS__='));
        expect(assetMapScript).toBeDefined();
        class FakeImg {
          private _src = '';
          get src() { return this._src; }
          set src(v: string) { this._src = v; }
          setAttribute(name: string, value: string) {
            if (name === 'src') this._src = value;
          }
        }
        const fakeWin: Record<string, unknown> = {
          fetch: async () => { throw new Error('unexpected real network fetch'); },
        };
        const ctx = vm.createContext({
          window: fakeWin,
          HTMLImageElement: FakeImg,
          HTMLMediaElement: undefined,
          HTMLSourceElement: undefined,
          atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
          Response: class {
            body: Uint8Array;
            status: number;
            headers: Record<string, string>;
            constructor(body: Uint8Array, init: { status: number; headers: Record<string, string> }) {
              this.body = body;
              this.status = init.status;
              this.headers = init.headers;
            }
          },
        });
        vm.runInContext(assetMapScript!, ctx);
        const img = new FakeImg();
        img.src = './assets/00.webp';
        expect(img.src.startsWith('data:image/webp;base64,')).toBe(true);
        const fetched = await (fakeWin.fetch as (u: string) => Promise<{ status: number; headers: Record<string, string>; body: Uint8Array }>)('./assets/01.webp');
        expect(fetched.status).toBe(200);
        expect(fetched.headers['Content-Type']).toBe('image/webp');
        expect(Buffer.from(fetched.body)).toEqual(TINY_WEBP);

        if (network.id === 'mintegral') {
          expect(pkg.checks.find(c => c.label === 'Mintegral hooks')).toMatchObject({ tone: 'ok' });
          expect(html).toContain('window.install');
        }
        if (network.id === 'moloco') {
          expect(pkg.checks.find(c => c.label === 'XMLHttpRequest')).toMatchObject({ tone: 'ok' });
          expect(html).toContain('FbPlayableAd.onCTAClick');
        }
      }
    }
  }, 30_000);

  it('switches Meta packages between 2 MB and 5 MB to ZIP automatically and fails above 5 MB', async () => {
    const { games, apiFetch } = await startLiveWorkspace();
    const created = await games.create({ prompt: 'Meta Auto Zip', orientation: 'portrait', playableAd: true, multiplayer: false });
    const { dir: gameDir } = await games.locate(created.game.id, true);
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });

    // ~2.2 MB incompressible WebP -> base64 single-HTML > 2 MB, raw ZIP ~2.2 MB < 5 MB
    const midWebp = createIncompressibleWebp(2_200_000);
    expect(midWebp.length).toBeGreaterThan(2 * 1024 * 1024);
    expect(midWebp.length).toBeLessThan(3 * 1024 * 1024);
    await writeFile(path.join(gameDir, 'assets/big-sprite.webp'), midWebp);
    await games.write(created.game.id, [{
      path: 'index.html',
      content: '<!DOCTYPE html><html><head><title>Meta</title></head><body><img src="./assets/big-sprite.webp"><button onclick="window.openStore()">Play</button></body></html>',
    }]);

    const midPkg = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id2',
      android: 'https://play.google.com/store/apps/details?id=com.meta',
      buttonText: 'Play',
      networkName: 'Meta (≤2 MB)',
      slug: 'meta-mid',
    }, apiFetch);

    expect(midPkg.fileName).toBe('meta-mid-meta.zip');
    expect(midPkg.limitBytes).toBe(5 * 1024 * 1024);
    expect(midPkg.checks.find(c => c.label === 'Package size')).toMatchObject({
      tone: 'ok',
      vars: expect.objectContaining({ limit: 5 }),
    });
    expect(midPkg.checks.filter(c => c.tone === 'fail')).toEqual([]);
    const midZip = await unzipArchive(new Uint8Array(await midPkg.blob.arrayBuffer()));
    const midSprite = midZip.get('assets/big-sprite.webp');
    expect(midSprite).toBeDefined();
    expect(Buffer.from(midSprite!)).toEqual(midWebp);

    // ~5.4 MB incompressible WebP -> exceeds Meta 5 MB ZIP cap
    clearPublishBundleCache();
    const overWebp = createIncompressibleWebp(5_400_000);
    expect(overWebp.length).toBeGreaterThan(5 * 1024 * 1024);
    await writeFile(path.join(gameDir, 'assets/big-sprite.webp'), overWebp);
    const overPkg = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id2',
      android: 'https://play.google.com/store/apps/details?id=com.meta',
      buttonText: 'Play',
      networkName: 'Meta (≤2 MB)',
      slug: 'meta-over',
    }, apiFetch);

    expect(overPkg.fileName).toBe('meta-over-meta.zip');
    expect(overPkg.limitBytes).toBe(5 * 1024 * 1024);
    expect(overPkg.checks.find(c => c.label === 'Package size')).toMatchObject({
      tone: 'fail',
      vars: expect.objectContaining({ limit: 5 }),
    });
  }, 30_000);

  it('reports honest failures for unbundled CDN ESM, missing assets, commented Mintegral hooks, Moloco XHR, and export errors', async () => {
    const { games, apiFetch } = await startLiveWorkspace();

    const badGame = await games.create({ prompt: 'Honest Failures', orientation: 'portrait', playableAd: true, multiplayer: false });
    await games.write(badGame.game.id, [{
      path: 'index.html',
      content: `<!DOCTYPE html>
<html><head><title>Bad</title></head><body>
  <img src="/motion-api/assets/missing-id/versions/v1/media">
  <script type="module">
    import confetti from 'https://cdn.example.com/confetti.mjs';
    void confetti;
  </script>
  <script>
    // window.gameReady(); window.gameEnd(); window.gameRetry();
    var req = new XMLHttpRequest();
    window.openStore();
  </script>
</body></html>`,
    }]);

    const mintegralPkg = await buildPlayablePackage(badGame.game.id, {
      orientation: 'portrait',
      ios: '',
      android: '',
      buttonText: 'Play',
      networkName: 'Mintegral',
      slug: 'bad-mtg',
    }, apiFetch);
    expect(mintegralPkg.checks.find(c => c.label === 'ES modules')).toMatchObject({ tone: 'fail' });
    expect(mintegralPkg.checks.find(c => c.label === 'External resources')).toMatchObject({ tone: 'fail' });
    expect(mintegralPkg.checks.find(c => c.label === 'Local files')).toMatchObject({ tone: 'fail' });
    expect(mintegralPkg.checks.find(c => c.label === 'Mintegral hooks')).toMatchObject({
      tone: 'warn',
      notice: true,
    });

    const molocoPkg = await buildPlayablePackage(badGame.game.id, {
      orientation: 'portrait',
      ios: '',
      android: '',
      buttonText: 'Play',
      networkName: 'Moloco',
      slug: 'bad-moloco',
    }, apiFetch);
    expect(molocoPkg.checks.find(c => c.label === 'XMLHttpRequest')).toMatchObject({ tone: 'fail' });

    await expect(
      buildPlayablePackage(
        badGame.game.id,
        {
          orientation: 'portrait',
          ios: '',
          android: '',
          buttonText: 'Play',
          networkName: 'AppLovin',
          slug: 'err-413',
        },
        async () => new Response(JSON.stringify({ error: 'Package too large' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    ).rejects.toThrow(/Package too large/);

    await expect(
      buildPlayablePackage(
        badGame.game.id,
        {
          orientation: 'portrait',
          ios: '',
          android: '',
          buttonText: 'Play',
          networkName: 'AppLovin',
          slug: 'err-500',
        },
        async () => new Response('Export boom', { status: 500 }),
      ),
    ).rejects.toThrow(/Could not export the game \(500\)/);
  });

  it('normalizes URL, Request, and absolute baseURI inputs in the embedded asset-map shim for dynamic import.meta.url loads', async () => {
    const { games, apiFetch } = await startLiveWorkspace();
    const created = await games.create({ prompt: 'Dynamic import.meta.url', orientation: 'portrait', playableAd: true, multiplayer: false });
    const { dir: gameDir } = await games.locate(created.game.id, true);
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });
    await writeFile(path.join(gameDir, 'assets/hero.webp'), TINY_WEBP);
    await writeFile(path.join(gameDir, 'assets/boss.webp'), TINY_WEBP);

    await games.write(created.game.id, [
      {
        path: 'index.html',
        content: '<!DOCTYPE html><html><head><title>MetaUrl</title></head><body><button onclick="window.openStore()">Play</button><script type="module" src="./client.js"></script></body></html>',
      },
      {
        path: 'client.js',
        content: `export async function runAssetChecks() {
  const heroName = 'hero';
  const bossName = 'boss';
  const heroUrl = new URL('./assets/' + heroName + '.webp', import.meta.url);
  const bossUrl = new URL('./assets/' + bossName + '.webp', import.meta.url);

  const imgFromUrl = new HTMLImageElement();
  imgFromUrl.src = heroUrl;

  const imgFromAttr = new HTMLImageElement();
  imgFromAttr.setAttribute('src', bossUrl);

  const imgFromAbsString = new HTMLImageElement();
  imgFromAbsString.src = heroUrl.href;

  const resFromUrl = await window.fetch(heroUrl);
  const resFromRequest = await window.fetch(new Request(bossUrl));
  const resFromAbsString = await window.fetch(bossUrl.href);

  return {
    imgFromUrl: imgFromUrl.src,
    imgFromAttr: imgFromAttr.src,
    imgFromAbsString: imgFromAbsString.src,
    urlBytes: Array.from(resFromUrl.body),
    urlMime: resFromUrl.headers['Content-Type'],
    reqBytes: Array.from(resFromRequest.body),
    strBytes: Array.from(resFromAbsString.body),
  };
}
window.__runAssetChecks = runAssetChecks;
`,
      },
    ]);

    const pkg = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id3',
      android: 'https://play.google.com/store/apps/details?id=com.metaurl',
      buttonText: 'Play',
      networkName: 'AppLovin',
      slug: 'meta-url-dynamic',
    }, apiFetch);

    expect(pkg.checks.filter(c => c.tone === 'fail')).toEqual([]);
    const html = await pkg.blob.text();
    const scripts = inlineScriptBodies(html);
    const assetMapScript = scripts.find(s => s.includes('window.__OM_ASSETS__='));
    const gameScript = scripts.find(s => s.includes('__runAssetChecks'));
    expect(assetMapScript).toBeDefined();
    expect(gameScript).toBeDefined();

    for (const baseURI of [
      'https://preview.example.com/ads/campaign/index.html',
      'file:///tmp/playable-creative/index.html',
    ]) {
      class FakeImg {
        private _src = '';
        get src(): unknown { return this._src; }
        set src(v: unknown) { this._src = String(v); }
        setAttribute(name: string, value: unknown) {
          if (name.toLowerCase() === 'src') this._src = String(value);
        }
      }
      class FakeRequest {
        url: string;
        constructor(input: string | URL) {
          this.url = typeof input === 'string' ? input : input.href;
        }
      }
      const passthroughFetches: string[] = [];
      const fakeWin: Record<string, unknown> = {
        fetch: async (input: string | URL | FakeRequest) => {
          const raw = typeof input === 'string' ? input : 'href' in input ? input.href : input.url;
          passthroughFetches.push(raw);
          return { status: 404, headers: { 'Content-Type': 'text/plain' }, body: new Uint8Array() };
        },
      };
      const ctx = vm.createContext({
        window: fakeWin,
        document: { baseURI },
        location: { href: baseURI },
        URL,
        Request: FakeRequest,
        HTMLImageElement: FakeImg,
        HTMLMediaElement: undefined,
        HTMLSourceElement: undefined,
        atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
        Response: class {
          body: Uint8Array;
          status: number;
          headers: Record<string, string>;
          constructor(body: Uint8Array, init: { status: number; headers: Record<string, string> }) {
            this.body = body;
            this.status = init.status;
            this.headers = init.headers;
          }
        },
      });
      vm.runInContext(assetMapScript!, ctx);
      vm.runInContext(gameScript!, ctx);

      const res = await (fakeWin.__runAssetChecks as () => Promise<{
        imgFromUrl: string;
        imgFromAttr: string;
        imgFromAbsString: string;
        urlBytes: number[];
        urlMime: string;
        reqBytes: number[];
        strBytes: number[];
      }>)();

      expect(res.imgFromUrl.startsWith('data:image/webp;base64,')).toBe(true);
      expect(res.imgFromAttr.startsWith('data:image/webp;base64,')).toBe(true);
      expect(res.imgFromAbsString.startsWith('data:image/webp;base64,')).toBe(true);
      expect(res.urlMime).toBe('image/webp');
      expect(Buffer.from(res.urlBytes)).toEqual(TINY_WEBP);
      expect(Buffer.from(res.reqBytes)).toEqual(TINY_WEBP);
      expect(Buffer.from(res.strBytes)).toEqual(TINY_WEBP);
      expect(passthroughFetches).toEqual([]);

      // Genuinely external hosts, out-of-base-dir paths, and data:/blob: URIs must NOT be intercepted.
      const fetchFn = fakeWin.fetch as (u: unknown) => Promise<{ status: number }>;
      const externalRes = await fetchFn('https://cdn.other.com/assets/hero.webp');
      expect(externalRes.status).toBe(404);
      const outsideDirUrl = baseURI.startsWith('file:')
        ? 'file:///other-dir/assets/hero.webp'
        : 'https://preview.example.com/other/assets/hero.webp';
      const outsideRes = await fetchFn(new URL(outsideDirUrl));
      expect(outsideRes.status).toBe(404);
      const dataRes = await fetchFn('data:image/webp;base64,AA==');
      expect(dataRes.status).toBe(404);
      const blobRes = await fetchFn('blob:https://preview.example.com/1234');
      expect(blobRes.status).toBe(404);
      expect(passthroughFetches).toEqual([
        'https://cdn.other.com/assets/hero.webp',
        outsideDirUrl,
        'data:image/webp;base64,AA==',
        'blob:https://preview.example.com/1234',
      ]);

      const extImg = new FakeImg();
      extImg.src = 'https://cdn.other.com/assets/hero.webp';
      expect(extImg.src).toBe('https://cdn.other.com/assets/hero.webp');
    }
  });

  it('audits separate JS files in ZIP packages for external CDN fetches while allowing official ad SDKs and ignoring comments', async () => {
    const { games, apiFetch } = await startLiveWorkspace();
    const created = await games.create({ prompt: 'JS External Fetch ZIP', orientation: 'portrait', playableAd: true, multiplayer: false });
    const { dir: gameDir } = await games.locate(created.game.id, true);
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });
    const midWebp = createIncompressibleWebp(2_200_000);
    await writeFile(path.join(gameDir, 'assets/big-sprite.webp'), midWebp);

    await games.write(created.game.id, [
      {
        path: 'index.html',
        content: '<!DOCTYPE html><html><head><title>ZipAudit</title></head><body><img src="./assets/big-sprite.webp"><button onclick="window.openStore()">Play</button><script src="./client.js"></script></body></html>',
      },
      {
        path: 'client.js',
        content: `// fetch('https://commented-only.example.com/ignored.json');
window.bootExternal = function() {
  return fetch('https://cdn.example.com/remote-config.json');
};
`,
      },
    ]);

    for (const networkName of ['Google Ads', 'TikTok / Pangle', 'Meta (≤2 MB)']) {
      const pkg = await buildPlayablePackage(created.game.id, {
        orientation: 'portrait',
        ios: 'https://apps.apple.com/app/id4',
        android: 'https://play.google.com/store/apps/details?id=com.zipaudit',
        buttonText: 'Play',
        networkName,
        slug: 'zip-js-audit',
      }, apiFetch);

      expect(pkg.fileName.endsWith('.zip')).toBe(true);
      const extCheck = pkg.checks.find(c => c.label === 'External resources');
      expect(extCheck).toMatchObject({
        tone: 'fail',
        vars: { hosts: 'cdn.example.com' },
      });
    }

    // Once the external fetch is commented out, ZIP packages report zero external hosts (allowing exitapi.js / playable-sdk.js).
    clearPublishBundleCache();
    await games.write(created.game.id, [
      {
        path: 'client.js',
        content: `// fetch('https://cdn.example.com/commented-out.json');
window.bootLocal = function() { return true; };
`,
      },
    ]);
    const cleanGoogle = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id4',
      android: 'https://play.google.com/store/apps/details?id=com.zipaudit',
      buttonText: 'Play',
      networkName: 'Google Ads',
      slug: 'zip-js-clean',
    }, apiFetch);
    expect(cleanGoogle.checks.find(c => c.label === 'External resources')).toMatchObject({
      tone: 'ok',
      value: 'None besides exitapi.js',
    });
  });

  it('preserves synchronous <head> classic script execution order before body inline scripts in single-HTML packages', async () => {
    const { games, apiFetch } = await startLiveWorkspace();
    const created = await games.create({ prompt: 'Head Classic Order', orientation: 'portrait', playableAd: true, multiplayer: false });
    await games.write(created.game.id, [
      {
        path: 'index.html',
        content: `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Head Order</title>
  <script src="./head-config.js"></script>
</head>
<body>
  <button id="cta" onclick="window.openStore()">Install</button>
  <script>
    window.__READ_IN_BODY__ = window.__HEAD_CONFIG__ ? window.__HEAD_CONFIG__.multiplier * 7 : -1;
  </script>
  <script defer src="./deferred.js"></script>
</body>
</html>`,
      },
      { path: 'head-config.js', content: 'window.__HEAD_CONFIG__ = { multiplier: 3 };' },
      { path: 'deferred.js', content: 'window.__DEFERRED_OBSERVED__ = window.__READ_IN_BODY__;' },
    ]);

    const pkg = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id5',
      android: 'https://play.google.com/store/apps/details?id=com.headorder',
      buttonText: 'Install',
      networkName: 'AppLovin',
      slug: 'head-order',
    }, apiFetch);

    expect(pkg.checks.filter(c => c.tone === 'fail')).toEqual([]);
    const html = await pkg.blob.text();
    const scripts = inlineScriptBodies(html);
    const headIdx = scripts.findIndex(s => s.includes('__HEAD_CONFIG__') && s.includes('multiplier'));
    const bodyIdx = scripts.findIndex(s => s.includes('__READ_IN_BODY__'));
    const deferIdx = scripts.findIndex(s => s.includes('__DEFERRED_OBSERVED__'));
    expect(headIdx).toBeGreaterThanOrEqual(0);
    expect(bodyIdx).toBeGreaterThan(headIdx);
    expect(deferIdx).toBeGreaterThan(bodyIdx);

    const fakeWin: Record<string, unknown> = { navigator: { userAgent: 'iPhone' } };
    const ctx = vm.createContext({ window: fakeWin, navigator: fakeWin.navigator });
    for (const s of scripts) vm.runInContext(s, ctx);
    expect(fakeWin.__READ_IN_BODY__).toBe(21);
    expect(fakeWin.__DEFERRED_OBSERVED__).toBe(21);
  });

  it('inlines HTML srcset and maps dynamic srcset, Audio, Image, and XMLHttpRequest in the asset-map shim without violating Moloco XHR bans', async () => {
    const { games, apiFetch } = await startLiveWorkspace();
    const created = await games.create({ prompt: 'Srcset Audio XHR', orientation: 'portrait', playableAd: true, multiplayer: false });
    const { dir: gameDir } = await games.locate(created.game.id, true);
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });
    await writeFile(path.join(gameDir, 'assets/hero-1x.webp'), TINY_WEBP);
    await writeFile(path.join(gameDir, 'assets/hero-2x.webp'), TINY_WEBP);
    await writeFile(path.join(gameDir, 'assets/sfx.wav'), makeTinyWav());

    await games.write(created.game.id, [
      {
        path: 'index.html',
        content: `<!DOCTYPE html>
<html><head><title>Media</title></head><body>
  <picture>
    <source srcset="./assets/hero-2x.webp 2x">
    <img id="hero" src="./assets/hero-1x.webp" srcset="./assets/hero-1x.webp 1x, ./assets/hero-2x.webp 2x">
  </picture>
  <button onclick="window.openStore()">Play</button>
  <script>
    window.__MEDIA_PATHS__ = ['hero-1x', 'hero-2x'].map(n => './assets/' + n + '.webp');
    window.__AUDIO_PATH__ = './assets/' + 'sfx' + '.wav';
  </script>
</body></html>`,
      },
    ]);

    const applovinPkg = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id6',
      android: 'https://play.google.com/store/apps/details?id=com.media',
      buttonText: 'Play',
      networkName: 'AppLovin',
      slug: 'media-applovin',
    }, apiFetch);
    expect(applovinPkg.checks.filter(c => c.tone === 'fail')).toEqual([]);
    const html = await applovinPkg.blob.text();
    expect(html).not.toContain('./assets/hero-1x.webp 1x');
    expect(html).not.toContain('./assets/hero-2x.webp 2x');
    expect(html).toMatch(/srcset="data:image\/webp;base64,[^"]+ 1x, data:image\/webp;base64,[^"]+ 2x"/);
    expect(html).toMatch(/<source\b[^>]*srcset="data:image\/webp;base64,[^"]+ 2x"/);

    const shimScript = inlineScriptBodies(html).find(s => s.includes('window.__OM_ASSETS__='));
    expect(shimScript).toBeDefined();

    class FakeImg {
      private _src = '';
      private _srcset = '';
      get src() { return this._src; }
      set src(v: string) { this._src = v; }
      get srcset() { return this._srcset; }
      set srcset(v: string) { this._srcset = v; }
      setAttribute(name: string, val: string) {
        if (name.toLowerCase() === 'src') this._src = val;
        if (name.toLowerCase() === 'srcset') this._srcset = val;
      }
    }
    class FakeAudio {
      passedSrc?: string;
      constructor(src?: string) { this.passedSrc = src; }
    }
    class FakeXHR {
      openedUrl = '';
      open(_method: string, url: string) { this.openedUrl = url; }
    }
    const fakeWin: Record<string, unknown> = { Audio: FakeAudio, Image: FakeImg, XMLHttpRequest: FakeXHR };
    const ctx = vm.createContext({
      window: fakeWin,
      HTMLImageElement: FakeImg,
      HTMLSourceElement: FakeImg,
      HTMLMediaElement: undefined,
      Audio: FakeAudio,
      Image: FakeImg,
      XMLHttpRequest: FakeXHR,
      document: { baseURI: 'https://ads.example.com/ad/index.html' },
      URL,
    });
    vm.runInContext(shimScript!, ctx);

    const a = new (fakeWin.Audio as typeof FakeAudio)('./assets/sfx.wav');
    expect(a.passedSrc?.startsWith('data:audio/wav;base64,')).toBe(true);
    const img = new (fakeWin.Image as typeof FakeImg)();
    img.srcset = './assets/hero-1x.webp 1x, ./assets/hero-2x.webp 2x';
    expect(img.srcset).toMatch(/^data:image\/webp;base64,[^ ]+ 1x, data:image\/webp;base64,[^ ]+ 2x$/);
    const xhr = new FakeXHR();
    xhr.open('GET', './assets/hero-1x.webp');
    expect(xhr.openedUrl.startsWith('data:image/webp;base64,')).toBe(true);

    // Moloco must NOT emit XMLHttpRequest in the asset shim so its XHR ban stays clean.
    const molocoPkg = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id6',
      android: 'https://play.google.com/store/apps/details?id=com.media',
      buttonText: 'Play',
      networkName: 'Moloco',
      slug: 'media-moloco',
    }, apiFetch);
    expect(molocoPkg.checks.filter(c => c.tone === 'fail')).toEqual([]);
    expect(molocoPkg.checks.find(c => c.label === 'XMLHttpRequest')).toMatchObject({ tone: 'ok' });
    expect(await molocoPkg.blob.text()).not.toContain('XMLHttpRequest');
  });

  it('audits all text assets (JSON, GLTF, atlas, SVG) in ZIP packages for external hosts and remaps Tencent non-ASCII paths', async () => {
    const { games, apiFetch } = await startLiveWorkspace();
    const created = await games.create({ prompt: 'Text Asset Audit', orientation: 'portrait', playableAd: true, multiplayer: false });
    const { dir: gameDir } = await games.locate(created.game.id, true);
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });
    await writeFile(path.join(gameDir, 'assets/英雄.png'), TINY_PNG);
    await writeFile(path.join(gameDir, 'assets/scene.gltf'), JSON.stringify({
      asset: { version: '2.0' },
      images: [
        { uri: 'https://cdn-model.example.com/tex.png' },
        { uri: '//cdn-proto.example.com/norm.png' },
      ],
    }));
    await writeFile(
      path.join(gameDir, 'assets/icon.svg'),
      `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- https://commented-only.example.com/ignored.png -->
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle r="8"/></svg>`,
    );
    await games.write(created.game.id, [{
      path: 'index.html',
      content: '<!DOCTYPE html><html><head><title>Audit</title></head><body><img src="./assets/英雄.png"><img src="./assets/icon.svg"><button onclick="window.openStore()">Go</button></body></html>',
    }]);

    for (const networkName of ['Google Ads', 'TikTok / Pangle', 'Douyin / OceanEngine', 'Tencent Ads / YLH']) {
      const pkg = await buildPlayablePackage(created.game.id, {
        orientation: 'portrait',
        ios: 'https://apps.apple.com/app/id7',
        android: 'https://play.google.com/store/apps/details?id=com.audit',
        buttonText: 'Go',
        networkName,
        slug: 'zip-text-audit',
      }, apiFetch);
      const ext = pkg.checks.find(c => c.label === 'External resources');
      expect(ext?.tone).toBe('fail');
      expect(String(ext?.vars?.hosts)).toContain('cdn-model.example.com');
      expect(String(ext?.vars?.hosts)).toContain('cdn-proto.example.com');
      expect(String(ext?.vars?.hosts)).not.toContain('commented-only.example.com');
      expect(String(ext?.vars?.hosts)).not.toContain('w3.org');
    }

    // Replace remote & protocol-relative URIs with local asset -> all ZIP checks pass, including SVG comments/DOCTYPE & Tencent pure-ASCII remapping.
    clearPublishBundleCache();
    await writeFile(path.join(gameDir, 'assets/scene.gltf'), JSON.stringify({
      asset: { version: '2.0' },
      images: [{ uri: './icon.svg' }],
    }));
    const tencentClean = await buildPlayablePackage(created.game.id, {
      orientation: 'portrait',
      ios: 'https://apps.apple.com/app/id7',
      android: 'https://play.google.com/store/apps/details?id=com.audit',
      buttonText: 'Go',
      networkName: 'Tencent Ads / YLH',
      slug: 'zip-tencent-clean',
    }, apiFetch);
    expect(tencentClean.checks.filter(c => c.tone === 'fail')).toEqual([]);
    expect(tencentClean.checks.find(c => c.label === 'Pure-ASCII filenames')).toMatchObject({ tone: 'ok' });
    expect(tencentClean.checks.find(c => c.label === 'Cross-origin tags')).toMatchObject({ tone: 'ok' });
    const tencentZip = await unzipArchive(new Uint8Array(await tencentClean.blob.arrayBuffer()));
    expect([...tencentZip.keys()].every(name => /^[\x20-\x7e]+$/.test(name))).toBe(true);
  });
});
