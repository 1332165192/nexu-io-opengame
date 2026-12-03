import { describe, expect, it } from 'vitest';
import {
  blendForYouStream,
  hydrateForYouSignals,
  scoreAndRankGames,
  scoreAndRankOpportunities,
  scoreAndRankPosts,
  type ForYouGameCandidate,
  type ForYouOpportunityCandidate,
  type ForYouPostCandidate,
} from '../../../../shared/game-for-you-mixer';
import { defaultGamePersona, type GameActionEvent } from '../../../../shared/game-persona-contract';

describe('game-for-you-mixer (X-algorithm pipeline)', () => {
  const games: ForYouGameCandidate[] = [
    { id: 'g-shooter', genre: 'shooter', plays: 120, likes: 12, source: 'template', createdAt: '2026-11-25T00:00:00Z' },
    { id: 'g-casual', genre: 'casual', orientation: 'portrait', playableAd: true, plays: 80, likes: 8, source: 'template', createdAt: '2026-11-28T00:00:00Z' },
    { id: 'g-horror', genre: 'horror', plays: 200, likes: 30, source: 'template', createdAt: '2026-11-15T00:00:00Z' },
    { id: 'g-racing', genre: 'racing', plays: 90, likes: 10, source: 'template', createdAt: '2026-11-20T00:00:00Z' },
  ];

  const posts: ForYouPostCandidate[] = [
    { id: 'p-wechat', type: 'earnings', sourceName: 'DevA', region: 'cn', gamePlatform: 'wechat', publishedAt: '2026-11-30', signal: 'hot', heat: 400 },
    { id: 'p-steam', type: 'howto', sourceName: 'DevB', region: 'us', gamePlatform: 'steam', publishedAt: '2026-11-29', signal: 'official', heat: 350 },
    { id: 'p-roblox', type: 'trend', sourceName: 'DevC', region: 'global', gamePlatform: 'roblox', publishedAt: '2026-11-25', signal: 'hot', heat: 500 },
  ];

  const opps: ForYouOpportunityCandidate[] = [
    { mechanicId: 'roguelike-td', gameGenre: 'shooter', orientation: 'portrait', opportunityScore: 80, heat: 78, seoKeywords: ['roguelike'] },
    { mechanicId: 'match-merge', gameGenre: 'casual', orientation: 'portrait', opportunityScore: 76, heat: 82, seoKeywords: ['merge'] },
  ];

  it('prioritizes explicit creator persona genres, regions, and platforms', () => {
    const persona = {
      ...defaultGamePersona('PixelPro'),
      genres: ['casual'] as any,
      regions: ['cn'] as any,
      audiences: ['monetize'] as any,
      onboardingCompletedAt: '2026-12-01T00:00:00.000Z',
    };
    const signals = hydrateForYouSignals({ persona, now: Date.parse('2026-12-02T00:00:00Z') });

    const rankedGames = scoreAndRankGames(games, signals);
    expect(rankedGames[0].item.id).toBe('g-casual');
    expect(rankedGames[0].reasonKey).toBe('Matches your genre');

    const rankedPosts = scoreAndRankPosts(posts, signals);
    expect(rankedPosts[0].item.id).toBe('p-wechat');
    expect(rankedPosts[0].reasonKey).toBe('Matches your target region');

    const rankedOpps = scoreAndRankOpportunities(opps, signals);
    expect(rankedOpps[0].item.mechanicId).toBe('match-merge');
  });

  it('learns from behavioral actionSequence and hard-filters not_interested items', () => {
    const actions: GameActionEvent[] = [
      { id: 'a1', itemId: 'g-shooter', kind: 'game', action: 'play_15s', tags: { genres: ['shooter'] }, dwellMs: 18000, ts: '2026-12-01T10:00:00Z' },
      { id: 'a2', itemId: 'g-shooter', kind: 'game', action: 'remix', tags: { genres: ['shooter'] }, ts: '2026-12-01T11:00:00Z' },
      { id: 'a3', itemId: 'g-horror', kind: 'game', action: 'not_interested', tags: { genres: ['horror'] }, ts: '2026-12-01T12:00:00Z' },
      { id: 'a4', itemId: 'p-steam', kind: 'community_post', action: 'not_interested', tags: { platforms: ['steam'] }, ts: '2026-12-01T12:05:00Z' },
    ];
    const signals = hydrateForYouSignals({
      follows: { communities: ['roblox'], topics: [] },
      actions,
      now: Date.parse('2026-12-02T00:00:00Z'),
    });

    const rankedGames = scoreAndRankGames(games, signals);
    expect(rankedGames.some(entry => entry.item.id === 'g-horror')).toBe(false);
    expect(rankedGames[0].item.id).toBe('g-shooter');
    expect(rankedGames[0].reasonKey).toBe('Based on your activity');

    const rankedPosts = scoreAndRankPosts(posts, signals);
    expect(rankedPosts.some(entry => entry.item.id === 'p-steam')).toBe(false);
    expect(rankedPosts[0].item.id).toBe('p-roblox');
    expect(rankedPosts[0].reasonKey).toBe('From a followed community');
  });

  it('blends playable games, opportunities, and community posts into an interleaved stream', () => {
    const signals = hydrateForYouSignals({ now: Date.parse('2026-12-02T00:00:00Z') });
    const stream = blendForYouStream({
      games: scoreAndRankGames(games, signals),
      posts: scoreAndRankPosts(posts, signals),
      opportunities: scoreAndRankOpportunities(opps, signals),
      filterMode: 'all',
    });
    expect(stream.map(block => block.kind)).toEqual([
      'games_row',
      'community_post',
      'community_post',
      'opportunities_strip',
      'community_post',
    ]);
  });
});
