import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import {
  COMMUNITY_REACTIONS,
  communityReactionBase,
  formatCommunityCount,
  readCommunityReactions,
  writeCommunityReactions,
  type CommunityFeedItem,
  type CommunityReactionId,
} from './gameCommunityFeedData';
import { reportCommunityReaction } from './gameTracking';

/**
 * Emoji reactions on a post. The heart and the flame start from the likes and comments the original post really
 * received (said in their tooltip); the reader's own reaction adds one. Totals from other readers need the server.
 */
export function GameCommunityReactions({ item, t, locale = 'en', signedIn, onRequireSignIn }: {
  item: CommunityFeedItem; t: (key: string, vars?: Record<string, string | number>) => string; locale?: string;
  signedIn?: boolean; onRequireSignIn?: () => void;
}) {
  const base = communityReactionBase(item);
  const [mine, setMine] = useState<CommunityReactionId[]>(() => readCommunityReactions()[item.id] ?? []);
  const react = (id: CommunityReactionId) => {
    if (signedIn === false && onRequireSignIn) { onRequireSignIn(); return; }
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
          title={base[reaction.id] ? t('{label} · includes {count} from the original post', { label: t(reaction.label), count: base[reaction.id]! }) : t(reaction.label)}
          data-reaction={reaction.id}
          onClick={() => react(reaction.id)}
        >
          <span aria-hidden="true">{reaction.emoji}</span>
          {(base[reaction.id] ?? 0) + (mine.includes(reaction.id) ? 1 : 0) > 0 && (
            <span className="om-game-community-reaction-count">{formatCommunityCount((base[reaction.id] ?? 0) + (mine.includes(reaction.id) ? 1 : 0), locale)}</span>
          )}
        </Button>
      ))}
    </div>
  );
}
