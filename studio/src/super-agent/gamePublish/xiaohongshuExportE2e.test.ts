// @vitest-environment node
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import { gameHttp, GameProjects } from '../../../../game-projects.ts';
import { AssetLibrary } from '../../../../gateway/asset-library.ts';
import { clearPublishBundleCache } from '../../../../gateway/web-publish-bundle.ts';
import { WorkspaceStore } from '../../../../workspace.ts';
import { buildPlatformPackage, unzipArchive } from './gamePackage';

describe('Xiaohongshu Mini Tool /export?bundle=es2017 end-to-end packaging', () => {
  it('bundles ESM + importmap + ES2020 + AssetLibrary media into a clean ES2017 ZIP and rejects unsupported bundle modes and raw .wav files', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-xhs-e2e-'));
    const store = new WorkspaceStore(workspace);
    const library = new AssetLibrary(store);
    const games = new GameProjects(workspace);
    const server = createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const handled = await gameHttp(req, res, url, workspace, async () => ({}));
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    clearPublishBundleCache();

    try {
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      const sourcePng = path.join(workspace, 'hero.png');
      await writeFile(sourcePng, pngBytes);
      const prepared = await library.prepare(sourcePng);
      const asset = await store.lock(() => library.addLocked(prepared, {
        name: 'Hero Sprite',
        version: { source: 'generated', name: 'Hero Sprite' },
      }));
      const version = asset.versions[0];
      const mediaUrl = `/motion-api/assets/${asset.id}/versions/${version.id}/media`;

      const { game } = await games.create({
        prompt: 'Star Dash XHS',
        genre: 'casual',
        multiplayer: false,
      });
      await games.write(game.id, [
        {
          path: 'index.html',
          content: [
            '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Star Dash</title>',
            '<script type="importmap">{"imports":{"core":"./src/core.js"}}</script>',
            '</head><body>',
            `<img id="hero" src="${mediaUrl}">`,
            '<script>window.__bootScore = ({ score: 10 })?.score ?? 0;</script>',
            '<script type="module" src="./main.js"></script>',
            '</body></html>',
          ].join('\n'),
        },
        {
          path: 'src/core.js',
          content: 'export const label = (cfg) => cfg?.title ?? "Star Dash";\n',
        },
        {
          path: 'main.js',
          content: [
            'import { label } from "core";',
            `window.__hero = "${mediaUrl}";`,
            'try { window.__title = label({ title: "星际冲刺" }); } catch { window.__title = "fallback"; }',
          ].join('\n'),
        },
      ]);

      // Invalid bundle query returns HTTP 400 cleanly.
      const invalidRes = await fetch(`${origin}/motion-api/games/${encodeURIComponent(game.id)}/export?bundle=bogus`);
      expect(invalidRes.status).toBe(400);

      const realHttpFetch: typeof fetch = (input, init) => {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        return fetch(raw.startsWith('/') ? `${origin}${raw}` : raw, init);
      };

      const pkg = await buildPlatformPackage(game.id, 'xiaohongshu', 'star-dash', realHttpFetch);
      expect(pkg.fileName).toBe('star-dash-xiaohongshu.zip');
      expect(pkg.checks.filter(c => c.tone === 'fail')).toEqual([]);
      expect(pkg.checks.find(c => c.label === 'ES modules')?.tone).toBe('ok');
      expect(pkg.checks.find(c => c.label === 'ES2017')?.tone).toBe('ok');
      expect(pkg.checks.find(c => c.label === 'External resources')?.tone).toBe('ok');

      const extracted = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
      const decoder = new TextDecoder('utf-8');
      const html = decoder.decode(extracted.get('index.html')!);
      expect(extracted.has('_om_es2017_polyfill.js')).toBe(true);
      expect(extracted.has('script-1.js')).toBe(true);
      expect(extracted.has(`_shared-assets/${asset.id}-${version.id}.png`)).toBe(true);
      expect(html).not.toContain('type="module"');
      expect(html).not.toContain('importmap');
      expect(html).not.toContain('og:image');
      expect(html).not.toContain('/motion-api/assets/');

      for (const [name, bytes] of extracted.entries()) {
        if (!name.endsWith('.js')) continue;
        expect(() => parse(decoder.decode(bytes), { ecmaVersion: 2017, sourceType: 'script' })).not.toThrow();
      }

      // Adding a raw .wav file fails Xiaohongshu's verified Builder Hub extension whitelist preflight.
      const { dir } = await games.locate(game.id);
      await mkdir(path.join(dir, 'assets'), { recursive: true });
      await writeFile(path.join(dir, 'assets/jump.wav'), Buffer.from('RIFF....WAVE'));
      clearPublishBundleCache();
      const wavPkg = await buildPlatformPackage(game.id, 'xiaohongshu', 'star-dash', realHttpFetch);
      expect(wavPkg.checks.find(c => c.label === 'Unsupported files')).toMatchObject({
        tone: 'fail',
        vars: { files: 'assets/jump.wav' },
      });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
