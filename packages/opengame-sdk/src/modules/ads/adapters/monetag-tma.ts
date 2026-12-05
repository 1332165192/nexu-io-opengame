/**
 * Monetag TMA adapter strictly for Telegram Mini Apps (`//libtl.com/sdk.js`).
 * - Guards against accidental use on ordinary Web sites (including pages that load
 *   `telegram-web-app.js` outside Telegram with empty `initData` and `platform: 'unknown'`).
 * - Invokes `globalThis['show_' + zoneId]()` and grants rewards ONLY when
 *   `res?.reward_event_type === 'valued'`.
 * - Zero DOM hard dependencies.
 */
import type {
  AdAbortSignal,
  AdAdapter,
  AdAdapterContext,
  AdKind,
  AdResult,
} from '../types.ts';

export const MONETAG_TMA_SDK_URL = 'https://libtl.com/sdk.js';
const ZONE_ID_RE = /^[a-zA-Z0-9_-]+$/;

export interface MonetagTmaResult {
  reward_event_type?: 'valued' | 'not_valued' | string;
  [key: string]: unknown;
}

export type MonetagShowFn = (arg?: unknown) => Promise<MonetagTmaResult | void>;

export interface MonetagTmaAdAdapterOptions {
  /** Placement ID -> Monetag `zoneId` map (invokes `show_<zoneId>()`). */
  units?: Record<string, string>;
  /** Fallback `zoneId` when a placement has no explicit mapping. */
  defaultZoneId?: string;
  /** Optional explicit Telegram Mini App environment override (primarily for tests). */
  isTelegramMiniApp?: boolean;
  /** Automatically inject `https://libtl.com/sdk.js` in browser DOM when `show_<zoneId>` is absent. Defaults to true. */
  autoLoadSdk?: boolean;
  /** Optional custom loader hook returning `show_<zoneId>` (for deterministic tests). */
  loadShowFn?: (zoneId: string, signal: AdAbortSignal) => Promise<MonetagShowFn | null>;
  /** Optional global scope override (defaults to `globalThis`). */
  globalScope?: Record<string, unknown>;
}

interface MinimalDomScript extends Record<string, unknown> {
  async?: boolean;
  src?: string;
  parentNode?: { removeChild?(node: unknown): void };
  setAttribute?(name: string, value: string): void;
  addEventListener?(type: string, listener: () => void, options?: { once?: boolean }): void;
  removeEventListener?(type: string, listener: () => void): void;
  onload?: (() => void) | null;
  onerror?: (() => void) | null;
}

/**
 * Verifies an active Telegram Mini App runtime rather than merely checking `Telegram.WebApp`
 * existence: loading `telegram-web-app.js` in an ordinary browser still defines `Telegram.WebApp`
 * with `initData: ''` and `platform: 'unknown'`.
 */
function detectTelegramMiniApp(scope: Record<string, unknown>, explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') return explicit;
  const tg = scope.Telegram;
  if (!tg || typeof tg !== 'object') return false;
  const webApp = (tg as { WebApp?: unknown }).WebApp;
  if (!webApp || typeof webApp !== 'object') return false;
  const record = webApp as { initData?: unknown; platform?: unknown };
  const hasInitData = typeof record.initData === 'string' && record.initData.trim().length > 0;
  const platform = typeof record.platform === 'string' ? record.platform.trim().toLowerCase() : '';
  const hasKnownPlatform = platform.length > 0 && platform !== 'unknown';
  return hasInitData || hasKnownPlatform;
}

function readShowFn(scope: Record<string, unknown>, zoneId: string): MonetagShowFn | null {
  const fn = scope[`show_${zoneId}`];
  return typeof fn === 'function' ? (fn as MonetagShowFn) : null;
}

function removeScriptTag(script: MinimalDomScript): void {
  try {
    script.parentNode?.removeChild?.(script);
  } catch {
    // Best-effort cleanup so failed/empty script tags do not stall subsequent retries.
  }
}

function raceWithSignal<T>(promise: Promise<T>, signal: AdAbortSignal, onAbortValue: T): Promise<T> {
  if (signal.aborted) return Promise.resolve(onAbortValue);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      resolve(onAbortValue);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function loadMonetagScript(zoneId: string, scope: Record<string, unknown>): Promise<MonetagShowFn | null> {
  const existing = readShowFn(scope, zoneId);
  if (existing) return Promise.resolve(existing);

  const doc = scope.document as {
    head?: { appendChild(node: unknown): void };
    createElement?(tag: string): MinimalDomScript;
    querySelector?(selector: string): MinimalDomScript | null;
  } | undefined;
  if (!doc || typeof doc.createElement !== 'function' || !doc.head) {
    return Promise.resolve(null);
  }
  const createElement = doc.createElement.bind(doc);
  const head = doc.head;
  const querySelector = typeof doc.querySelector === 'function' ? doc.querySelector.bind(doc) : null;

  return new Promise<MonetagShowFn | null>((resolve) => {
    let settled = false;
    const sdkName = `show_${zoneId}`;
    const existingTag = querySelector ? querySelector(`script[data-sdk="${sdkName}"]`) : null;
    if (existingTag && existingTag.__omAdsScriptState !== 'loading') {
      removeScriptTag(existingTag);
    }
    const reusingLoadingTag = Boolean(existingTag && existingTag.__omAdsScriptState === 'loading');
    const script: MinimalDomScript = reusingLoadingTag ? existingTag! : createElement('script');

    const cleanupListeners = (): void => {
      if (typeof script.removeEventListener === 'function') {
        script.removeEventListener('load', onLoad);
        script.removeEventListener('error', onError);
      } else {
        if (script.onload === onLoad) script.onload = null;
        if (script.onerror === onError) script.onerror = null;
      }
    };

    const finish = (fn: MonetagShowFn | null): void => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resolve(fn);
    };

    const onLoad = (): void => {
      const fn = readShowFn(scope, zoneId);
      script.__omAdsScriptState = fn ? 'ready' : 'failed';
      if (!fn) removeScriptTag(script);
      finish(fn);
    };

    const onError = (): void => {
      script.__omAdsScriptState = 'failed';
      removeScriptTag(script);
      finish(null);
    };

    if (typeof script.addEventListener === 'function') {
      script.addEventListener('load', onLoad, { once: true });
      script.addEventListener('error', onError, { once: true });
    } else {
      script.onload = onLoad;
      script.onerror = onError;
    }

    if (!reusingLoadingTag) {
      script.__omAdsScriptState = 'loading';
      script.async = true;
      script.src = MONETAG_TMA_SDK_URL;
      if (typeof script.setAttribute === 'function') {
        script.setAttribute('data-zone', zoneId);
        script.setAttribute('data-sdk', sdkName);
      } else {
        script['data-zone'] = zoneId;
        script['data-sdk'] = sdkName;
      }
      head.appendChild(script);
    }
  });
}

function classifyMonetagError(err: unknown): AdResult {
  const msg = err instanceof Error
    ? err.message
    : err && typeof err === 'object'
      ? String((err as Record<string, unknown>).message ?? (err as Record<string, unknown>).description ?? '')
      : String(err ?? '');
  if (/close|dismiss|skip|cancel|abort/i.test(msg)) {
    return { ok: false, rewarded: false, status: 'dismissed', provider: 'monetag-tma' };
  }
  if (/no\s*(?:ad|fill)|unavailable|empty|not\s*found/i.test(msg)) {
    return { ok: false, rewarded: false, status: 'unavailable', provider: 'monetag-tma', code: 'NO_FILL' };
  }
  return { ok: false, rewarded: false, status: 'error', provider: 'monetag-tma', code: 'MONETAG_ERROR' };
}

export function createMonetagTmaAdAdapter(options: MonetagTmaAdAdapterOptions = {}): AdAdapter {
  const scope = options.globalScope ?? (globalThis as Record<string, unknown>);
  const units = options.units ?? {};
  const inflightLoads = new Map<string, Promise<MonetagShowFn | null>>();

  const resolveZoneId = (placement: string): string | null => {
    const mapped = units[placement];
    if (typeof mapped === 'string' && mapped.trim()) return mapped.trim();
    return typeof options.defaultZoneId === 'string' && options.defaultZoneId.trim()
      ? options.defaultZoneId.trim()
      : null;
  };

  const ensureShowFn = async (zoneId: string, signal: AdAbortSignal): Promise<MonetagShowFn | null> => {
    const existing = readShowFn(scope, zoneId);
    if (existing) return existing;
    if (options.loadShowFn) return raceWithSignal(options.loadShowFn(zoneId, signal), signal, null);
    if (options.autoLoadSdk === false) return null;
    let loadPromise = inflightLoads.get(zoneId);
    if (!loadPromise) {
      loadPromise = loadMonetagScript(zoneId, scope).finally(() => {
        inflightLoads.delete(zoneId);
      });
      inflightLoads.set(zoneId, loadPromise);
    }
    return raceWithSignal(loadPromise, signal, null);
  };

  const runShow = async (
    placement: string,
    kind: 'rewarded' | 'interstitial',
    ctx: AdAdapterContext,
  ): Promise<AdResult> => {
    if (!detectTelegramMiniApp(scope, options.isTelegramMiniApp)) {
      return { ok: false, rewarded: false, status: 'unavailable', provider: 'monetag-tma', code: 'NOT_TELEGRAM_MINI_APP' };
    }
    const zoneId = resolveZoneId(placement);
    if (!zoneId) {
      return { ok: false, rewarded: false, status: 'unavailable', provider: 'monetag-tma', code: 'NO_ZONE_ID' };
    }
    if (!ZONE_ID_RE.test(zoneId)) {
      return { ok: false, rewarded: false, status: 'error', provider: 'monetag-tma', code: 'INVALID_ZONE_ID' };
    }

    const showFn = await ensureShowFn(zoneId, ctx.signal);
    if (ctx.signal.aborted) {
      return { ok: false, rewarded: false, status: 'error', provider: 'monetag-tma', code: 'AD_TIMEOUT' };
    }
    if (!showFn) {
      return { ok: false, rewarded: false, status: 'unavailable', provider: 'monetag-tma', code: 'SDK_UNAVAILABLE' };
    }

    ctx.notifyStart();
    const ABORT_SENTINEL = Symbol('abort');
    try {
      const res = await raceWithSignal<MonetagTmaResult | void | typeof ABORT_SENTINEL>(
        Promise.resolve().then(() => showFn()),
        ctx.signal,
        ABORT_SENTINEL,
      );
      if (res === ABORT_SENTINEL || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider: 'monetag-tma', code: 'AD_TIMEOUT' };
      }
      if (kind === 'rewarded') {
        if (res && typeof res === 'object' && res.reward_event_type === 'valued') {
          return { ok: true, rewarded: true, status: 'rewarded', provider: 'monetag-tma' };
        }
        const reason = res && typeof res === 'object' && typeof res.reward_event_type === 'string'
          ? res.reward_event_type
          : 'NOT_VALUED';
        return { ok: false, rewarded: false, status: 'dismissed', provider: 'monetag-tma', code: reason };
      }
      return { ok: true, rewarded: false, status: 'completed', provider: 'monetag-tma' };
    } catch (err) {
      return classifyMonetagError(err);
    }
  };

  return {
    provider: 'monetag-tma',
    isAvailable(placement: string, kind: AdKind): boolean {
      if (kind === 'banner') return false;
      if (!detectTelegramMiniApp(scope, options.isTelegramMiniApp)) return false;
      const zoneId = resolveZoneId(placement);
      if (!zoneId || !ZONE_ID_RE.test(zoneId)) return false;
      if (readShowFn(scope, zoneId)) return true;
      return options.autoLoadSdk !== false && Boolean(scope.document || options.loadShowFn);
    },
    showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runShow(placement, 'rewarded', ctx);
    },
    showInterstitial(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runShow(placement, 'interstitial', ctx);
    },
  };
}
