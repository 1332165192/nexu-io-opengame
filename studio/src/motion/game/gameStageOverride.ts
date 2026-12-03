import { createContext, useContext, type ReactNode } from 'react';

/**
 * Lets a wrapper (the remix trial) put its own game picture into the feed stage while the feed keeps
 * its side rail (next game, like, remix, share, more). `stage` null means the feed plays its own frames;
 * `onRemix` makes the rail's remix button use the wrapper's choices instead of a plain copy.
 */
export interface GameStageOverride {
  stage: ReactNode | null;
  onRemix?: () => void;
}

export const GameStageOverrideContext = createContext<GameStageOverride | null>(null);

export const useGameStageOverride = () => useContext(GameStageOverrideContext);
