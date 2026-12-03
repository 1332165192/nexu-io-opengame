// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { readProjectZip } from '../../../../shared/project-zip';
import { buildGamePublishOpenInput } from './gamePublishEntry';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublishStore';
import { consumeSuperAgentHandoff } from '../../motion/superAgentHandoff';

import { validProperties } from '../../../../tracking/core.ts';
import { gamePublishPlatforms, studioEvents } from '../../../../tracking/events.ts';
import { buildPlatformPackage, taptapFolderName, unzipArchive, zipStore } from './gamePackage';
import { ENABLED_PUBLISH_PLATFORMS, GAME_PUBLISH_PLATFORMS, gamePublishPlatform } from './platforms';
import { buildTaptapStoreArt, classifyEdge, coverCrop, pickGameText, screenshotSize, taptapTitleProblem, type Rasterize } from './taptapStoreArt';

const loaded = { html: '<!DOCTYPE html><html><head><title>t</title></head><body><canvas></canvas></body></html>', inlined: 1, missing: [] };

/** Entry names from a stored zip's central directory. */
async function zipNames(blob: Blob): Promise<string[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const names: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const nameLength = view.getUint16(at + 28, true);
    names.push(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return names;
}

describe('TapTap publishing', () => {
  it('lists TapTap after the other China mini game platforms and keeps tracking ids in sync', () => {
    expect(ENABLED_PUBLISH_PLATFORMS.slice(0, 4)).toEqual(['wechat', 'douyin-minigame', 'qq', 'taptap']);
    expect([...gamePublishPlatforms].sort()).toEqual(GAME_PUBLISH_PLATFORMS.map(platform => platform.id).sort());
    const taptap = gamePublishPlatform('taptap')!;
    expect(taptap.steps.map(step => step.packageTarget ?? step.kind ?? 'guide')).toEqual(['guide', 'taptap', 'taptap-store', 'guide', 'guide']);
    expect(taptap.steps.flatMap(step => step.links ?? []).every(link => link.href.startsWith('https://developer.taptap.cn/'))).toBe(true);
  });

  it('never describes a running Agent in the TapTap steps, because the user may only be reading them', () => {
    const taptap = gamePublishPlatform('taptap')!;
    const copy = taptap.steps.flatMap(step => [step.title, step.why, ...step.todo]);
    const aboutAgent = copy.filter(line => /\bAgent\b/.test(line));
    expect(aboutAgent).toHaveLength(4);
    for (const line of aboutAgent) expect(line).toMatch(/[Ii]f the Agent is publishing for you|If publishing without the Agent/);
  });

  it('puts the whole game directory inside one top-level folder, as TapTap requires', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>t</title></head><body><script src="cocos-js/cc.js"></script></body></html>',
      'cocos-js/cc.js': 'x'.repeat(400),
      'assets/main/index.js': 'y',
      'game.json': '{}',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };
    const zip = await buildPlatformPackage('g1', 'taptap', 'sling-castle', fetchMock, { orientation: 'portrait' });
    expect(zip.fileName).toBe('sling-castle-taptap.zip');
    const names = await zipNames(zip.blob);
    expect(names[0]).toBe('sling-castle/');
    expect(names.slice(1).sort()).toEqual(['sling-castle/assets/main/index.js', 'sling-castle/cocos-js/cc.js', 'sling-castle/index.html']);
    expect(zip.limitBytes).toBeUndefined();
    expect(zip.checks.find(check => check.label === 'Entry')).toMatchObject({ vars: { folder: 'sling-castle' }, tone: 'ok' });
    expect(zip.checks.find(check => check.label === 'Screen orientation')).toMatchObject({ value: 'Portrait: choose portrait when uploading', tone: 'ok' });
    expect(zip.checks.some(check => check.tone === 'fail')).toBe(false);
    const unknown = await buildPlatformPackage('g1', 'taptap', 'g', fetchMock);
    expect(unknown.checks.find(check => check.label === 'Screen orientation')?.tone).toBe('warn');
    // Other platforms keep index.html at the root.
    expect((await zipNames((await buildPlatformPackage('g1', 'itch', 'g', fetchMock)).blob))).toContain('index.html');
  });

  it('prefers /export for TapTap zips so _shared-assets are bundled and offline helpers are stripped', async () => {
    const assetBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const exportZip = zipStore([
      { name: 'index.html', data: '<!DOCTYPE html><html><head><title>Neon</title></head><body><img src="./_shared-assets/hero-v1.png"></body></html>' },
      { name: '_shared-assets/hero-v1.png', data: assetBytes },
      { name: 'serve.mjs', data: "console.log('Game server running at ' + url);" },
      { name: 'Start-Mac.command', data: '#!/bin/bash\nnode serve.mjs --open\n' },
      { name: 'Start-Windows.bat', data: '@echo off\r\nnode serve.mjs --open\r\n' },
      { name: 'PLAY-README.txt', data: 'Play this game locally\n======================\nBrowsers block ES modules\n' },
    ]);
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/export')) return new Response(exportZip, { headers: { 'content-type': 'application/zip' } });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }] }));
      throw new Error(`Unexpected raw fetch: ${url}`);
    };
    const pkg = await buildPlatformPackage('g-export', 'taptap', 'neon-hero', fetchMock, { orientation: 'portrait' });
    expect(pkg.checks.some(check => check.tone === 'fail')).toBe(false);
    expect(await zipNames(pkg.blob)).toEqual([
      'neon-hero/',
      'neon-hero/index.html',
      'neon-hero/_shared-assets/hero-v1.png',
    ]);
    const extracted = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
    expect(extracted.get('neon-hero/_shared-assets/hero-v1.png')).toEqual(assetBytes);
  });

  it('keeps the zip folder name ASCII', () => {
    expect(taptapFolderName('game-1a2b3c4d')).toBe('game-1a2b3c4d');
    expect(taptapFolderName('a.b c')).toBe('a-b-c');
    expect(taptapFolderName('---')).toBe('game');
  });

  it('flags symbols TapTap does not allow in a game name', () => {
    expect(taptapTitleProblem('弹弓城堡 · 守护者！')).toEqual([]);
    expect(taptapTitleProblem('Sling Castle: Rise (2)')).toEqual([':', '(', ')']);
  });

  it('centre-crops the cover into each size', () => {
    expect(coverCrop(1280, 720, 512, 512)).toEqual({ sx: 280, sy: 0, sw: 720, sh: 720 });
    expect(coverCrop(1280, 720, 1920, 1080)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720 });
    expect(screenshotSize('portrait')).toEqual({ width: 720, height: 1280 });
    expect(screenshotSize(undefined)).toEqual({ width: 1280, height: 720 });
  });

  it('prefers the viewer locale, then Chinese, for the store text', () => {
    const card = { title: 'Sling Castle', description: 'Knock it down.', i18n: { 'zh-CN': { title: '弹弓城堡', description: '把城堡打下来。' } } };
    expect(pickGameText(card, 'ja', 'x')).toEqual({ title: '弹弓城堡', description: '把城堡打下来。' });
    expect(pickGameText({ description: '' }, 'en', 'Fallback')).toEqual({ title: 'Fallback', description: '' });
  });

  it('builds the icon, 16:9 image and store text from the game cover', async () => {
    let orientation = 'landscape';
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === '/motion-api/games/g1') return new Response(JSON.stringify({ title: 'Sling Castle', description: '', cover: '/api/games/g1/play/assets/cover.png', orientation }));
      if (url === '/motion-api/games/g1/play/assets/cover.png') return new Response(new Blob(['png']));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const sizes: string[] = [];
    const rasterize: Rasterize = async (_source, width, height, type) => { sizes.push(`${width}x${height} ${type}`); return new Blob([new Uint8Array(1000)], { type }); };
    const result = await buildTaptapStoreArt({
      gameId: 'g1', gameTitle: 'Studio title', slug: 'sling-castle', fetchImpl, rasterize,
      decode: async () => ({ width: 1280, height: 720, close() {} }) as ImageBitmap,
      iconEdges: async () => 'art',
    });
    expect(sizes).toEqual(['512x512 image/png', '1920x1080 image/jpeg']);
    expect(result.fileName).toBe('sling-castle-taptap-store-art.zip');
    expect(await zipNames(result.blob)).toEqual(['icon-512.png', 'promo-1920x1080.jpg', 'store-text.txt']);
    const tone = (label: string) => result.checks.find(check => check.label === label)?.tone;
    expect(tone('Icon')).toBe('ok');
    expect(tone('16:9 image')).toBe('ok');
    expect(tone('Cover')).toBe('warn');
    expect(tone('Game name')).toBe('ok');
    expect(tone('Description')).toBe('warn');
    // Landscape: the Agent shoots the screenshots, so the panel does not ask the user to.
    expect(result.checks.find(check => check.label === 'Screenshots')).toMatchObject({ value: 'Not in this zip: the Agent takes {count} gameplay screenshots in the conversation', vars: { count: 3 }, tone: 'ok' });
    // Every reminder the user must act on is shown under the ready package.
    expect(result.checks.filter(check => check.tone === 'warn').every(check => check.notice)).toBe(true);

    // Portrait: the Agent shoots native 720 × 1280 portrait frames in the conversation too.
    orientation = 'portrait';
    const portrait = await buildTaptapStoreArt({
      gameId: 'g1', gameTitle: 'Studio title', slug: 'sling-castle', fetchImpl, rasterize,
      decode: async () => ({ width: 720, height: 1280, close() {} }) as ImageBitmap,
      iconEdges: async () => 'art',
    });
    expect(portrait.checks.find(check => check.label === 'Screenshots')).toMatchObject({
      value: 'Not in this zip: the Agent takes {count} gameplay screenshots in the conversation',
      vars: { count: 3 },
      tone: 'ok',
    });
  });

  it('classifies white, black and transparent icon borders', () => {
    const fill = (rgba: number[], count = 10) => new Uint8ClampedArray(Array.from({ length: count }, () => rgba).flat());
    expect(classifyEdge(fill([255, 255, 255, 255]))).toBe('white');
    expect(classifyEdge(fill([0, 0, 0, 255]))).toBe('black');
    expect(classifyEdge(fill([0, 0, 0, 0]))).toBe('transparent');
    expect(classifyEdge(fill([40, 120, 60, 255]))).toBe('art');
  });

  it('reports a missing cover instead of building empty art', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    await expect(buildTaptapStoreArt({ gameId: 'g2', gameTitle: 'x', slug: 'x', fetchImpl, decode: vi.fn(), rasterize: vi.fn() })).rejects.toThrow('no cover');
  });

  it('accepts the publish wizard clicks in the tracking schema', () => {
    for (const element of ['choose_platform', 'download_package', 'open_platform_link']) {
      expect(validProperties(studioEvents, 'ui_click', { page_name: 'creative_studio', area: 'game_publish', element, studio_id: 'game', publish_platform: 'taptap' })).toBe(true);
    }
    expect(validProperties(studioEvents, 'ui_click', { page_name: 'creative_studio', area: 'game_publish', element: 'choose_platform', publish_platform: 'steam' })).toBe(false);
  });
});

const revision = 'build /β+2';
const gameId = 'space-game';
const artifact = {
  id: 'game:space-game', kind: 'game-project' as const, projectId: gameId, title: 'Space Game',
  url: '/motion-api/games/space-game/play/index.html?revision=' + encodeURIComponent(revision) + '&room=solo',
  revision: 'delivery-timestamp', scenario: 'portrait', playableAd: true, createdAt: 1, updatedAt: 2,
};

function open(chatId: string | null = null) {
  setCachedCloudDisklessMode(true);
  gamePublishActions.open(buildGamePublishOpenInput(artifact, { chatId })!);
  gamePublishActions.choose(artifact.id, 'taptap', { signedIn: false });
  return consumeSuperAgentHandoff()!;
}

afterEach(() => {
  setCachedCloudDisklessMode(null);
  resetGamePublishStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([null, 'current-chat'])('hands the selected game to TapTap from chat %s', chatId => {
  const origin = 'https://studio.games.test';
  vi.stubGlobal('location', new URL(origin));
  const handoff = open(chatId);
  expect(handoff).toMatchObject({ title: artifact.title, autoSend: true, newChat: !chatId,
    attachments: [{ id: gameId, kind: 'game-project', title: artifact.title, versionId: revision, publishTarget: 'taptap' }] });
  if (chatId) {
    expect(handoff.existingChatId).toBe(chatId);
    expect(handoff.initialArtifact).toBeUndefined();
  } else {
    expect(handoff.initialArtifact).toMatchObject(artifact);
    expect(handoff.existingChatId).toBeUndefined();
  }
  for (const resource of ['export', 'files', 'play/']) {
    expect(handoff.hiddenInstructions).toContain(origin + '/motion-api/games/' + gameId + '/' + resource + '?revision=' + encodeURIComponent(revision));
  }
  expect(handoff.hiddenInstructions).toMatch(/headless gameplay screenshots.*exact blocker.*Download H5 package.*Download store art.*Never claim upload success/s);
});

function files(contents: Record<string, string>, sizes: Record<string, number> = {}) {
  const requests: URL[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, location.origin);
    requests.push(url);
    if (url.pathname === '/motion-api/games/space-game/files') return Response.json({
      files: Object.entries(contents).map(([path, data]) => ({ path, bytes: sizes[path] ?? data.length })),
    });
    const data = contents[decodeURIComponent(url.pathname.split('/play/')[1])];
    return data === undefined ? new Response(null, { status: 404 }) : new Response(data);
  });
  return requests;
}

it('downloads one H5 folder with the entry and dynamic assets from the pinned revision', async () => {
  const requests = files({ 'index.html': 'game', 'assets/audio #1.wav': 'sound', 'game.json': 'private' });
  open();
  const result = await gamePublishActions.buildPackage(artifact.id, 'taptap');
  const zip = readProjectZip(Buffer.from(await result!.blob.arrayBuffer()));
  expect([...zip.keys()]).toEqual(['space-game/index.html', 'space-game/assets/audio #1.wav']);
  expect(zip.get('space-game/assets/audio #1.wav')!.toString()).toBe('sound');
  expect(requests).toHaveLength(3);
  expect(requests.every(url => url.searchParams.get('revision') === revision)).toBe(true);
});

it('counts the folder names and ZIP headers against the 64 MiB limit before reading file bodies', async () => {
  const requests = files({ 'index.html': '' }, { 'index.html': 64 * 1024 * 1024 - 1 });
  open();
  expect(await gamePublishActions.buildPackage(artifact.id, 'taptap')).toBeUndefined();
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/64 MiB.*Compress/);
  expect(requests).toHaveLength(1);
});

it('rejects a file that grows past the ZIP budget after the inventory was read', async () => {
  const chunk = new Uint8Array(1024 * 1024);
  const cancel = vi.fn();
  vi.stubGlobal('fetch', async (input: string) => input.includes('/files?')
    ? Response.json({ files: [{ path: 'index.html', bytes: 1 }] })
    : new Response(new ReadableStream({ pull(controller) { controller.enqueue(chunk); }, cancel })));
  open();
  expect(await gamePublishActions.buildPackage(artifact.id, 'taptap')).toBeUndefined();
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/64 MiB/);
  expect(cancel).toHaveBeenCalledOnce();
});

it('keeps an unpinned preview on the current game without treating its delivery timestamp as a revision', () => {
  const unpinned = { ...artifact, url: '/motion-api/games/space-game/play/index.html' };
  setCachedCloudDisklessMode(true);
  gamePublishActions.open(buildGamePublishOpenInput(unpinned, { chatId: null })!);
  gamePublishActions.startTaptapAgent(artifact.id);
  const handoff = consumeSuperAgentHandoff()!;
  expect(handoff.initialArtifact).toMatchObject(unpinned);
  expect(handoff.hiddenInstructions).not.toContain('?revision=');
  expect(handoff.attachments?.[0].versionId).toBeUndefined();
});

it('renders both store images from the pinned cover and releases the decoded bitmap', async () => {
  const requests = files({ 'assets/cover.png': 'pinned cover' });
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    expect(await blob.text()).toBe('pinned cover');
    return { width: 800, height: 600, close };
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  const rasterized: unknown[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb, type) {
    rasterized.push([this.width, this.height, type]);
    cb(new Blob([String(this.width)], { type }));
  });
  open();
  const result = await gamePublishActions.buildPackage(artifact.id, 'taptap-store');
  expect([...readProjectZip(Buffer.from(await result!.blob.arrayBuffer())).keys()]).toEqual(['icon-512.png', 'promo-1920x1080.jpg', 'store-text.txt']);
  expect(rasterized).toEqual([[512, 512, 'image/png'], [1920, 1080, 'image/jpeg']]);
  expect(requests.map(url => url.pathname)).toEqual(['/motion-api/games/space-game/files', '/motion-api/games/space-game/play/assets/cover.png']);
  expect(requests.every(url => url.searchParams.get('revision') === revision)).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  ['taptap', 403, /sign in.*owns/i],
  ['taptap-store', 404, /select an available revision/i],
] as const)('explains a %s inventory failure (%i)', async (target, status, message) => {
  vi.stubGlobal('fetch', async () => new Response(null, { status }));
  open();
  await gamePublishActions.buildPackage(artifact.id, target);
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(message);
});

it('explains how to restore a missing entry or cover', async () => {
  files({ 'game.js': 'game' });
  open();
  await gamePublishActions.buildPackage(artifact.id, 'taptap');
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/index.html.*Restore/);
  await gamePublishActions.buildPackage(artifact.id, 'taptap-store');
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/Add assets\/cover.png/);
});
