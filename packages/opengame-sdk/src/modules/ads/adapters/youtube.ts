/**
 * Zero-`adUnitId` Portal Adapter for YouTube Playables (`window.ytgame.ads`).
 * Official script: `https://www.youtube.com/game_api/v1`.
 *
 * Uses semantic placement IDs directly as `rewardId` for `ytgame.ads.requestRewardedAd(rewardId)`
 * (no external ad unit IDs or user PII) and `ytgame.ads.requestInterstitialAd()`.
 */
import type { AdAdapter, AdAdapterContext, AdKind, AdResult } from '../types.ts';

export const YOUTUBE_PLAYABLES_SDK_URL = 'https://www.youtube.com/game_api/v1';

export interface YouTubePlayablesAdsApi {
  requestRewardedAd?(rewardId?: string): Promise<boolean>;
  requestInterstitialAd?(): Promise<void>;
}

export interface YouTubePlayablesGlobal {
  IN_PLAYABLES_ENV?: boolean;
  ads?: YouTubePlayablesAdsApi;
}

export interface YouTubeAdAdapterOptions {
  /** Override host SDK (defaults to `globalThis.ytgame`). */
  ytgame?: YouTubePlayablesGlobal | null;
  /** Optional custom global scope for deterministic tests. */
  globalScope?: Record<string, unknown>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function classifyYouTubeError(err: unknown): { status: 'unavailable' | 'dismissed' | 'cooldown' | 'error'; code: string } {
  let raw = '';
  if (isObject(err)) {
    if (typeof err.errorType === 'string') raw = err.errorType;
    else if (typeof err.code === 'string') raw = err.code;
    else if (typeof err.message === 'string') raw = err.message;
  } else if (typeof err === 'string') {
    raw = err;
  }
  const lower = raw.toLowerCase();
  if (lower.includes('dismiss') || lower.includes('cancel') || lower.includes('skip')) {
    return { status: 'dismissed', code: 'YOUTUBE_DISMISSED' };
  }
  if (lower.includes('rate') || lower.includes('frequency') || lower.includes('cooldown')) {
    return { status: 'cooldown', code: 'YOUTUBE_COOLDOWN' };
  }
  if (lower.includes('unavailable') || lower.includes('no_fill') || lower.includes('nofill') || lower.includes('not_supported') || lower.includes('premium')) {
    return { status: 'unavailable', code: 'YOUTUBE_UNAVAILABLE' };
  }
  return { status: 'error', code: 'YOUTUBE_AD_ERROR' };
}

export function createYouTubeAdAdapter(options: YouTubeAdAdapterOptions = {}): AdAdapter {
  const provider = 'youtube';
  const scope = options.globalScope ?? (globalThis as unknown as Record<string, unknown>);
  let disposed = false;

  function resolveAdsApi(): YouTubePlayablesAdsApi | null {
    const yt = options.ytgame !== undefined
      ? options.ytgame
      : (isObject(scope.ytgame) ? (scope.ytgame as unknown as YouTubePlayablesGlobal) : null);
    if (!yt || yt.IN_PLAYABLES_ENV !== true || !isObject(yt.ads)) return null;
    return yt.ads;
  }

  return {
    provider,
    managesInterstitialCooldown: true,

    isAvailable(_placement: string, kind: AdKind): boolean {
      if (disposed || kind === 'banner') return false;
      const ads = resolveAdsApi();
      if (!ads) return false;
      return kind === 'rewarded'
        ? typeof ads.requestRewardedAd === 'function'
        : typeof ads.requestInterstitialAd === 'function';
    },

    async showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      if (disposed || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
      }
      const ads = resolveAdsApi();
      if (!ads || typeof ads.requestRewardedAd !== 'function') {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'YOUTUBE_ADS_UNAVAILABLE' };
      }
      ctx.notifyStart();
      try {
        const res = await ads.requestRewardedAd(placement);
        if (ctx.signal.aborted) {
          return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
        }
        // Per YouTube Playables SDK reference, requestRewardedAd() returns Promise<boolean>;
        // grant rewards strictly on affirmative `true`.
        if (res === true) {
          return { ok: true, rewarded: true, status: 'rewarded', provider };
        }
        return { ok: false, rewarded: false, status: 'dismissed', provider };
      } catch (err) {
        const cls = classifyYouTubeError(err);
        return { ok: false, rewarded: false, status: cls.status, provider, code: cls.code };
      }
    },

    async showInterstitial(_placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      if (disposed || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
      }
      const ads = resolveAdsApi();
      if (!ads || typeof ads.requestInterstitialAd !== 'function') {
        return { ok: false, rewarded: false, status: 'unavailable', provider, code: 'YOUTUBE_ADS_UNAVAILABLE' };
      }
      ctx.notifyStart();
      try {
        await ads.requestInterstitialAd();
        if (ctx.signal.aborted) {
          return { ok: false, rewarded: false, status: 'error', provider, code: 'AD_ABORTED' };
        }
        return { ok: true, rewarded: false, status: 'completed', provider };
      } catch (err) {
        const cls = classifyYouTubeError(err);
        return { ok: false, rewarded: false, status: cls.status, provider, code: cls.code };
      }
    },

    dispose(): void {
      disposed = true;
    },
  };
}
