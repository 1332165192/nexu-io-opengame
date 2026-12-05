/**
 * Zero-`adUnitId` CrazyGames SDK v3 export bridge generator (`crazygames-sdk-bridge.js`).
 *
 * Injects `https://sdk.crazygames.com/crazygames-sdk-v3.js` + `./crazygames-sdk-bridge.js`
 * so games written against `window.GameBridge` run on CrazyGames with ZERO ad unit IDs,
 * guarded `requestAd('rewarded' | 'midgame')`, `gameplayStart/gameplayStop`, `happytime()`,
 * and all 6 standard `@opengame/sdk` modules.
 */
import type { GameAdPlacement } from '../modules/ads/types.ts';
import { CRAZYGAMES_SDK_URL } from '../modules/ads/adapters/crazygames.ts';
import {
  buildInstallSdkGlobalsSnippet,
  buildReadOrInitSdkGlobalSnippet,
  buildStandaloneAudioGuardSnippet,
  buildStandardSdkModulesSnippet,
  injectScriptTagsHtml,
  safeJson,
} from './common.ts';

export interface CrazyGamesBridgeBundleInput {
  placements?: readonly GameAdPlacement[];
  loadTimeoutMs?: number;
}

export interface CrazyGamesAdsConfigFile {
  provider: 'crazygames';
  zeroAdUnitId: true;
  sdkUrl: string;
  placements: readonly GameAdPlacement[];
}

export function buildCrazyGamesAdsConfig(input: CrazyGamesBridgeBundleInput = {}): CrazyGamesAdsConfigFile {
  return {
    provider: 'crazygames',
    zeroAdUnitId: true,
    sdkUrl: CRAZYGAMES_SDK_URL,
    placements: Array.isArray(input.placements) ? input.placements : [],
  };
}

export function buildCrazyGamesSdkBridgeScript(input: CrazyGamesBridgeBundleInput = {}): string {
  const config = buildCrazyGamesAdsConfig(input);
  const loadTimeoutMs = Math.max(10, Number.isFinite(input.loadTimeoutMs) ? Number(input.loadTimeoutMs) : 12_000);
  const payload = safeJson({ ...config, loadTimeoutMs });
  const audioGuard = buildStandaloneAudioGuardSnippet();
  const stdModules = buildStandardSdkModulesSnippet('crazygames');

  return `/* @opengame/sdk — CrazyGames v3 Zero-adUnitId Portal Bridge (auto-generated on export) */
(function () {
  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  if (root.__omCrazyGamesSdkBridgeInstalled) return;
  root.__omCrazyGamesSdkBridgeInstalled = true;
${audioGuard}
  var CONFIG = ${payload};
  var PROVIDER = 'crazygames';
  var LOAD_TIMEOUT_MS = typeof CONFIG.loadTimeoutMs === 'number' && CONFIG.loadTimeoutMs > 0 ? CONFIG.loadTimeoutMs : 12000;
  var SHOW_TIMEOUT_MS = 90000;

  var placementById = Object.create(null);
  var placements = Array.isArray(CONFIG.placements) ? CONFIG.placements : [];
  for (var i = 0; i < placements.length; i++) {
    if (placements[i] && placements[i].id) placementById[placements[i].id] = placements[i];
  }

  var listeners = new Set();
  var lastInterstitialAt = Object.create(null);
  var globalPauseHandler = null;
  var inFlight = false;
  var initDone = false;
  var initPromise = null;
  var pendingAfterInit = [];

  function flushPendingAfterInit() {
    var queue = pendingAfterInit.splice(0, pendingAfterInit.length);
    for (var i = 0; i < queue.length; i++) {
      try { queue[i](); } catch (_) {}
    }
  }

  function emit(type, placement, kind, extra) {
    var payload = {
      type: type,
      placement: placement,
      kind: kind,
      provider: PROVIDER,
      timestamp: Date.now()
    };
    if (extra) {
      if (extra.code) payload.code = extra.code;
      if (typeof extra.durationMs === 'number') payload.durationMs = extra.durationMs;
    }
    listeners.forEach(function (fn) { try { fn(payload); } catch (_) {} });
  }

  function getAudioCtrl() {
    var c = root.__OM_AUDIO_GUARD_CTRL__;
    return c && typeof c.acquireMute === 'function' && typeof c.releaseMute === 'function' ? c : null;
  }

  function getSdk() {
    return root.CrazyGames && root.CrazyGames.SDK && typeof root.CrazyGames.SDK === 'object'
      ? root.CrazyGames.SDK
      : null;
  }

  function ensureInit(sdk) {
    if (!sdk) return Promise.resolve(false);
    if (initDone) return Promise.resolve(true);
    if (typeof sdk.init !== 'function') {
      initDone = true;
      flushPendingAfterInit();
      return Promise.resolve(true);
    }
    if (!initPromise) {
      initPromise = Promise.resolve().then(function () {
        return sdk.init();
      }).then(function () {
        initDone = true;
        flushPendingAfterInit();
        return true;
      }, function () {
        initPromise = null;
        pendingAfterInit.length = 0;
        return false;
      });
    }
    return initPromise;
  }

  // Eagerly initialize CrazyGames SDK v3 on load and queue lifecycle calls until init finishes.
  root.__OM_CG_RUN_AFTER_INIT__ = function (fn) {
    if (typeof fn !== 'function') return;
    var sdk = getSdk();
    if (!sdk) return;
    if (initDone || typeof sdk.init !== 'function') {
      initDone = true;
      try { fn(); } catch (_) {}
      return;
    }
    pendingAfterInit.push(fn);
    ensureInit(sdk);
  };
  (function eagerInit() {
    var sdk = getSdk();
    if (sdk) ensureInit(sdk);
  })();

  function classifyError(error, errorData) {
    var raw = '';
    if (typeof error === 'string' && error.trim()) raw = error.trim();
    else if (error && typeof error === 'object') {
      if (typeof error.code === 'string' && error.code.trim()) raw = error.code.trim();
      else if (typeof error.message === 'string' && error.message.trim()) raw = error.message.trim();
    } else if (errorData && typeof errorData === 'object' && typeof errorData.code === 'string') {
      raw = errorData.code.trim();
    }
    var lower = raw.toLowerCase();
    if (lower.indexOf('cooldown') !== -1) return { status: 'cooldown', code: 'CRAZYGAMES_COOLDOWN' };
    if (lower.indexOf('unfilled') !== -1 || lower.indexOf('adblock') !== -1 || lower.indexOf('unavailable') !== -1) {
      return { status: 'unavailable', code: lower.indexOf('adblock') !== -1 ? 'CRAZYGAMES_ADBLOCK' : 'CRAZYGAMES_UNFILLED' };
    }
    var suffix = raw.replace(/[^a-z0-9_]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase();
    return { status: 'error', code: suffix ? ('CRAZYGAMES_' + suffix) : 'CRAZYGAMES_ERROR' };
  }

  function runFullscreen(kind, placement, opts) {
    var placementId = typeof placement === 'string' ? placement.trim() : '';
    if (!placementId) {
      emit('error', '', kind, { code: 'INVALID_PLACEMENT' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'INVALID_PLACEMENT' });
    }
    if (inFlight) {
      emit('busy', placementId, kind, { code: 'AD_IN_FLIGHT' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'busy', provider: PROVIDER, code: 'AD_IN_FLIGHT' });
    }
    if (kind === 'interstitial') {
      var decl = placementById[placementId];
      var minSec = decl && typeof decl.minIntervalSec === 'number' && decl.minIntervalSec > 0 ? decl.minIntervalSec : 0;
      if (minSec > 0 && lastInterstitialAt[placementId] && (Date.now() - lastInterstitialAt[placementId]) < minSec * 1000) {
        emit('cooldown', placementId, kind, { code: 'COOLDOWN_ACTIVE' });
        return Promise.resolve({ ok: false, rewarded: false, status: 'cooldown', provider: PROVIDER, code: 'COOLDOWN_ACTIVE' });
      }
    }

    var sdk = getSdk();
    if (!sdk || !sdk.ad || typeof sdk.ad.requestAd !== 'function') {
      emit('unavailable', placementId, kind, { code: 'CRAZYGAMES_SDK_UNAVAILABLE' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'CRAZYGAMES_SDK_UNAVAILABLE' });
    }

    inFlight = true;
    var startedAt = Date.now();
    var capturedGlobal = globalPauseHandler
      ? { onPause: globalPauseHandler.onPause, onResume: globalPauseHandler.onResume }
      : null;
    var callOnPause = opts && typeof opts.onPause === 'function' ? opts.onPause : null;
    var callOnResume = opts && typeof opts.onResume === 'function' ? opts.onResume : null;
    var muted = false;
    var paused = false;
    var resumed = false;

    function enterAdState() {
      if (paused) return;
      paused = true;
      var ac = getAudioCtrl();
      if (ac) { try { ac.acquireMute('ads'); muted = true; } catch (_) {} }
      emit('pause', placementId, kind);
      if (capturedGlobal && typeof capturedGlobal.onPause === 'function') { try { capturedGlobal.onPause(); } catch (_) {} }
      if (callOnPause) { try { callOnPause(); } catch (_) {} }
    }

    function exitAdState() {
      if (resumed) return;
      resumed = true;
      if (muted) {
        var ac = getAudioCtrl();
        if (ac) { try { ac.releaseMute('ads'); } catch (_) {} }
      }
      if (paused) {
        emit('resume', placementId, kind);
        if (callOnResume) { try { callOnResume(); } catch (_) {} }
        if (capturedGlobal && typeof capturedGlobal.onResume === 'function') { try { capturedGlobal.onResume(); } catch (_) {} }
      }
      inFlight = false;
    }

    emit('request', placementId, kind);

    // Arm LOAD_TIMEOUT_MS BEFORE awaiting ensureInit so a stalled SDK.init() never deadlocks inFlight.
    return new Promise(function (resolve) {
      var settled = false;
      var started = false;
      var timer = setTimeout(function () {
        finish({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'AD_LOAD_TIMEOUT' });
      }, LOAD_TIMEOUT_MS);

      function finish(result) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (kind === 'interstitial' && result.ok) lastInterstitialAt[placementId] = Date.now();
        emit(result.status, placementId, kind, { code: result.code, durationMs: Date.now() - startedAt });
        exitAdState();
        resolve(result);
      }

      ensureInit(sdk).then(function (ready) {
        if (settled) return;
        if (!ready) {
          finish({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'CRAZYGAMES_INIT_FAILED' });
          return;
        }
        try {
          sdk.ad.requestAd(kind === 'rewarded' ? 'rewarded' : 'midgame', {
            adStarted: function () {
              if (settled || started) return;
              started = true;
              clearTimeout(timer);
              timer = setTimeout(function () {
                finish({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'AD_SHOW_TIMEOUT' });
              }, SHOW_TIMEOUT_MS);
              emit('impression', placementId, kind);
              enterAdState();
            },
            adFinished: function () {
              if (settled) return;
              if (kind === 'rewarded') {
                if (!started) {
                  finish({ ok: false, rewarded: false, status: 'dismissed', provider: PROVIDER, code: 'CRAZYGAMES_NOT_STARTED' });
                  return;
                }
                finish({ ok: true, rewarded: true, status: 'rewarded', provider: PROVIDER });
                return;
              }
              finish({ ok: true, rewarded: false, status: 'completed', provider: PROVIDER });
            },
            adError: function (error, errorData) {
              if (settled) return;
              var cls = classifyError(error, errorData);
              finish({ ok: false, rewarded: false, status: cls.status, provider: PROVIDER, code: cls.code });
            }
          });
        } catch (err) {
          var cls = classifyError(err);
          finish({ ok: false, rewarded: false, status: cls.status, provider: PROVIDER, code: cls.code });
        }
      });
    });
  }

  var adsApi = {
    get provider() { return PROVIDER; },
    isAvailable: function (placement, kind) {
      var k = kind || (placementById[placement] && placementById[placement].kind) || 'rewarded';
      if (k === 'banner') return false;
      var sdk = getSdk();
      return !!(sdk && sdk.ad && typeof sdk.ad.requestAd === 'function');
    },
    showRewarded: function (placement, opts) { return runFullscreen('rewarded', placement, opts); },
    showInterstitial: function (placement, opts) { return runFullscreen('interstitial', placement, opts); },
    showBanner: function () {
      return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'UNSUPPORTED_KIND' });
    },
    hideBanner: function () {},
    setPauseHandler: function (handler) {
      globalPauseHandler = handler && typeof handler === 'object'
        ? {
            onPause: typeof handler.onPause === 'function' ? handler.onPause : undefined,
            onResume: typeof handler.onResume === 'function' ? handler.onResume : undefined
          }
        : null;
    },
    trackButtonShown: function (placement, kind) {
      emit('button_shown', placement, kind || (placementById[placement] && placementById[placement].kind) || 'rewarded');
    },
    onEvent: function (listener) {
      if (typeof listener !== 'function') return function () {};
      listeners.add(listener);
      return function () { listeners.delete(listener); };
    }
  };

  ${buildReadOrInitSdkGlobalSnippet('root', 'existing')}
  existing.ads = adsApi;
  ${buildInstallSdkGlobalsSnippet('root', 'existing')}
${stdModules}
})();
`;
}

/** Injects CrazyGames SDK v3 + `./crazygames-sdk-bridge.js` into `index.html`. */
export function injectCrazyGamesBridgeHtml(
  html: string,
  options: { sdkUrl?: string; bridgePath?: string } = {},
): string {
  return injectScriptTagsHtml(html, [
    { markerAttr: 'data-om-crazygames-sdk', src: options.sdkUrl ?? CRAZYGAMES_SDK_URL, allowHttps: true },
    { markerAttr: 'data-om-crazygames-bridge', src: options.bridgePath ?? './crazygames-sdk-bridge.js', allowHttps: false },
  ]);
}
