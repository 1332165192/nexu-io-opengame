// @vitest-environment happy-dom
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildPlatformPackage,
  buildPlatformZip,
  buildPlayable,
  loadGameDirectory,
  loadGameHtml,
  reassemblePartFiles,
  rewritePlayableHtml,
  splitInlineScripts,
  zipDeflate,
  zipStore,
} from './gamePackage';
import { PLAYABLE_NETWORKS, playableNetwork } from './playableNetworks';

function readZipEntries(zip: Uint8Array): Map<string, { method: number; text: string; bytes: Uint8Array }> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const out = new Map<string, { method: number; text: string; bytes: Uint8Array }>();
  let offset = 0;
  while (offset + 30 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zip.subarray(offset + 30, offset + 30 + nameLen));
    const raw = zip.subarray(offset + 30 + nameLen + extraLen, offset + 30 + nameLen + extraLen + compSize);
    const bytes = method === 8 ? new Uint8Array(inflateRawSync(raw)) : new Uint8Array(raw);
    out.set(name, { method, text: decoder.decode(bytes), bytes });
    offset += 30 + nameLen + extraLen + compSize;
  }
  return out;
}

const GAME = '<!DOCTYPE html><html><head><title>t</title></head><body><button onclick="openStore(1)">x</button><script>function openStore(s){window.mraid&&mraid.open("a")}</script></body></html>';
const loaded = { html: GAME, inlined: 2, missing: [] };

describe('gamePackage', () => {
  it('writes a valid stored zip', () => {
    const zip = zipStore([{ name: 'index.html', data: 'hello' }, { name: 'config.json', data: '{}' }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    // CRC-32 of "hello"
    expect(view.getUint32(14, true)).toBe(0x3610a686);
  });

  it('routes the store button to each network CTA', () => {
    for (const network of PLAYABLE_NETWORKS) {
      const { html, rewrites, injectedButton } = rewritePlayableHtml({ html: GAME, network, ios: 'https://apps.apple.com/app/id1', buttonText: 'Download' });
      expect(rewrites).toBe(1);
      expect(injectedButton).toBe(false);
      expect(html).toContain(network.ctaCode);
      expect(html).not.toContain('function openStore(');
      const hasMraid = html.includes('<script src="mraid.js"></script>');
      expect(hasMraid).toBe(['mraid', 'applovin', 'liftoff'].includes(network.id));
    }
  });

  it('adds a store button when the game has none', () => {
    const { html, injectedButton } = rewritePlayableHtml({ html: '<html><head></head><body></body></html>', network: playableNetwork('meta')!, buttonText: 'Download' });
    expect(injectedButton).toBe(true);
    expect(html).toContain('id="om-cta"');
  });

  it('measures the real file and flags a package over the limit', () => {
    const big = { ...loaded, html: GAME.replace('<title>t</title>', `<title>${'x'.repeat(2.2 * 1024 * 1024)}</title>`) };
    const meta = buildPlayable(big, { networkName: 'Meta (≤2 MB)', slug: 'g', ios: 'https://a', android: 'https://b', buttonText: 'Download' });
    expect(meta.checks[0]).toMatchObject({ label: 'Package size', tone: 'fail' });
    expect(meta.bytes).toBe(meta.blob.size);
    const tiktok = buildPlayable(loaded, { networkName: 'TikTok / Pangle', slug: 'g', ios: 'https://a', buttonText: 'Download' });
    expect(tiktok.fileName).toBe('g-tiktok.zip');
    expect(tiktok.checks.find(check => check.label === 'config.json')?.tone).toBe('ok');
  });

  it('moves inline scripts into files for Xiaohongshu and counts inline handlers', () => {
    const split = splitInlineScripts(GAME);
    expect(split.scripts).toHaveLength(1);
    expect(split.html).toContain('src="script-1.js"');
    expect(split.inlineHandlers).toBe(1);
    const zip = buildPlatformZip(loaded, 'douyin', 'g');
    expect(zip.limitBytes).toBe(8 * 1024 * 1024);
    expect(zip.checks[0]).toMatchObject({ label: 'Package size', tone: 'ok' });
  });

  it.each(['xiaohongshu', 'douyin'] as const)('flags actual %s archives exceeding 8 MB', target => {
    const normal = buildPlatformZip(loaded, target, 'g');
    expect(normal.limitBytes).toBe(8 * 1024 * 1024);
    // Multi-byte text and ZIP entry headers count towards the downloaded size.
    const oversized = buildPlatformZip({ ...loaded, html: `<html><body>${'月'.repeat(3 * 1024 * 1024)}</body></html>` }, target, 'g');
    expect(oversized.bytes).toBe(oversized.blob.size);
    expect(oversized.bytes).toBeGreaterThan(8 * 1024 * 1024);
    expect(oversized.checks[0]).toMatchObject({ label: 'Package size', tone: 'fail' });
  });

  it('inlines the actual local game scripts, styles and images and reports missing files', async () => {
    const source = '<html><head><link rel="stylesheet" href="style.css"></head><body><img src="assets/icon.svg"><script src="client.js"></script><audio src="missing.mp3"></audio></body></html>';
    const files: Record<string, [string, string]> = {
      'index.html': [source, 'text/html'],
      'style.css': ['canvas { display: block; }', 'text/css'],
      'client.js': ['window.gameLoaded = true;', 'text/javascript'],
      'assets/icon.svg': ['<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml'],
    };
    const result = await loadGameHtml('game-id', async input => {
      const file = String(input).split('/play/')[1];
      const value = files[file];
      return value ? new Response(value[0], { headers: { 'content-type': value[1] } }) : new Response('', { status: 404 });
    });
    expect(result.inlined).toBe(3);
    expect(result.missing).toEqual(['missing.mp3']);
    expect(result.html).toContain('<style>canvas { display: block; }</style>');
    expect(result.html).toContain('window.gameLoaded = true;');
    expect(result.html).toContain('data:image/svg+xml;base64,');
    expect(result.html).not.toContain('src="client.js"');
    expect(buildPlatformZip(result, 'itch', 'g').checks).toContainEqual(expect.objectContaining({ label: 'Local files', tone: 'fail' }));
  });

  it('compresses compressible assets with Deflate (method 8) and keeps already-compressed binaries stored', async () => {
    const repetitive = JSON.stringify({ level: Array.from({ length: 400 }, (_, i) => ({ id: i, kind: 'tile' })) });
    const fakePng = new Uint8Array(300).fill(0x89);
    const zip = await zipDeflate([
      { name: 'assets/level.json', data: repetitive },
      { name: 'assets/icon.png', data: fakePng },
    ]);
    const entries = readZipEntries(zip);
    expect(entries.get('assets/level.json')?.method).toBe(8);
    expect(entries.get('assets/level.json')?.text).toBe(repetitive);
    expect(entries.get('assets/icon.png')?.method).toBe(0);
    expect(entries.get('assets/icon.png')?.bytes).toEqual(fakePng);
    expect(zip.byteLength).toBeLessThan(repetitive.length);
  });

  it('reassembles split .part0/.part1 files and clears the chunk shim map in index.html', () => {
    const enc = new TextEncoder();
    const map = new Map<string, Uint8Array>([
      ['index.html', enc.encode('<script>var MAP={"assets/big.json":["big.json.part0","big.json.part1"]};</script>')],
      ['assets/big.json.part1', enc.encode(',"ok":true}')],
      ['assets/big.json.part0', enc.encode('{"part":1')],
    ]);
    const count = reassemblePartFiles(map);
    expect(count).toBe(1);
    expect(map.has('assets/big.json.part0')).toBe(false);
    expect(map.has('assets/big.json.part1')).toBe(false);
    expect(new TextDecoder().decode(map.get('assets/big.json'))).toBe('{"part":1,"ok":true}');
    expect(new TextDecoder().decode(map.get('index.html'))).toContain('var MAP={};');
  });

  it('packages multi-file game directories with chunk reassembly and non-colliding Xiaohongshu scripts', async () => {
    const indexHtml = '<!DOCTYPE html><html><head><title>3D</title></head><body><script>var MAP={"assets/internal/0f.json":["0f.json.part0","0f.json.part1"]};window.boot=1;</script><script src="script-1.js"></script></body></html>';
    const disk: Record<string, string> = {
      'index.html': indexHtml,
      'script-1.js': 'console.log("existing");',
      'assets/internal/0f.json.part0': '{"mesh":[',
      'assets/internal/0f.json.part1': '1,2,3]}',
      'game.json': '{"meta":true}',
      'publish/ignore.txt': 'ignored',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({
          files: Object.keys(disk).map(path => ({ path, bytes: disk[path].length })),
        }), { headers: { 'content-type': 'application/json' } });
      }
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk
        ? new Response(disk[rel], { headers: { 'content-type': 'application/octet-stream' } })
        : new Response('', { status: 404 });
    };

    const dir = await loadGameDirectory('game-3d', fetchMock);
    expect(dir).not.toBeNull();
    expect(dir!.missing).toEqual([]);
    expect(dir!.files.has('game.json')).toBe(false);
    expect(dir!.files.has('publish/ignore.txt')).toBe(false);
    expect(dir!.files.has('assets/internal/0f.json')).toBe(true);

    const pkg = await buildPlatformPackage('game-3d', 'xiaohongshu', 'goose-3d', fetchMock);
    expect(pkg.fileName).toBe('goose-3d-xiaohongshu.zip');
    expect(pkg.checks.some(c => c.tone === 'fail')).toBe(false);
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    // Existing script-1.js must remain intact; extracted inline script uses script-2.js.
    expect(entries.get('script-1.js')?.text).toBe('console.log("existing");');
    expect(entries.get('script-2.js')?.text).toContain('var MAP={};');
    expect(entries.get('index.html')?.text).toContain('src="script-2.js"');
    expect(entries.get('assets/internal/0f.json')?.text).toBe('{"mesh":[1,2,3]}');
  });
});
