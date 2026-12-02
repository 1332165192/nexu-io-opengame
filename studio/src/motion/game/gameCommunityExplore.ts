// What the Explore page previews from the game Community feed: the top-ranked posts that carry a picture.
import { communityFeed, type CommunityFeedItem } from './gameCommunityFeedData';
import { communityReaderFromStorage } from './gameCommunityReader';
import { rankCommunityExploreCards, type CommunityReader } from './gameCommunityRanking';

/** The first picture of a post when it is served over HTTPS; null when the post has none. */
export function communityCover(item: CommunityFeedItem): string | null {
  const first = item.images?.[0];
  return first && /^https:\/\//.test(first) ? first : null;
}

/**
 * Posts for the Explore preview: the Community ranking for this reader (region, follows, what was seen), kept to posts
 * with a picture so every card has a cover, in any language. `rank` is the card's place in the row.
 */
export function exploreCommunityCards(items: CommunityFeedItem[] = communityFeed(), limit = 8,
  reader: CommunityReader = communityReaderFromStorage()): { item: CommunityFeedItem; rank: number }[] {
  return rankCommunityExploreCards(communityFeed(undefined, items), reader, limit);
}
