/**
 * Pure runtime host environment detector for `@opengame/sdk`.
 * Detects SUD OpenPaaS (`sud`), Playgama Bridge (`bridge`), Douyin (`tt`),
 * WeChat (`wx`), and Web.
 */
import type { SdkEnvironment, SdkHostPlatform, SdkRuntimeMode } from './types.ts';

declare const GameGlobal: unknown;
declare const window: unknown;
declare const self: unknown;
declare const global: unknown;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

/**
 * Resolves the active host global object without assuming browser `window`.
 * Order: `globalThis` -> `GameGlobal` (mini-game runtimes) -> `window` -> `self` -> `global`.
 */
export function resolveSdkGlobalScope(): Record<string, unknown> {
  if (typeof globalThis !== 'undefined' && isObject(globalThis)) {
    return globalThis as unknown as Record<string, unknown>;
  }
  if (typeof GameGlobal !== 'undefined' && isObject(GameGlobal)) {
    return GameGlobal;
  }
  if (typeof window !== 'undefined' && isObject(window)) {
    return window;
  }
  if (typeof self !== 'undefined' && isObject(self)) {
    return self;
  }
  if (typeof global !== 'undefined' && isObject(global)) {
    return global;
  }
  return {};
}

export function detectSdkHostPlatform(scope: Record<string, unknown> = resolveSdkGlobalScope()): SdkHostPlatform {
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

  // 3. Douyin Mini Game (`tt.*`) before WeChat (`wx.*`) because some Douyin hosts alias wx
  const tt = scope.tt;
  if (isObject(tt) && (typeof tt.createRewardedVideoAd === 'function' || typeof tt.getSystemInfoSync === 'function')) {
    return 'douyin';
  }

  // 4. WeChat Mini Game (`wx.*`)
  const wx = scope.wx;
  if (isObject(wx) && (typeof wx.createRewardedVideoAd === 'function' || typeof wx.getSystemInfoSync === 'function')) {
    return 'wechat';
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
  const scope = options.globalScope ?? resolveSdkGlobalScope();
  const hasDom = isObject(scope.document) && typeof (scope.document as Record<string, unknown>).createElement === 'function';
  const host = options.host ?? detectSdkHostPlatform(scope);
  const hasPreviewMock = scope.__omGameAdsMockInstalled === true
    || (isObject(scope.__OM_ADS_TEST__) && typeof (scope.__OM_ADS_TEST__ as Record<string, unknown>).getMode === 'function');
  const mode: SdkRuntimeMode = options.mode ?? (hasPreviewMock ? 'preview' : 'production');
  return Object.freeze({ mode, host, hasDom });
}
