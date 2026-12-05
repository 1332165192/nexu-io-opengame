/**
 * Zero-`adUnitId` Portal Adapter for CrazyGames SDK v3 (`window.CrazyGames.SDK`).
 * Official script: `https://sdk.crazygames.com/crazygames-sdk-v3.js`.
 *
 * CrazyGames manages all ad inventory at the portal level — games need ZERO ad unit IDs.
 * Rewarded maps to `SDK.ad.requestAd('rewarded', callbacks)` and interstitial maps to
 * `SDK.ad.requestAd('midgame', callbacks)` with `deferPauseUntilStart: true` so unfilled or
 * adblock responses never flicker game pause/mute.
 */
import type { AdAdapter, AdAdapterContext, AdKind, AdResult } from '../types.ts';

export const CRAZYGAMES_SDK_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';

export interface CrazyGamesAdCallbacks {
  adStarted?: () => void;
  adFinished?: () => void;
  adError?: (error: unknown, errorData?: unknown) => void;
}

export interface CrazyGamesSdkV3 {
  init?(): Promise<void> | void;
  ad?: {
    requestAd(type: 'rewarded' | 'midgame', callbacks?: CrazyGamesAdCallbacks): void;
  };
  game?: {
    gameplayStart?(): void;
    gameplayStop?(): void;
    happytime?(): void;
  };
}

export interface CrazyGamesAdAdapterOptions {
  /** Override host SDK (defaults to `globalThis.CrazyGames?.SDK`). */
  sdk?: CrazyGamesSdkV3 | null;
  /** Optional custom global scope for deterministic tests. */
  globalScope?: Record<string, unknown>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function classifyCrazyGamesError(error: unknown, errorData?: unknown): { status: 'unavailable' | 'cooldown' | 'error'; code: string } {
  let raw = '';
  if (typeof error === 'string' && error.trim()) {
    raw = error.trim();
  } else if (isObject(error)) {
    if (typeof error.code === 'string' && error.code.trim()) raw = error.code.trim();
    else if (typeof error.message === 'string' && error.message.trim()) raw = error.message.trim();
  } else if (isObject(errorData) && typeof errorData.code === 'string') {
    raw = errorData.code.trim();
  }
  const normalized = raw.toLowerCase();
  if (normalized.includes('cooldown') || normalized.includes('adcooldown')) {
    return { status: 'cooldown', code: 'CRAZYGAMES_COOLDOWN' };
  }
  if (normalized.includes('unfilled') || normalized.includes('adblock') || normalized.includes('no_ad') || normalized.includes('unavailable')) {
    return { status: 'unavailable', code: normalized.includes('adblock') ? 'CRAZYGAMES_ADBLOCK' : 'CRAZYGAMES_UNFILLED' };
  }
  const suffix = raw.replace(/[^a-z0-9_]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase();
  return { status: 'error', code: suffix ? `CRAZYGAMES_${suffix}` : 'CRAZYGAMES_ERROR' };
}

export function createCrazyGamesAdAdapter(options: CrazyGamesAdAdapterOptions = {}): AdAdapter {
  const provider = 'crazygames';
  const scope = options.globalScope ?? (globalThis as unknown as Record<string, unknown>);
  let initPromise: Promise<void> | null = null;
  let initialized = false;
  let disposed = false;

  function resolveSdk(): CrazyGamesSdkV3 | null {
    if (options.sdk !== undefined) return options.sdk;
    const cg = scope.CrazyGames;
    if (isObject(cg) && isObject(cg.SDK)) {
      return cg.SDK as unknown as CrazyGamesSdkV3;
    }
    return null;
  }

  async function ensureInit(sdk: CrazyGamesSdkV3): Promise<boolean> {
    if (initialized) return true;
    if (typeof sdk.init !== 'function') {
      initialized = true;
      return true;
    }
    if (!initPromise) {
      const shared = scope.__OM_PORTAL_INIT_PROMISE__ as { host?: string; promise?: Promise<void> } | undefined;
      if (shared && shared.host === 'crazygames' && shared.promise) {
        initPromise = shared.promise.then(() => {
          initialized = true;
        }).catch((err) => {
          initPromise = null;
          throw err;
        });
      } else {
        initPromise = Promise.resolve()
          .then(() => sdk.init?.())
          .then(() => {
            initialized = true;
          })
          .catch((err) => {
            initPromise = null;
            throw err;
          });
      }
    }
    try {
      await initPromise;
      return true;
    } catch {
      return false;
    }
  }

  async function runAd(type: 'rewarded' | 'midgame', ctx: AdAdapterContext): Promise<AdResult> {
    if (disposed || ctx.signal.aborted) {
      return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
    }
    const sdk = resolveSdk();
    if (!sdk || !isObject(sdk.ad) || typeof sdk.ad.requestAd !== 'function') {
      return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'CRAZYGAMES_SDK_UNAVAILABLE' };
    }

    const ready = await ensureInit(sdk);
    if (!ready || disposed || ctx.signal.aborted) {
      return {
        ok: false,
        rewarded: false,
        status: ctx.signal.aborted ? 'error' : 'unavailable',
        provider,
        code: ctx.signal.aborted ? 'AD_ABORTED' : 'CRAZYGAMES_INIT_FAILED',
      };
    }

    return new Promise<AdResult>((resolve) => {
      let settled = false;
      let started = false;

      const finish = (result: AdResult) => {
        if (settled) return;
        settled = true;
        ctx.signal.removeEventListener('abort', onAbort);
        resolve(result);
      };

      const onAbort = () => {
        finish({ ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' });
      };
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      try {
        sdk.ad!.requestAd(type, {
          adStarted() {
            if (settled || ctx.signal.aborted) return;
            started = true;
            ctx.notifyStart();
          },
          adFinished() {
            if (settled || ctx.signal.aborted) return;
            if (type === 'rewarded') {
              if (!started) {
                finish({ ok: false, rewarded: false, status: 'dismissed', provider, code: 'CRAZYGAMES_NOT_STARTED' });
                return;
              }
              finish({ ok: true, rewarded: true, status: 'rewarded', provider });
              return;
            }
            finish({ ok: true, rewarded: false, status: 'completed', provider });
          },
          adError(error: unknown, errorData?: unknown) {
            if (settled) return;
            const cls = classifyCrazyGamesError(error, errorData);
            finish({ ok: false, rewarded: false, status: cls.status, provider, code: cls.code });
          },
        });
      } catch (err) {
        const cls = classifyCrazyGamesError(err);
        finish({ ok: false, rewarded: false, status: cls.status, provider, code: cls.code });
      }
    });
  }

  return {
    provider,
    deferPauseUntilStart: true,

    isAvailable(_placement: string, kind: AdKind): boolean {
      if (disposed || kind === 'banner') return false;
      const sdk = resolveSdk();
      return Boolean(sdk && isObject(sdk.ad) && typeof sdk.ad.requestAd === 'function');
    },

    showRewarded(_placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runAd('rewarded', ctx);
    },

    showInterstitial(_placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runAd('midgame', ctx);
    },

    dispose(): void {
      disposed = true;
    },
  };
}
