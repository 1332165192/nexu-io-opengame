/**
 * Zero-`adUnitId` Portal Adapter for Poki SDK v2 (`window.PokiSDK`).
 * Official script: `https://game-cdn.poki.com/scripts/v2/poki-sdk.js`.
 *
 * Poki enforces two strict platform requirements:
 *  1. `managesInterstitialCooldown: true` — Poki controls commercialBreak pacing internally.
 *  2. `deferPauseUntilStart: true` — pause/mute only when Poki's `onStart` callback fires so
 *     adblock or unfilled breaks never flicker gameplay.
 */
import type { AdAdapter, AdAdapterContext, AdKind, AdResult } from '../types.ts';

export const POKI_SDK_URL = 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js';

export interface PokiSdkGlobal {
  init?(): Promise<void>;
  rewardedBreak(onStart?: () => void): Promise<boolean | { withSuccess?: boolean }>;
  commercialBreak(onStart?: () => void): Promise<void>;
  gameLoadingFinished?(): void;
  gameplayStart?(): void;
  gameplayStop?(): void;
}

export interface PokiAdAdapterOptions {
  /** Override host SDK (defaults to `globalThis.PokiSDK`). */
  sdk?: PokiSdkGlobal | null;
  /** Optional custom global scope for deterministic tests. */
  globalScope?: Record<string, unknown>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

export function createPokiAdAdapter(options: PokiAdAdapterOptions = {}): AdAdapter {
  const provider = 'poki';
  const scope = options.globalScope ?? (globalThis as unknown as Record<string, unknown>);
  let initPromise: Promise<void> | null = null;
  let initDone = false;
  let adBlocked = false;
  let disposed = false;

  function resolveSdk(): PokiSdkGlobal | null {
    if (options.sdk !== undefined) return options.sdk;
    const candidate = scope.PokiSDK;
    return isObject(candidate) ? (candidate as unknown as PokiSdkGlobal) : null;
  }

  async function ensureInit(sdk: PokiSdkGlobal): Promise<void> {
    if (initDone) return;
    if (typeof sdk.init !== 'function') {
      initDone = true;
      return;
    }
    if (!initPromise) {
      const shared = scope.__OM_PORTAL_INIT_PROMISE__ as { host?: string; promise?: Promise<void> } | undefined;
      const basePromise = shared && shared.host === 'poki' && shared.promise
        ? shared.promise
        : Promise.resolve().then(() => sdk.init?.());
      initPromise = basePromise
        .then(() => {
          initDone = true;
          adBlocked = false;
        })
        .catch(() => {
          // Poki init() rejects when adblock is detected; game continues with ads unavailable.
          initDone = true;
          adBlocked = true;
        });
    }
    await initPromise;
  }

  return {
    provider,
    managesInterstitialCooldown: true,
    deferPauseUntilStart: true,

    isAvailable(_placement: string, kind: AdKind): boolean {
      if (disposed || adBlocked || kind === 'banner') return false;
      const sdk = resolveSdk();
      if (!sdk) return false;
      return kind === 'rewarded'
        ? typeof sdk.rewardedBreak === 'function'
        : typeof sdk.commercialBreak === 'function';
    },

    async showRewarded(_placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      if (disposed || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
      }
      const sdk = resolveSdk();
      if (!sdk || typeof sdk.rewardedBreak !== 'function') {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'POKI_SDK_UNAVAILABLE' };
      }
      await ensureInit(sdk);
      if (adBlocked) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'POKI_ADBLOCK' };
      }
      if (disposed || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
      }

      let started = false;
      try {
        const raw = await sdk.rewardedBreak(() => {
          if (ctx.signal.aborted) return;
          started = true;
          ctx.notifyStart();
        });
        if (ctx.signal.aborted) {
          return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
        }
        const rewarded = raw === true || (isObject(raw) && raw.withSuccess === true);
        if (rewarded && started) {
          return { ok: true, rewarded: true, status: 'rewarded', provider };
        }
        if (started) {
          return { ok: false, rewarded: false, status: 'dismissed', provider };
        }
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'POKI_NO_FILL' };
      } catch {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'POKI_ERROR' };
      }
    },

    async showInterstitial(_placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      if (disposed || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
      }
      const sdk = resolveSdk();
      if (!sdk || typeof sdk.commercialBreak !== 'function') {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'POKI_SDK_UNAVAILABLE' };
      }
      await ensureInit(sdk);
      if (adBlocked) {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'POKI_ADBLOCK' };
      }
      if (disposed || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
      }

      let started = false;
      try {
        await sdk.commercialBreak(() => {
          if (ctx.signal.aborted) return;
          started = true;
          ctx.notifyStart();
        });
        if (ctx.signal.aborted) {
          return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
        }
        if (started) {
          return { ok: true, rewarded: false, status: 'completed', provider };
        }
        return { ok: false, rewarded: false, status: 'cooldown', provider, code: 'POKI_SKIPPED' };
      } catch {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'POKI_ERROR' };
      }
    },

    dispose(): void {
      disposed = true;
    },
  };
}
