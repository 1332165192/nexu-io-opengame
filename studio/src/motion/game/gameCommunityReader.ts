// Who is reading the Community tab, as far as this browser knows: where they are (from the time zone), what they follow
// and what they have already seen. The ranking reads it; nothing here leaves the browser.
import { readCommunitySeenIds, readFollowedCommunities, readFollowedTopics } from './gameCommunityFeedData';
import { communityReaderRegion, type CommunityReader } from './gameCommunityRanking';

export function communityReaderFromStorage(overrides: Partial<CommunityReader> = {}): CommunityReader {
  return {
    region: communityReaderRegion(),
    followedPlatforms: readFollowedCommunities(),
    followedTopics: readFollowedTopics(),
    seen: readCommunitySeenIds(),
    now: new Date(),
    ...overrides,
  };
}
