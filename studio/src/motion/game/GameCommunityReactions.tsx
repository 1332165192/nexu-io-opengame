import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import {
  COMMUNITY_REACTIONS,
  readCommunityReactions,
  writeCommunityReactions,
  type CommunityFeedItem,
  type CommunityReactionId,
} from './gameCommunityFeedData';
import { reportCommunityReaction } from './gameTracking';

/**
 * Emoji reactions a reader leaves on a post, on OpenGame itself. A count shows only for reactions that exist:
 * until totals come from the server, that is the reader's own.
 */
export function GameCommunityReactions({ item, t }: { item: CommunityFeedItem; t: (key: string, vars?: Record<string, string | number>) => string }) {
  const [mine, setMine] = useState<CommunityReactionId[]>(() => readCommunityReactions()[item.id] ?? []);
  const react = (id: CommunityReactionId) => {
    const stored = readCommunityReactions();
    const current = new Set(stored[item.id] ?? []);
    const on = !current.has(id);
    if (on) current.add(id); else current.delete(id);
    writeCommunityReactions({ ...stored, [item.id]: [...current] });
    setMine([...current]);
    reportCommunityReaction(item, id, on);
  };
  return (
    <div className="om-game-community-reactions" role="group" aria-label={t('React')}>
      {COMMUNITY_REACTIONS.map(reaction => (
        <Button
          key={reaction.id}
          variant="plain"
          type="button"
          className="om-game-community-reaction"
          aria-pressed={mine.includes(reaction.id)}
          aria-label={t(reaction.label)}
          title={t(reaction.label)}
          data-reaction={reaction.id}
          onClick={() => react(reaction.id)}
        >
          <span aria-hidden="true">{reaction.emoji}</span>
          {mine.includes(reaction.id) && <span className="om-game-community-reaction-count">1</span>}
        </Button>
      ))}
    </div>
  );
}
