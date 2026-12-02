// What the Explore page previews from the game Community feed: one ranked list per tab, led by a post with a picture.
import {
  communityFeed,
  communityHeat,
  communityHotPosts,
  type CommunityFeedItem,
  type CommunityFeedType,
} from './gameCommunityFeedData';

export type ExploreCommunityBoardId = 'hot' | CommunityFeedType;
export const EXPLORE_COMMUNITY_BOARDS: ExploreCommunityBoardId[] = ['hot', 'earnings', 'platform', 'howto', 'trend'];

export type ExploreCommunityEntry = { item: CommunityFeedItem; rank: number };
export type ExploreCommunityBoard = { lead: ExploreCommunityEntry; rest: ExploreCommunityEntry[] };

/** Whether a post carries a picture the lead slot can show. */
export function communityCover(item: CommunityFeedItem): string | null {
  const first = item.images?.[0];
  return first && /^https:\/\//.test(first) ? first : null;
}

/**
 * The posts one Explore tab shows. `hot` is the Community tab's own hot-post board; a content type ranks its posts by
 * the same heat index, newest first among equals. The lead is the best-ranked post with a picture, and every post
 * keeps its true rank, so the numbers match the board inside the Community tab. Null when the tab has no lead.
 */
export function exploreCommunityBoard(board: ExploreCommunityBoardId, items?: CommunityFeedItem[], limit = 6): ExploreCommunityBoard | null {
  const ranked = board === 'hot'
    ? communityHotPosts(items, undefined, 30, limit)
    : communityFeed({ type: board, gamePlatform: 'all', region: 'all' }, items)
      .map((item, index) => ({ item, index }))
      .sort((a, b) => communityHeat(b.item) - communityHeat(a.item) || a.index - b.index)
      .slice(0, limit)
      .map(entry => entry.item);
  const entries = ranked.map((item, index) => ({ item, rank: index + 1 }));
  const lead = entries.find(entry => communityCover(entry.item));
  if (!lead) return null;
  return { lead, rest: entries.filter(entry => entry !== lead) };
}
