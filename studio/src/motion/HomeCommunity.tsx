import type { GameCard } from '../../../shared/game-contract';
import { useI18n } from '../i18n/I18n';
import { GameCommunityFeed } from './game/GameCommunityFeed';
import { communityGames } from './game/gameCatalog';
import { localizedGameTitle } from './game/gameSuperAgent';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import { getMotionSignedIn } from './trackingContext';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import './homeLanding.css';


/**
 * The general Community page, reached from the home top bar. It is not tied to one studio; this release it
 * carries the game community feed, and other studios' posts join it later.
 */
export function HomeCommunity({ onOpenGame, onOpenAgent }: { onOpenGame: (gameId: string) => void; onOpenAgent: () => void }) {
  const { locale } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  return (
    <div className="om-home-community">
      <GameCommunityFeed
        signedIn={getMotionSignedIn()}
        onRequireSignIn={chrome?.openAccountSettings}
        games={communityGames}
        getGameTitle={(game: GameCard) => localizedGameTitle(game, locale)}
        onPlayGame={game => onOpenGame(game.id)}
        onCreate={({ prompt }) => {
          // Prefill (never send) the brief in a new game chat; the reader usually adjusts it first.
          queueSuperAgentHandoff({ prompt, mode: 'game', newChat: true, autoSend: false });
          onOpenAgent();
        }}
      />
    </div>
  );
}
