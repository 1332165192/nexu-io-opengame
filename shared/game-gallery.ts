import { type GameCard, gameGenreLabels } from './game-contract.ts';
import { rankSearchResults } from './fuzzy-search.ts';

export const TOP_EARNING_TAG = 'TOP赚钱';

/** Match both canonical `TOP赚钱` and legacy lowercase `top赚钱` tags on game cards. */
export function isTopEarningGame(game: Pick<GameCard, 'tags'>): boolean {
  const needle = TOP_EARNING_TAG.toLowerCase();
  return Array.isArray(game.tags) && game.tags.some((tag) => tag.trim().toLowerCase() === needle);
}

/** Spreads portrait games through the list (one after every two landscape games) so both orientations show up together. */
export function interleavePortrait(list: GameCard[]): GameCard[] {
  const portrait = list.filter(game => game.orientation === 'portrait');
  const others = list.filter(game => game.orientation !== 'portrait');
  if (!portrait.length || !others.length) return list;
  const mixed: GameCard[] = [];
  others.forEach((game, index) => {
    mixed.push(game);
    if (index % 2 === 1 && portrait.length) mixed.push(portrait.shift()!);
  });
  return [...mixed, ...portrait];
}

export type GameHeroCover = Pick<GameCard, 'id' | 'cover' | 'tags'>;
export const gameHeroCoverIds = ['catch-fish', 'snow-dash-runner', 'daily-drift-3d'] as const;

export type GameGalleryPage = {
  hero?: GameHeroCover[];
  publicationId?: string;
  games: GameCard[];
  total: number;
  nextOffset: number | null;
  counts: Record<string, number>;
};

export function gameGalleryPage(games: GameCard[], params: URLSearchParams): GameGalleryPage {
  const category = params.get('category') || 'all';
  const sort = params.get('sort') || 'relevance';
  const locale = params.get('locale') || 'en';
  const query = params.get('query')?.trim() || '';
  const offset = Number(params.get('offset') || 0);
  const limit = Number(params.get('limit') || 24);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('Invalid game gallery pagination');
  }
  const counts: Record<string, number> = { all: 0, mine: 0, portrait: 0, 'top-earning': 0 };
  const matches: GameCard[] = [];
  for (const g of games) {
    const keys: string[] = [];
    if (g.source === 'mine') keys.push('mine');
    else if (g.status === 'published') {
      keys.push('all', 'genre:' + g.genre);
      if (isTopEarningGame(g)) keys.push('top-earning');
      if (g.orientation === 'portrait') keys.push('portrait');
    }
    for (const key of keys) counts[key] = (counts[key] || 0) + 1;
    if (keys.includes(category)) matches.push(g);
  }
  if (category === 'mine') matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  let ranked = query ? rankSearchResults(matches, query, g => ({
    id: g.id, title: g.i18n?.[locale]?.title || g.title, subtitle: gameGenreLabels[g.genre],
    description: g.i18n?.[locale]?.description || g.description,
    tags: [g.genre, g.style || '', g.setting || '', ...(g.tags ?? [])],
    aliases: [g.title, g.description, ...Object.values(g.i18n ?? {}).flatMap(t => [t?.title ?? '', t?.description ?? ''])],
  })).map(hit => hit.item) : matches;
  if (category !== 'mine') {
    if (sort === 'plays') ranked.sort((a, b) => b.plays - a.plays);
    else if (sort === 'newest') ranked.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    else if (!query) ranked = interleavePortrait(ranked);
  }
  const items = ranked.slice(offset, offset + limit).map(({ i18n, ...game }) => {
    const translation = i18n?.[locale];
    return translation ? { ...game, i18n: { [locale]: translation } } : game;
  });
  // Hero art stays stable across filters and never requires sending the full index.
  let hero: GameHeroCover[] | undefined;
  if (offset === 0) {
    const published = games.filter(g => g.source !== 'mine' && g.status === 'published' && (g.cover || g.source === 'community'));
    const selected = new Set([
      ...published.filter(g => gameHeroCoverIds.some(id => id === g.id)),
      ...published.filter(isTopEarningGame).slice(0, 2),
      ...published.filter(g => !isTopEarningGame(g)).slice(0, 2),
    ]);
    hero = [...selected].map(({ id, cover, tags }) => ({ id, cover, tags }));
  }
  return { games: items, counts, hero, total: ranked.length, nextOffset: offset + limit < ranked.length ? offset + limit : null };
}
