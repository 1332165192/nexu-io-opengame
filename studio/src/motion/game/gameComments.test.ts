// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addLocalComment,
  buildSampleComments,
  commentsDemoEnabled,
  emojiTotal,
  gameCommentsApi,
  isCommentServiceMissing,
  loadGameComments,
  orderComments,
  toggleLocalEmoji,
  toSubmitError,
  withEmoji,
  type GameComment,
} from './gameComments';

const game = { id: 'g-1', title: 'Neon Drifter' };

function comment(overrides: Partial<GameComment>): GameComment {
  return {
    id: 'c', gameId: 'g-1', user: { id: 'u', name: 'U', avatar: null, role: 'user' }, type: 'praise', text: 'x',
    remix: null, likes: 0, liked: false, replyCount: 0, authorReply: null, pinned: false, adopted: false,
    playSeconds: 120, createdAt: '2026-11-30T00:00:00.000Z', ...overrides,
  };
}

function apiWith(list: typeof gameCommentsApi.list): typeof gameCommentsApi {
  return { ...gameCommentsApi, list };
}

beforeEach(() => localStorage.clear());

describe('game comments data layer', () => {
  it('orders pinned first, then by likes plus emoji (hot) or recency (new)', () => {
    const items = [
      comment({ id: 'old-popular', likes: 9, createdAt: '2026-11-29T00:00:00.000Z' }),
      comment({ id: 'new', likes: 1, createdAt: '2026-11-30T10:00:00.000Z' }),
      comment({ id: 'emoji-loved', likes: 2, emojis: { laugh: 6, fire: 3 }, createdAt: '2026-11-29T12:00:00.000Z' }),
      comment({ id: 'pinned', pinned: true }),
    ];
    expect(orderComments(items, 'hot').map(c => c.id)).toEqual(['pinned', 'emoji-loved', 'old-popular', 'new']);
    expect(orderComments(items, 'new').map(c => c.id)).toEqual(['pinned', 'new', 'emoji-loved', 'old-popular']);
  });

  it('toggles an emoji once per viewer and keeps counts non-negative', () => {
    const base = comment({ emojis: { laugh: 2 } });
    const added = withEmoji(base, 'laugh', true);
    expect(added).toMatchObject({ emojis: { laugh: 3 }, myEmojis: ['laugh'] });
    expect(withEmoji(added, 'laugh', true)).toBe(added);
    const removed = withEmoji(added, 'laugh', false);
    expect(removed).toMatchObject({ emojis: { laugh: 2 }, myEmojis: [] });
    expect(withEmoji(comment({}), 'fire', false).emojis).toBeUndefined();
    expect(emojiTotal(comment({ emojis: { laugh: 2, cry: 1 } }))).toBe(3);
  });

  it('keeps emoji on local comments across reloads', async () => {
    const api = apiWith(vi.fn(async () => { throw Object.assign(new Error('Not found'), { status: 404 }); }));
    const mine = addLocalComment('g-1', { type: 'praise', text: 'So fun', playSeconds: 90 });
    toggleLocalEmoji(mine.id, 'fire', true);
    const state = await loadGameComments(game, 'hot', { demo: false, api });
    expect(state.items[0]).toMatchObject({ emojis: { fire: 1 }, myEmojis: ['fire'] });
    toggleLocalEmoji(mine.id, 'fire', false);
    const after = await loadGameComments(game, 'hot', { demo: false, api });
    expect(after.items[0].myEmojis ?? []).toEqual([]);
  });

  it('uses the server page when the comment service answers', async () => {
    const list = vi.fn(async () => ({ items: [comment({ id: 'server' })], nextCursor: null, total: 37, typeCounts: { praise: 37 }, reactions: {} }));
    const state = await loadGameComments(game, 'hot', { demo: false, api: apiWith(list) });
    expect(list).toHaveBeenCalledWith('g-1', { sort: 'hot' });
    expect(state.source).toBe('server');
    expect(state.total).toBe(37);
  });

  it('falls back to local-only comments when the endpoint is missing, without inventing any', async () => {
    const missing = Object.assign(new Error('Not found'), { status: 404 });
    const api = apiWith(vi.fn(async () => { throw missing; }));
    const empty = await loadGameComments(game, 'hot', { demo: false, api });
    expect(empty).toMatchObject({ source: 'local', total: 0, items: [], reactions: {} });

    addLocalComment('g-1', { type: 'suggest', text: 'Move the button', playSeconds: 75 });
    addLocalComment('other-game', { type: 'praise', text: 'Elsewhere', playSeconds: 90 });
    const withMine = await loadGameComments(game, 'new', { demo: false, api });
    expect(withMine.total).toBe(1);
    expect(withMine.items[0]).toMatchObject({ text: 'Move the button', local: true, type: 'suggest' });
    expect(withMine.items.some(c => c.sample)).toBe(false);
  });

  it('keeps local comments written while the list request was still pending', async () => {
    let fail!: (error: unknown) => void;
    const api = apiWith(vi.fn(() => new Promise<never>((_, reject) => { fail = reject; })));
    const pending = loadGameComments(game, 'hot', { demo: false, api });
    addLocalComment('g-1', { type: 'help', text: 'Written mid-request', playSeconds: 80 });
    fail(Object.assign(new Error('Not found'), { status: 404 }));
    const state = await pending;
    expect(state.items.map(c => c.text)).toEqual(['Written mid-request']);
  });

  it('propagates real server errors instead of hiding them behind the local fallback', async () => {
    const failure = Object.assign(new Error('boom'), { status: 500 });
    await expect(loadGameComments(game, 'hot', { demo: false, api: apiWith(vi.fn(async () => { throw failure; })) })).rejects.toBe(failure);
  });

  it('only shows labelled samples in demo mode', async () => {
    const list = vi.fn();
    const state = await loadGameComments(game, 'hot', { demo: true, api: apiWith(list) });
    expect(list).not.toHaveBeenCalled();
    expect(state.source).toBe('demo');
    expect(state.items.length).toBeGreaterThan(0);
    expect(state.items.every(c => c.sample)).toBe(true);
    expect(state.items[0].pinned).toBe(true);
    expect(state.items.every(c => c.user.role !== ('official' as string))).toBe(true);
  });

  it('builds samples from players and the creator only, never an official account', () => {
    const samples = buildSampleComments(game, m => m);
    expect(samples.every(c => c.user.role === 'user' || c.user.role === 'author')).toBe(true);
    expect(samples.some(c => emojiTotal(c) > 0)).toBe(true);
  });

  it('reads the demo flag from the search or hash query only when set to 1', () => {
    expect(commentsDemoEnabled({ search: '?commentsDemo=1', hash: '' })).toBe(true);
    expect(commentsDemoEnabled({ search: '', hash: '#/games?commentsDemo=1' })).toBe(true);
    expect(commentsDemoEnabled({ search: '?commentsDemo=0', hash: '' })).toBe(false);
  });

  it('maps service errors to submit outcomes', () => {
    expect(isCommentServiceMissing(new Error('offline'))).toBe(true);
    expect(isCommentServiceMissing(Object.assign(new Error(''), { status: 500 }))).toBe(false);
    expect(toSubmitError(Object.assign(new Error(''), { status: 403, code: 'PLAY_TOO_SHORT' }))).toBe('play_too_short');
    expect(toSubmitError(Object.assign(new Error(''), { status: 429 }))).toBe('rate_limited');
    expect(toSubmitError(Object.assign(new Error(''), { status: 422 }))).toBe('rejected');
    expect(toSubmitError(Object.assign(new Error(''), { status: 401 }))).toBe('signin_required');
  });
});
