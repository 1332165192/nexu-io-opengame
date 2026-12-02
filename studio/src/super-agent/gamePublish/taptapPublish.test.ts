// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { readProjectZip } from '../../../../shared/project-zip';
import { buildGamePublishOpenInput } from './gamePublishEntry';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublishStore';
import { consumeSuperAgentHandoff } from '../../motion/superAgentHandoff';

const revision = 'build /β+2';
const gameId = 'space-game';
const artifact = {
  id: 'game:space-game', kind: 'game-project' as const, projectId: gameId, title: 'Space Game',
  url: '/motion-api/games/space-game/play/index.html?revision=' + encodeURIComponent(revision) + '&room=solo',
  revision: 'delivery-timestamp', scenario: 'portrait', playableAd: true, createdAt: 1, updatedAt: 2,
};

function open(chatId: string | null = null) {
  gamePublishActions.open(buildGamePublishOpenInput(artifact, { chatId })!);
  gamePublishActions.choose(artifact.id, 'taptap', { signedIn: false });
  return consumeSuperAgentHandoff()!;
}

afterEach(() => {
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
  expect([...readProjectZip(Buffer.from(await result!.blob.arrayBuffer())).keys()]).toEqual(['icon-512.png', 'promo-1920x1080.jpg']);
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
