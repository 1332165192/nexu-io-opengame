/**
 * Adsgram adapter for Telegram Mini Apps (`https://sad.adsgram.ai/js/sad.min.js`).
 * - Rewarded placements use pure numeric `blockId` (e.g. `"1234"`).
 * - Interstitial placements use `"int-..."` `blockId` (e.g. `"int-5678"`).
 * - Reuses one `Adsgram.init({ blockId, debug })` controller per `blockId` with a single
 *   bound `onStart` slot to avoid stacked listeners across views.
 * - Zero DOM hard dependencies (works in Node tests with an injected SDK object).
 */
import type {
  AdAbortSignal,
  AdAdapter,
  AdAdapterContext,
  AdKind,
  AdResult,
} from '../types.ts';

export const ADSGRAM_SDK_URL = 'https://sad.adsgram.ai/js/sad.min.js';
const REWARDED_BLOCK_ID_RE = /^\d+$/;
const INTERSTITIAL_BLOCK_ID_RE = /^int-[a-zA-Z0-9_-]+$/;
const NO_FILL_RE = /not\s*found|no\s*(?:ad|banner|fill)|unavailable|empty|session\s*too\s*long/i;
const SKIP_RE = /skip|close|dismiss|cancel/i;

export interface AdsgramShowResult {
  done?: boolean;
  description?: string;
  state?: string;
  error?: boolean;
}

export interface AdsgramController {
  show(): Promise<AdsgramShowResult>;
  addEventListener?(event: string, handler: () => void): void;
  removeEventListener?(event: string, handler: () => void): void;
  destroy?(): void;
}

export interface AdsgramSdkGlobal {
  init(config: { blockId: string; debug?: boolean; debugBannerType?: string }): AdsgramController;
}

export interface AdsgramAdAdapterOptions {
  /** Placement ID -> Adsgram `blockId` map (`"1234"` for rewarded, `"int-5678"` for interstitial). */
  units?: Record<string, string>;
  /** Fallback numeric `blockId` for rewarded placements. */
  defaultRewardedBlockId?: string;
  /** Fallback `"int-..."` `blockId` for interstitial placements. */
  defaultInterstitialBlockId?: string;
  /** Enables Adsgram's built-in test mode (`Adsgram.init({ blockId, debug: true })`). */
  debug?: boolean;
  /** Optional injected Adsgram SDK global (for deterministic unit tests). */
  sdk?: AdsgramSdkGlobal | null;
  /** Automatically inject `sad.min.js` when running in a browser DOM without `globalThis.Adsgram`. Defaults to true. */
  autoLoadSdk?: boolean;
  /** Optional custom script loader hook (for tests). */
  loadSdk?: (signal: AdAbortSignal) => Promise<AdsgramSdkGlobal | null>;
  /** Optional global scope override (defaults to `globalThis`). */
  globalScope?: Record<string, unknown>;
}

interface CachedControllerEntry {
  controller: AdsgramController;
  hasStartListener: boolean;
  activeNotifyStart: (() => void) | null;
  onStartHandler: () => void;
}

interface MinimalDomScript extends Record<string, unknown> {
  async?: boolean;
  src?: string;
  parentNode?: { removeChild?(node: unknown): void };
  addEventListener?(type: string, listener: () => void, options?: { once?: boolean }): void;
  removeEventListener?(type: string, listener: () => void): void;
  onload?: (() => void) | null;
  onerror?: (() => void) | null;
}

function isValidBlockId(blockId: string, kind: 'rewarded' | 'interstitial'): boolean {
  return kind === 'rewarded'
    ? REWARDED_BLOCK_ID_RE.test(blockId)
    : INTERSTITIAL_BLOCK_ID_RE.test(blockId);
}

function readGlobalAdsgram(scope: Record<string, unknown>): AdsgramSdkGlobal | null {
  const candidate = scope.Adsgram;
  if (candidate && typeof candidate === 'object' && typeof (candidate as AdsgramSdkGlobal).init === 'function') {
    return candidate as AdsgramSdkGlobal;
  }
  return null;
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

function loadBrowserScript(src: string, scope: Record<string, unknown>): Promise<AdsgramSdkGlobal | null> {
  const existing = readGlobalAdsgram(scope);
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

  return new Promise<AdsgramSdkGlobal | null>((resolve) => {
    let settled = false;
    const existingTag = querySelector ? querySelector(`script[src="${src}"]`) : null;
    // If an old tag is present but never initialized `Adsgram`, replace it cleanly to avoid hanging on a dead tag.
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

    const finish = (sdk: AdsgramSdkGlobal | null): void => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resolve(sdk);
    };

    const onLoad = (): void => {
      const loaded = readGlobalAdsgram(scope);
      script.__omAdsScriptState = loaded ? 'ready' : 'failed';
      if (!loaded) removeScriptTag(script);
      finish(loaded);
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
      script.src = src;
      head.appendChild(script);
    }
  });
}

function classifyAdsgramRejection(err: unknown): AdResult {
  if (err && typeof err === 'object') {
    const info = err as AdsgramShowResult & { code?: unknown; message?: unknown };
    const description = String(info.description ?? info.message ?? '');
    const state = typeof info.state === 'string' ? info.state.trim() : '';
    const isLoadNoFill = NO_FILL_RE.test(description)
      || (state.toLowerCase() === 'load' && !SKIP_RE.test(description) && info.done !== true);

    // Check no-fill BEFORE `error === false && done === false`, because Adsgram often rejects
    // no-fill / banner-not-found with `{ done: false, error: false, state: 'load' }`.
    if (isLoadNoFill) {
      return {
        ok: false,
        rewarded: false,
        status: 'unavailable',
        provider: 'adsgram',
        code: state ? `ADSGRAM_${state.toUpperCase()}` : 'NO_FILL',
      };
    }
    if ((info.error === false && info.done === false) || SKIP_RE.test(description)) {
      return { ok: false, rewarded: false, status: 'dismissed', provider: 'adsgram' };
    }
    const rawCode = typeof info.code === 'string' && info.code.trim()
      ? info.code.trim()
      : state
        ? `ADSGRAM_${state.toUpperCase()}`
        : 'ADSGRAM_ERROR';
    return { ok: false, rewarded: false, status: 'error', provider: 'adsgram', code: rawCode };
  }
  return { ok: false, rewarded: false, status: 'error', provider: 'adsgram', code: 'ADSGRAM_ERROR' };
}

export function createAdsgramAdAdapter(options: AdsgramAdAdapterOptions = {}): AdAdapter {
  const scope = options.globalScope ?? (globalThis as Record<string, unknown>);
  const units = options.units ?? {};
  const controllers = new Map<string, CachedControllerEntry>();
  let inflightLoad: Promise<AdsgramSdkGlobal | null> | null = null;

  const resolveBlockId = (placement: string, kind: AdKind): string | null => {
    if (kind === 'banner') return null;
    const mapped = units[placement];
    if (typeof mapped === 'string' && mapped.trim()) return mapped.trim();
    const fallback = kind === 'rewarded' ? options.defaultRewardedBlockId : options.defaultInterstitialBlockId;
    return typeof fallback === 'string' && fallback.trim() ? fallback.trim() : null;
  };

  const ensureSdk = async (signal: AdAbortSignal): Promise<AdsgramSdkGlobal | null> => {
    if (options.sdk !== undefined) return options.sdk;
    const ready = readGlobalAdsgram(scope);
    if (ready) return ready;
    if (options.loadSdk) return raceWithSignal(options.loadSdk(signal), signal, null);
    if (options.autoLoadSdk === false) return null;
    if (!inflightLoad) {
      // Decouple shared script loading from any individual caller's AbortSignal.
      inflightLoad = loadBrowserScript(ADSGRAM_SDK_URL, scope).finally(() => {
        inflightLoad = null;
      });
    }
    return raceWithSignal(inflightLoad, signal, null);
  };

  const getOrCreateController = (sdk: AdsgramSdkGlobal, blockId: string): CachedControllerEntry => {
    const existing = controllers.get(blockId);
    if (existing) return existing;
    const controller = sdk.init({
      blockId,
      ...(options.debug ? { debug: true } : {}),
    });
    const entry: CachedControllerEntry = {
      controller,
      hasStartListener: typeof controller.addEventListener === 'function',
      activeNotifyStart: null,
      onStartHandler: () => {
        const fn = entry.activeNotifyStart;
        entry.activeNotifyStart = null;
        fn?.();
      },
    };
    if (entry.hasStartListener) {
      controller.addEventListener!('onStart', entry.onStartHandler);
    }
    controllers.set(blockId, entry);
    return entry;
  };

  const runShow = async (
    placement: string,
    kind: 'rewarded' | 'interstitial',
    ctx: AdAdapterContext,
  ): Promise<AdResult> => {
    const blockId = resolveBlockId(placement, kind);
    if (!blockId) {
      return { ok: false, rewarded: false, status: 'unavailable', provider: 'adsgram', code: 'NO_BLOCK_ID' };
    }
    if (!isValidBlockId(blockId, kind)) {
      return { ok: false, rewarded: false, status: 'error', provider: 'adsgram', code: 'INVALID_BLOCK_ID' };
    }

    const sdk = await ensureSdk(ctx.signal);
    if (ctx.signal.aborted) {
      return { ok: false, rewarded: false, status: 'error', provider: 'adsgram', code: 'AD_TIMEOUT' };
    }
    if (!sdk) {
      return { ok: false, rewarded: false, status: 'unavailable', provider: 'adsgram', code: 'SDK_UNAVAILABLE' };
    }

    const entry = getOrCreateController(sdk, blockId);
    const onAbort = (): void => {
      entry.activeNotifyStart = null;
    };
    ctx.signal.addEventListener('abort', onAbort, { once: true });

    if (entry.hasStartListener) {
      entry.activeNotifyStart = ctx.notifyStart;
    } else {
      ctx.notifyStart();
    }

    const ABORT_SENTINEL = Symbol('abort');
    try {
      const res = await raceWithSignal<AdsgramShowResult | typeof ABORT_SENTINEL>(
        entry.controller.show(),
        ctx.signal,
        ABORT_SENTINEL,
      );
      if (res === ABORT_SENTINEL || ctx.signal.aborted) {
        return { ok: false, rewarded: false, status: 'error', provider: 'adsgram', code: 'AD_TIMEOUT' };
      }
      if (res && res.error === true) {
        return classifyAdsgramRejection(res);
      }
      if (res && res.done === true) {
        return kind === 'rewarded'
          ? { ok: true, rewarded: true, status: 'rewarded', provider: 'adsgram' }
          : { ok: true, rewarded: false, status: 'completed', provider: 'adsgram' };
      }
      return { ok: false, rewarded: false, status: 'dismissed', provider: 'adsgram' };
    } catch (err) {
      return classifyAdsgramRejection(err);
    } finally {
      entry.activeNotifyStart = null;
      ctx.signal.removeEventListener('abort', onAbort);
    }
  };

  return {
    provider: 'adsgram',
    isAvailable(placement: string, kind: AdKind): boolean {
      if (kind === 'banner') return false;
      const blockId = resolveBlockId(placement, kind);
      if (!blockId || !isValidBlockId(blockId, kind)) return false;
      if (options.sdk !== undefined) return options.sdk !== null;
      if (readGlobalAdsgram(scope)) return true;
      return options.autoLoadSdk !== false && Boolean(scope.document || options.loadSdk);
    },
    showRewarded(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runShow(placement, 'rewarded', ctx);
    },
    showInterstitial(placement: string, ctx: AdAdapterContext): Promise<AdResult> {
      return runShow(placement, 'interstitial', ctx);
    },
    dispose(): void {
      for (const entry of controllers.values()) {
        entry.activeNotifyStart = null;
        try {
          if (entry.hasStartListener) {
            entry.controller.removeEventListener?.('onStart', entry.onStartHandler);
          }
          entry.controller.destroy?.();
        } catch {
          // Best-effort Adsgram controller teardown.
        }
      }
      controllers.clear();
    },
  };
}
