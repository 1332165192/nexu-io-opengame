/**
 * Single source of truth for the OpenDesign / OpenGame runtime global SDK naming.
 * Runtime mounts `globalName` (`globalThis.OpenDesignGameSDK`, identical to `window.OpenDesignGameSDK`
 * in browsers and mirrored to `GameGlobal` on mini-game hosts when distinct) as primary and mirrors every
 * entry in `legacyGlobalAliases` onto the exact same object so renames stay 1-line safe.
 */
export const GAME_SDK_CONFIG = {
  /** Primary global property name attached to `globalThis` (and `GameGlobal` when distinct). */
  globalName: 'OpenDesignGameSDK',
  /** Legacy/compatibility aliases pointing to the exact same runtime SDK instance. */
  legacyGlobalAliases: ['OpenGameSDK', 'GameBridge', 'OpenGamePlaygama'] as const,
  /** Human-readable display label used in documentation and UI notices. */
  displayName: 'OpenDesign Game SDK',
} as const;

export const GAME_SDK_ALL_GLOBAL_NAMES: readonly string[] = [
  GAME_SDK_CONFIG.globalName,
  ...GAME_SDK_CONFIG.legacyGlobalAliases,
];
