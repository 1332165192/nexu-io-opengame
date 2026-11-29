import { describe, expect, it } from 'vitest';
import { CURATED_TOP_EARNING_ORDER, type GameCard, type GameGenre } from '../../../../shared/game-contract';
import {
  buildCuratedSurpriseCoverUrls,
  buildRoundFeedSeed,
  computeSeededLikeBaseline,
  formatFeedLikeCount,
  indexGameFeedPool,
  mergeCatalogIntoPool,
  seedXoshiro128ss,
  selectRandomGameFeed,
} from './gameFeedEngine';

function makeGame(
  id: string,
  overrides: Partial<GameCard> = {},
): GameCard {
  return {
    id,
    title: `Game ${id}`,
    description: `Description for ${id}`,
    genre: 'casual',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'portrait',
    status: 'published',
    cover: `/api/games/${id}/play/cover.png`,
    playUrl: `/api/games/${id}/play/index.html`,
    plays: 10,
    likes: 2,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Tap to play',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('gameFeedEngine', () => {
  it('merges live catalog cleanly, filters non-embeddable external & unready drafts, and builds covers', () => {
    const live = [
      makeGame('zuma-marble', { tags: ['TOP赚钱'], cover: '/api/games/zuma-marble/play/cover.png' }),
      makeGame('draft-game', { source: 'mine', status: 'draft' }),
      makeGame('ready-mine', { source: 'mine', status: 'ready' }),
    ];
    const bundled = [
      makeGame('zuma-marble', { cover: '/bundled/fallback.webp' }),
      makeGame('brick-breaker', { genre: 'shooter', orientation: 'landscape' }),
    ];
    const community = [
      makeGame('community-open', {
        source: 'community',
        cover: '/comm/open.jpg',
        external: {
          url: 'https://example.com/game',
          author: '@creator',
          postUrl: 'https://x.com/creator/1',
          model: 'Test',
          embeddable: true,
        },
      }),
      makeGame('community-blocked', {
        source: 'community',
        external: {
          url: 'https://claude.ai/artifact/blocked',
          author: '@blocked',
          postUrl: 'https://x.com/blocked/1',
          model: 'Test',
          embeddable: false,
        },
      }),
    ];

    const merged = mergeCatalogIntoPool(live, bundled, community);
    expect(merged.map(g => g.id)).toEqual([
      'zuma-marble',
      'ready-mine',
      'brick-breaker',
      'community-open',
    ]);

    const pool = indexGameFeedPool(merged);
    expect(pool.totalCount).toBe(4);
    expect(pool.byId.get('zuma-marble')?.isTopEarning).toBe(true);
    expect(pool.byId.get('zuma-marble')?.featured).toBe(true);
    expect(buildCuratedSurpriseCoverUrls(pool, 3)).toHaveLength(3);
  });

  it('produces deterministic sequences for the same seed and distinct sequences across rounds/salts', () => {
    const genres: GameGenre[] = ['casual', 'shooter', 'platformer', 'racing', 'story', 'horror'];
    const games = Array.from({ length: 30 }, (_, idx) =>
      makeGame(`g-${idx}`, {
        genre: genres[idx % genres.length],
        orientation: idx % 3 === 0 ? 'landscape' : 'portrait',
        style: idx % 2 === 0 ? 'pixel' : '3d',
      }),
    );
    const pool = indexGameFeedPool(games);

    const rngA = seedXoshiro128ss('visitor-seed-alpha:1');
    const rngB = seedXoshiro128ss('visitor-seed-alpha:1');
    expect([rngA(), rngA(), rngA()]).toEqual([rngB(), rngB(), rngB()]);

    const first = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 1),
    });
    const firstRepeat = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 1),
    });
    const nextRound = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 2),
    });
    const reverseDeck = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 1, 'prev'),
    });

    expect(first.items.map(g => g.id)).toEqual(firstRepeat.items.map(g => g.id));
    expect(nextRound.items.map(g => g.id)).not.toEqual(first.items.map(g => g.id));
    expect(reverseDeck.items.map(g => g.id)).not.toEqual(first.items.map(g => g.id));
  });

  it('avoids consecutive duplicate genres and avoids repeating currentId on cycle wrap-around', () => {
    const genres: GameGenre[] = ['casual', 'shooter', 'platformer', 'racing'];
    const games = Array.from({ length: 24 }, (_, idx) =>
      makeGame(`anti-${idx}`, {
        genre: genres[idx % genres.length],
        orientation: idx % 2 === 0 ? 'portrait' : 'landscape',
      }),
    );
    const pool = indexGameFeedPool(games);

    const result = selectRandomGameFeed(pool, {
      limit: 16,
      seed: 'anti-clump-seed:1',
    });
    for (let i = 1; i < result.items.length; i++) {
      expect(result.items[i].genre).not.toBe(result.items[i - 1].genre);
    }

    // When all items have been seen, cycled=true and currentId is not first.
    const allIds = games.map(g => g.id);
    const wrapped = selectRandomGameFeed(pool, {
      limit: 6,
      seed: 'anti-clump-seed:2',
      excludeIds: allIds,
      currentId: 'anti-5',
    });
    expect(wrapped.cycled).toBe(true);
    expect(wrapped.items.length).toBeGreaterThan(0);
    expect(wrapped.items[0].id).not.toBe('anti-5');
  });

  it('down-ranks disliked games behind neutral candidates', () => {
    const games = [
      makeGame('disliked-1', { genre: 'casual' }),
      makeGame('neutral-1', { genre: 'shooter' }),
      makeGame('neutral-2', { genre: 'platformer' }),
      makeGame('neutral-3', { genre: 'racing' }),
      makeGame('neutral-4', { genre: 'story' }),
    ];
    const pool = indexGameFeedPool(games);
    const res = selectRandomGameFeed(pool, {
      limit: 4,
      seed: 'dislike-test-seed:1',
      reactions: { 'disliked-1': 'dislike' },
    });
    expect(res.items.slice(0, 3).map(g => g.id)).not.toContain('disliked-1');
  });

  it('computes deterministic tiered like baselines and formats sub-10K counts with exact +1 steps', () => {
    const topId = CURATED_TOP_EARNING_ORDER[0] ?? 'top-curated-0';
    const topGame = makeGame(topId, { plays: 0, likes: 0 });
    const communityGame = makeGame('community-viral', { source: 'community', plays: 0, likes: 0 });
    const templateGame = makeGame('plain-template', { source: 'template', plays: 0, likes: 0 });
    const myGame = makeGame('my-creation', { source: 'mine', plays: 0, likes: 0 });

    const topA = computeSeededLikeBaseline(topGame);
    const topB = computeSeededLikeBaseline(topGame);
    expect(topA).toBe(topB);
    expect(topA).toBeGreaterThanOrEqual(1850);
    expect(computeSeededLikeBaseline(communityGame)).toBeGreaterThanOrEqual(1150);
    expect(computeSeededLikeBaseline(templateGame)).toBeGreaterThanOrEqual(186);
    expect(computeSeededLikeBaseline(myGame)).toBeGreaterThanOrEqual(68);
    expect(topA).toBeGreaterThan(computeSeededLikeBaseline(myGame));

    expect(formatFeedLikeCount(2418, 'en')).toBe('2,418');
    expect(formatFeedLikeCount(2419, 'en')).toBe('2,419');
    expect(formatFeedLikeCount(12400, 'en')).toBe('12.4K');
  });
});
