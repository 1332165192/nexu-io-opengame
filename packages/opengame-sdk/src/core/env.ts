/**
 * Pure runtime host environment detector for `@opengame/sdk`.
 * Detects SUD OpenPaaS (`sud`), Playgama Bridge (`bridge`), YouTube Playables (`ytgame`),
 * CrazyGames (`CrazyGames.SDK`), Poki (`PokiSDK`), WeChat (`wx`), Douyin (`tt`),
 * Telegram Mini Apps (`Telegram.WebApp`), and Web.
 */
import type { SdkEnvironment, SdkHostPlatform, SdkRuntimeMode } from './types.ts';

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

export function detectSdkHostPlatform(scope: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): SdkHostPlatform {
  // 1. SUD OpenPaaS Runtime 3 (`sud.*`)
  const sud = scope.sud;
  if (
    isObject(sud) && (
      typeof sud.createRewardedVideoAd === 'function'
      || typeof sud.getWindowInfo === 'function'
      || typeof sud.getSystemInfoSync === 'function'
      || typeof sud.getContainerInfo === 'function'
      || typeof sud.createCanvas === 'function'
      || typeof sud.onShow === 'function'
    )
  ) {
    return 'openpaas';
  }

  // 2. Playgama Bridge v2 (`bridge` / `playgamaBridge`) — match both pre-init (v2.5 async initialize) and initialized shapes
  const pg = isObject(scope.bridge) ? scope.bridge : isObject(scope.playgamaBridge) ? scope.playgamaBridge : null;
  const pgEventName = pg && isObject(pg.EVENT_NAME) ? pg.EVENT_NAME : null;
  if (
    scope.__omPlaygamaBridgeInstalled === true
    || (
      pg
      && typeof pg.initialize === 'function'
      && (
        isObject(pg.platform)
        || isObject(pg.advertisement)
        || isObject(pg.storage)
        || isObject(pg.game)
        || typeof pg.isInitialized === 'boolean'
        || Boolean(
          pgEventName
          && (
            'INTERSTITIAL_STATE_CHANGED' in pgEventName
            || 'REWARDED_STATE_CHANGED' in pgEventName
            || 'VISIBILITY_STATE_CHANGED' in pgEventName
          ),
        )
      )
    )
  ) {
    return 'playgama';
  }

  // 3. YouTube Playables (`ytgame.IN_PLAYABLES_ENV`)
  const ytgame = scope.ytgame;
  if (isObject(ytgame) && ytgame.IN_PLAYABLES_ENV === true) {
    return 'youtube';
  }

  // 3. CrazyGames SDK v3 (`CrazyGames.SDK`)
  const cg = scope.CrazyGames;
  if (isObject(cg) && isObject(cg.SDK) && isObject(cg.SDK.ad)) {
    return 'crazygames';
  }

  // 4. Poki SDK v2 (`PokiSDK`)
  const poki = scope.PokiSDK;
  if (isObject(poki) && typeof poki.rewardedBreak === 'function') {
    return 'poki';
  }

  // 5. Douyin Mini Game (`tt.*`) before WeChat (`wx.*`) because some Douyin hosts alias wx
  const tt = scope.tt;
  if (isObject(tt) && (typeof tt.createRewardedVideoAd === 'function' || typeof tt.getSystemInfoSync === 'function')) {
    return 'douyin';
  }

  // 6. WeChat Mini Game (`wx.*`)
  const wx = scope.wx;
  if (isObject(wx) && (typeof wx.createRewardedVideoAd === 'function' || typeof wx.getSystemInfoSync === 'function')) {
    return 'wechat';
  }

  // 7. Telegram Mini App (`Telegram.WebApp` with active initData or platform)
  const tg = scope.Telegram;
  if (isObject(tg) && isObject(tg.WebApp)) {
    const initData = typeof tg.WebApp.initData === 'string' ? tg.WebApp.initData.trim() : '';
    const platform = typeof tg.WebApp.platform === 'string' ? tg.WebApp.platform.trim() : '';
    if (initData.length > 0 || (platform.length > 0 && platform !== 'unknown')) {
      return 'telegram';
    }
  }

  if (isObject(scope.window) && isObject(scope.document)) {
    return 'web';
  }
  return 'unknown';
}

export function detectSdkEnvironment(options: {
  mode?: SdkRuntimeMode;
  host?: SdkHostPlatform;
  globalScope?: Record<string, unknown>;
} = {}): SdkEnvironment {
  const scope = options.globalScope ?? (globalThis as unknown as Record<string, unknown>);
  const hasDom = isObject(scope.document) && typeof (scope.document as Record<string, unknown>).createElement === 'function';
  const host = options.host ?? detectSdkHostPlatform(scope);
  const hasPreviewMock = scope.__omGameAdsMockInstalled === true
    || (isObject(scope.__OM_ADS_TEST__) && typeof (scope.__OM_ADS_TEST__ as Record<string, unknown>).getMode === 'function');
  const mode: SdkRuntimeMode = options.mode ?? (hasPreviewMock ? 'preview' : 'production');
  return Object.freeze({ mode, host, hasDom });
}
