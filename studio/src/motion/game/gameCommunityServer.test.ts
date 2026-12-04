// @vitest-environment happy-dom
import { setCloudFeatureOverridesForTest } from '../../utils/cloudFeatures';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../../utils/cloudRuntime';
import { setPrivateSwrIdentity } from '../swrCache';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  bundledCommunityItems,
  communityItems,
  isDisplayableCommunityItem,
  readCommunityReactions,
  readFollowedCommunities,
  readFollowedTopics,
  readLikedCommunityItems,
  replaceCommunityItems,
  writeFollowedCommunities,
  writeLikedCommunityItems,
  type CommunityFeedItem,
} from './gameCommunityFeedData';
import {
  COMMUNITY_FEED_ENDPOINT,
  COMMUNITY_FOLLOWS_ENDPOINT,
  canChangeCommunityMarks,
  communityServerLikes,
  communityServerReactions,
  communityServerReady,
  communityServerSettled,
  loadCommunityServer,
  resetCommunityServerForTests,
  saveFollow,
  saveLike,
  saveReaction,
} from './gameCommunityServer';

const [first, second] = bundledCommunityItems;
const extra: CommunityFeedItem = { ...first, id: 'server-only-post', publishedAt: '2099-01-01' };
type Call = { url: string; method: string; body?: unknown };
let calls: Call[];

/** A fake server keeping one reader's likes and follows, answering after an optional delay per request. */
function fakeServer(initial: { authenticated?: boolean; liked?: string[]; follows?: { communities: string[]; topics: string[] }; items?: CommunityFeedItem[] } = {}) {
  const server = {
    liked: new Set(initial.liked ?? []),
    follows: initial.follows ?? { communities: [] as string[], topics: [] as string[] },
    items: initial.items ?? [first, second],
    delays: [] as number[],
    feedGate: null as Promise<void> | null,
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const delay = server.delays.shift();
    if (method === 'GET' && url === COMMUNITY_FEED_ENDPOINT) {
      const snapshot = { liked: [...server.liked], follows: structuredClone(server.follows) };
      if (server.feedGate) await server.feedGate;
      const recorded: Record<string, { likes: number; reactions: object }> = {};
      for (const id of snapshot.liked) recorded[id] = { likes: 1, reactions: {} };
      return new Response(JSON.stringify({ items: server.items, authenticated: initial.authenticated, recorded, viewer: { liked: snapshot.liked, reactions: {}, follows: snapshot.follows } }));
    }
    const like = /\/community-feed\/([^/]+)\/like$/.exec(url);
    if (method === 'PUT' && like) {
      const id = decodeURIComponent(like[1]);
      if (body.liked) server.liked.add(id); else server.liked.delete(id);
      const answer = { itemId: id, liked: body.liked, likes: 500, recordedLikes: server.liked.has(id) ? 1 : 0 };
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return new Response(JSON.stringify(answer));
    }
    if (method === 'PUT' && url.endsWith('/reactions')) {
      return new Response(JSON.stringify({ mine: [body.reaction], reactions: { love: 30, money: 44 }, recordedReactions: { love: 1, money: 4 } }));
    }
    if (method === 'PUT' && url === COMMUNITY_FOLLOWS_ENDPOINT) {
      server.follows = body;
      return new Response(JSON.stringify(body));
    }
    return new Response('{}', { status: 404 });
  }));
  return server;
}

beforeEach(() => {
  calls = [];
  setCloudFeatureOverridesForTest({ gameStudio: true });
  localStorage.clear();
  resetCommunityServerForTests();
  replaceCommunityItems(bundledCommunityItems);
});
afterEach(() => {
  setCloudFeatureOverridesForTest(null);
  vi.unstubAllGlobals();
});

it('switches to the server list and its recorded counts once it loads', async () => {
  fakeServer({ items: [extra, first, second], liked: [first.id] });
  expect(communityServerLikes(first.id)).toBeNull();
  await loadCommunityServer();
  expect(communityServerReady()).toBe(true);
  expect(communityItems().map(item => item.id)).toEqual([extra.id, first.id, second.id]);
  expect(communityServerLikes(first.id)).toBe(1);
  expect(communityServerLikes(second.id)).toBe(0);
});

it('takes an empty list from the server as the list', async () => {
  fakeServer({ items: [] });
  await loadCommunityServer();
  expect(communityItems()).toEqual([]);
});

it('keeps the bundled list and this browser alone when the server cannot answer', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  writeLikedCommunityItems(new Set([first.id]));
  await loadCommunityServer();
  expect(communityServerReady()).toBe(false);
  expect(communityItems().map(item => item.id)).toEqual(bundledCommunityItems.filter(isDisplayableCommunityItem).map(item => item.id));
  expect(communityServerLikes(first.id)).toBeNull();
  await saveLike(second.id, true);
  expect(readLikedCommunityItems()).toEqual(new Set([first.id]));
});

it('uploads marks kept before the server existed once, then follows the server', async () => {
  writeLikedCommunityItems(new Set([first.id]));
  writeFollowedCommunities(new Set(['steam']));
  const server = fakeServer({ liked: [second.id], follows: { communities: ['wechat'], topics: [] } });
  await loadCommunityServer();
  await communityServerSettled();
  expect(readLikedCommunityItems()).toEqual(new Set([second.id, first.id]));
  expect(server.liked).toEqual(new Set([second.id, first.id]));
  expect(new Set(server.follows.communities)).toEqual(new Set(['wechat', 'steam']));

  // Undone elsewhere: the server no longer has the like or the follow; a stale copy here must not bring them back.
  server.liked.delete(first.id);
  server.follows = { communities: ['wechat'], topics: [] };
  writeLikedCommunityItems(new Set([first.id, second.id]));
  writeFollowedCommunities(new Set(['wechat', 'steam']));
  await loadCommunityServer({ force: true });
  await communityServerSettled();
  expect(server.liked).toEqual(new Set([second.id]));
  expect(readLikedCommunityItems()).toEqual(new Set([second.id]));
  expect(readFollowedCommunities()).toEqual(new Set(['wechat']));
});

it('replays a change made while the list was loading on top of the server state', async () => {
  const server = fakeServer({ liked: [first.id] });
  let open!: () => void;
  server.feedGate = new Promise(resolve => { open = resolve; });
  const loading = loadCommunityServer();
  await Promise.resolve();
  // The reader unlikes while the snapshot (which still says liked) is on its way.
  writeLikedCommunityItems(new Set());
  await saveLike(first.id, false);
  open();
  await loading;
  await communityServerSettled();
  expect(server.liked.has(first.id)).toBe(false);
  expect(readLikedCommunityItems().has(first.id)).toBe(false);
  expect(communityServerLikes(first.id)).toBe(0);
});

it('keeps the last change when answers would arrive out of order', async () => {
  const server = fakeServer();
  await loadCommunityServer();
  server.delays.push(30, 0);
  void saveLike(first.id, true);
  void saveLike(first.id, false);
  await communityServerSettled();
  expect(server.liked.has(first.id)).toBe(false);
  expect(communityServerLikes(first.id)).toBe(0);
});

it('loads the new reader marks when sign-in changes', async () => {
  const server = fakeServer({ liked: [first.id] });
  await loadCommunityServer();
  expect(readLikedCommunityItems()).toEqual(new Set([first.id]));
  server.liked = new Set([second.id]);
  await loadCommunityServer({ force: true });
  expect(readLikedCommunityItems()).toEqual(new Set([second.id]));
  expect(communityServerLikes(first.id)).toBe(0);
});

it('moves reaction counts and follows through the server', async () => {
  const server = fakeServer();
  await loadCommunityServer();
  await saveReaction(first.id, 'money', true);
  expect(communityServerReactions(first.id)).toEqual({ love: 1, money: 4 });
  writeFollowedCommunities(new Set(['roblox']));
  await saveFollow('communities', 'roblox', true);
  expect(server.follows).toEqual({ communities: ['roblox'], topics: [] });
});

it('retains only the current hosted reader’s marks on a failed refresh', async () => {
  setCachedCloudDisklessMode(true);
  try {
    const viewer = {
      liked: [first.id], reactions: { [first.id]: ['love'] },
      follows: { communities: ['steam'], topics: ['steam-rules'] },
    };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [first], authenticated: true, viewer })));
    await loadCommunityServer();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await loadCommunityServer({ force: true });
    expect(readLikedCommunityItems()).toEqual(new Set(viewer.liked));
    expect(readCommunityReactions()).toEqual(viewer.reactions);
    expect(readFollowedCommunities()).toEqual(new Set(viewer.follows.communities));
    expect(readFollowedTopics()).toEqual(new Set(viewer.follows.topics));
    expect(canChangeCommunityMarks()).toBe(false);

    window.dispatchEvent(new Event('motion:account-changed'));
    expect(readLikedCommunityItems().size).toBe(0);
    await loadCommunityServer();
    expect(readLikedCommunityItems().size).toBe(0);
    expect(readCommunityReactions()).toEqual({});
    expect(readFollowedCommunities().size).toBe(0);
    expect(readFollowedTopics().size).toBe(0);
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('isolates hosted marks from legacy storage, a different workspace identity and a newly known guest', async () => {
  writeLikedCommunityItems(new Set([first.id]));
  setCachedCloudDisklessMode(true);
  try {
    setPrivateSwrIdentity({ userId: 'reader-a', workspaceId: 'studio' });
    fakeServer({ authenticated: true, liked: [second.id] });
    await loadCommunityServer();
    expect(readLikedCommunityItems()).toEqual(new Set([second.id]));

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    setPrivateSwrIdentity({ userId: 'reader-b', workspaceId: 'studio' });
    expect(readLikedCommunityItems().size).toBe(0);
    expect(canChangeCommunityMarks()).toBe(false);
    await loadCommunityServer();
    expect(readLikedCommunityItems().size).toBe(0);

    fakeServer({ authenticated: true, liked: [second.id] });
    await loadCommunityServer();
    expect(readLikedCommunityItems()).toEqual(new Set([second.id]));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    setCloudAuthHint('guest');
    expect(readLikedCommunityItems().size).toBe(0);
    await loadCommunityServer();
    expect(readLikedCommunityItems().size).toBe(0);
    expect(canChangeCommunityMarks()).toBe(false);
  } finally {
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
  }
});

it('keeps hosted marks account-scoped while sessions change and never imports browser marks', async () => {
  writeLikedCommunityItems(new Set([first.id]));
  setCachedCloudDisklessMode(true);
  try {
    fakeServer({ authenticated: true, liked: [second.id] });
    await loadCommunityServer();
    expect(readLikedCommunityItems()).toEqual(new Set([second.id]));
    expect(canChangeCommunityMarks()).toBe(true);
    const next = fakeServer({ authenticated: false });
    let finish!: () => void;
    next.feedGate = new Promise<void>(resolve => { finish = resolve; });
    window.dispatchEvent(new Event('motion:account-changed'));
    expect(readLikedCommunityItems()).toEqual(new Set());
    expect(canChangeCommunityMarks()).toBe(false);
    await saveLike(first.id, true);
    finish();
    await loadCommunityServer();
    await communityServerSettled();
    expect(readLikedCommunityItems()).toEqual(new Set());
    expect(canChangeCommunityMarks()).toBe(false);
    expect(calls.filter(call => call.method === 'PUT')).toEqual([]);
  } finally {
    setCachedCloudDisklessMode(null);
  }
});
