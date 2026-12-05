/**
 * Telegram Mini App + Adsgram export bridge generator (`telegram-sdk-bridge.js`).
 * Official Adsgram script: `https://sad.adsgram.ai/js/sad.min.js`.
 *
 * Mounts all 6 `@opengame/sdk` modules (`ads` backed by `window.Adsgram.init({ blockId })`,
 * `storage`, `device` with `Telegram.WebApp.HapticFeedback`, `share`, `ui`, `engagement`).
 */
import type { GameAdPlacement } from '../modules/ads/types.ts';
import {
  buildInstallSdkGlobalsSnippet,
  buildReadOrInitSdkGlobalSnippet,
  buildStandaloneAudioGuardSnippet,
  buildStandardSdkModulesSnippet,
  injectScriptTagsHtml,
  safeJson,
} from './common.ts';

export const TELEGRAM_WEB_APP_SDK_URL = 'https://telegram.org/js/telegram-web-app.js';
export const TELEGRAM_ADSGRAM_SDK_URL = 'https://sad.adsgram.ai/js/sad.min.js';

export interface TelegramBridgeBundleInput {
  placements?: readonly GameAdPlacement[];
  blockIds?: Record<string, string>;
  defaultRewardedBlockId?: string;
  defaultInterstitialBlockId?: string;
  /** Enables Adsgram `debug: true` test ads & console logs. Keep false/omitted in production. */
  debug?: boolean;
}

export interface TelegramAdsConfigFile {
  provider: 'adsgram';
  sdkUrl: string;
  telegramWebAppSdkUrl: string;
  placements: readonly GameAdPlacement[];
  blockIds: Record<string, string>;
  defaultRewardedBlockId?: string;
  defaultInterstitialBlockId?: string;
  debug?: boolean;
}

function cleanId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

const REWARDED_BLOCK_RE = /^\d+$/;
const INTERSTITIAL_BLOCK_RE = /^int-\d+$/;

export function isValidAdsgramBlockId(blockId: string | undefined, kind: 'rewarded' | 'interstitial'): boolean {
  if (!blockId) return false;
  return kind === 'rewarded' ? REWARDED_BLOCK_RE.test(blockId) : INTERSTITIAL_BLOCK_RE.test(blockId);
}

export function buildTelegramAdsConfig(input: TelegramBridgeBundleInput = {}): TelegramAdsConfigFile {
  const placements = Array.isArray(input.placements) ? input.placements : [];
  const rawDefaultRewarded = cleanId(input.defaultRewardedBlockId);
  const rawDefaultInterstitial = cleanId(input.defaultInterstitialBlockId);
  const defaultRewardedBlockId = isValidAdsgramBlockId(rawDefaultRewarded, 'rewarded') ? rawDefaultRewarded : undefined;
  const defaultInterstitialBlockId = isValidAdsgramBlockId(rawDefaultInterstitial, 'interstitial') ? rawDefaultInterstitial : undefined;
  const placementKinds = new Map<string, 'rewarded' | 'interstitial'>();
  for (const p of placements) {
    if (p?.id && (p.kind === 'rewarded' || p.kind === 'interstitial')) {
      placementKinds.set(p.id, p.kind);
    }
  }
  const blockIds: Record<string, string> = {};
  if (input.blockIds && typeof input.blockIds === 'object') {
    for (const [k, v] of Object.entries(input.blockIds)) {
      const id = k.trim();
      const bid = cleanId(v);
      if (!id || !bid) continue;
      const declaredKind = placementKinds.get(id);
      if (declaredKind && !isValidAdsgramBlockId(bid, declaredKind)) continue;
      blockIds[id] = bid;
    }
  }
  for (const p of placements) {
    if (!p?.id || blockIds[p.id]) continue;
    const fb = p.kind === 'rewarded' ? defaultRewardedBlockId : p.kind === 'interstitial' ? defaultInterstitialBlockId : undefined;
    if (fb) blockIds[p.id] = fb;
  }
  return {
    provider: 'adsgram',
    sdkUrl: TELEGRAM_ADSGRAM_SDK_URL,
    telegramWebAppSdkUrl: TELEGRAM_WEB_APP_SDK_URL,
    placements,
    blockIds,
    ...(defaultRewardedBlockId ? { defaultRewardedBlockId } : {}),
    ...(defaultInterstitialBlockId ? { defaultInterstitialBlockId } : {}),
    ...(input.debug === true ? { debug: true } : {}),
  };
}

export function buildTelegramSdkBridgeScript(input: TelegramBridgeBundleInput = {}): string {
  const config = buildTelegramAdsConfig(input);
  const payload = safeJson(config);
  const audioGuard = buildStandaloneAudioGuardSnippet();
  const stdModules = buildStandardSdkModulesSnippet('telegram');

  return `/* @opengame/sdk — Telegram Mini App + Adsgram Bridge (auto-generated on export) */
(function () {
  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  if (root.__omTelegramSdkBridgeInstalled) return;
  root.__omTelegramSdkBridgeInstalled = true;
${audioGuard}

  var CONFIG = ${payload};
  var PROVIDER = 'adsgram';
  var SHOW_TIMEOUT_MS = 90000;

  var placementById = Object.create(null);
  var placements = Array.isArray(CONFIG.placements) ? CONFIG.placements : [];
  for (var i = 0; i < placements.length; i++) {
    if (placements[i] && placements[i].id) placementById[placements[i].id] = placements[i];
  }
  var blockIds = Object.assign(Object.create(null), CONFIG.blockIds || {});
  var controllers = Object.create(null);
  var listeners = new Set();
  var lastInterstitialAt = Object.create(null);
  var globalPauseHandler = null;
  var inFlight = false;

  function emit(type, placement, kind, extra) {
    var ev = { type: type, placement: placement, kind: kind, provider: PROVIDER, timestamp: Date.now() };
    if (extra) {
      if (extra.code) ev.code = extra.code;
      if (typeof extra.durationMs === 'number') ev.durationMs = extra.durationMs;
    }
    listeners.forEach(function (fn) { try { fn(ev); } catch (_) {} });
  }

  function getAudioCtrl() {
    var c = root.__OM_AUDIO_GUARD_CTRL__;
    return c && typeof c.acquireMute === 'function' && typeof c.releaseMute === 'function' ? c : null;
  }

  function isBlockIdValidForKind(blockId, kind) {
    if (typeof blockId !== 'string' || !blockId) return false;
    return kind === 'rewarded' ? /^\\d+$/.test(blockId) : /^int-\\d+$/.test(blockId);
  }

  function resolveBlockId(placement, kind) {
    var candidate = null;
    if (typeof blockIds[placement] === 'string' && blockIds[placement].trim()) {
      candidate = blockIds[placement].trim();
    } else {
      var fb = kind === 'rewarded' ? CONFIG.defaultRewardedBlockId : CONFIG.defaultInterstitialBlockId;
      if (typeof fb === 'string' && fb.trim()) candidate = fb.trim();
    }
    if (!candidate) return { ok: false, code: 'ADSGRAM_BLOCK_NOT_CONFIGURED' };
    if (!isBlockIdValidForKind(candidate, kind)) return { ok: false, code: 'ADSGRAM_INVALID_BLOCK_ID' };
    return { ok: true, blockId: candidate };
  }

  try {
    var tgWebApp = root.Telegram && root.Telegram.WebApp;
    if (tgWebApp) {
      if (typeof tgWebApp.ready === 'function') tgWebApp.ready();
      if (typeof tgWebApp.expand === 'function') tgWebApp.expand();
    }
  } catch (_) {}

  function getController(blockId) {
    if (!root.Adsgram || typeof root.Adsgram.init !== 'function') return null;
    if (!controllers[blockId]) {
      try {
        var initOptions = CONFIG.debug === true ? { blockId: blockId, debug: true } : { blockId: blockId };
        controllers[blockId] = root.Adsgram.init(initOptions);
      } catch (_) { return null; }
    }
    return controllers[blockId] || null;
  }

  function runFullscreen(kind, placement, opts) {
    var placementId = typeof placement === 'string' ? placement.trim() : '';
    if (!placementId) {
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
    var resolvedBlock = resolveBlockId(placementId, kind);
    if (!resolvedBlock.ok) {
      var invalidStatus = resolvedBlock.code === 'ADSGRAM_INVALID_BLOCK_ID' ? 'error' : 'unavailable';
      emit(invalidStatus, placementId, kind, { code: resolvedBlock.code });
      return Promise.resolve({ ok: false, rewarded: false, status: invalidStatus, provider: PROVIDER, code: resolvedBlock.code });
    }
    var ctrl = getController(resolvedBlock.blockId);
    if (!ctrl || typeof ctrl.show !== 'function') {
      emit('unavailable', placementId, kind, { code: 'ADSGRAM_SDK_UNAVAILABLE' });
      return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'ADSGRAM_SDK_UNAVAILABLE' });
    }

    inFlight = true;
    var startedAt = Date.now();
    var capturedGlobal = globalPauseHandler ? { onPause: globalPauseHandler.onPause, onResume: globalPauseHandler.onResume } : null;
    var callOnPause = opts && typeof opts.onPause === 'function' ? opts.onPause : null;
    var callOnResume = opts && typeof opts.onResume === 'function' ? opts.onResume : null;
    var muted = false;
    var resumed = false;

    function release() {
      if (resumed) return;
      resumed = true;
      if (muted) {
        var ac = getAudioCtrl();
        if (ac) { try { ac.releaseMute('ads'); } catch (_) {} }
      }
      emit('resume', placementId, kind);
      if (callOnResume) { try { callOnResume(); } catch (_) {} }
      if (capturedGlobal && typeof capturedGlobal.onResume === 'function') { try { capturedGlobal.onResume(); } catch (_) {} }
      inFlight = false;
    }

    emit('request', placementId, kind);
    var ac = getAudioCtrl();
    if (ac) { try { ac.acquireMute('ads'); muted = true; } catch (_) {} }
    emit('pause', placementId, kind);
    if (capturedGlobal && typeof capturedGlobal.onPause === 'function') { try { capturedGlobal.onPause(); } catch (_) {} }
    if (callOnPause) { try { callOnPause(); } catch (_) {} }
    emit('impression', placementId, kind);

    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        finish({ ok: false, rewarded: false, status: 'error', provider: PROVIDER, code: 'AD_SHOW_TIMEOUT' });
      }, SHOW_TIMEOUT_MS);

      function finish(res) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (kind === 'interstitial' && res.ok) lastInterstitialAt[placementId] = Date.now();
        emit(res.status, placementId, kind, { code: res.code, durationMs: Date.now() - startedAt });
        release();
        resolve(res);
      }

      function buildAdsgramError(err) {
        var desc = '';
        if (err && (err.description || err.message)) {
          desc = String(err.description || err.message);
        } else if (typeof err === 'string') {
          desc = err;
        }
        var state = err && err.state ? String(err.state) : '';
        var detail = (desc ? (state && desc.indexOf(state) === -1 ? '[' + state + '] ' + desc : desc) : (state ? 'state=' + state : '')).slice(0, 180);
        var unavail = /no\s*ad|unavail|fill/i.test(desc);
        var payload = {
          ok: false,
          rewarded: false,
          status: unavail ? 'unavailable' : 'error',
          provider: PROVIDER,
          code: unavail ? 'ADSGRAM_NO_FILL' : 'ADSGRAM_ERROR',
        };
        if (detail) payload.message = detail;
        return payload;
      }

      Promise.resolve().then(function () { return ctrl.show(); }).then(function (res) {
        if (res && res.error === true) {
          finish(buildAdsgramError(res));
          return;
        }
        var done = !!(res && res.done === true);
        if (kind === 'rewarded') {
          finish(done
            ? { ok: true, rewarded: true, status: 'rewarded', provider: PROVIDER }
            : { ok: false, rewarded: false, status: 'dismissed', provider: PROVIDER });
        } else {
          finish(done
            ? { ok: true, rewarded: false, status: 'completed', provider: PROVIDER }
            : { ok: false, rewarded: false, status: 'dismissed', provider: PROVIDER });
        }
      }, function (err) {
        finish(buildAdsgramError(err));
      });
    });
  }

  var adsApi = {
    get provider() { return PROVIDER; },
    isAvailable: function (placement, kind) {
      var k = kind || (placementById[placement] && placementById[placement].kind) || 'rewarded';
      if (k === 'banner') return false;
      return !!(root.Adsgram && typeof root.Adsgram.init === 'function' && resolveBlockId(placement, k).ok);
    },
    showRewarded: function (placement, opts) { return runFullscreen('rewarded', placement, opts); },
    showInterstitial: function (placement, opts) { return runFullscreen('interstitial', placement, opts); },
    showBanner: function () { return Promise.resolve({ ok: false, rewarded: false, status: 'unavailable', provider: PROVIDER, code: 'UNSUPPORTED_KIND' }); },
    hideBanner: function () {},
    setPauseHandler: function (handler) {
      globalPauseHandler = handler && typeof handler === 'object'
        ? { onPause: typeof handler.onPause === 'function' ? handler.onPause : undefined, onResume: typeof handler.onResume === 'function' ? handler.onResume : undefined }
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

/** Injects Telegram WebApp SDK (`telegram-web-app.js`), Adsgram SDK (`sad.min.js`), and `./telegram-sdk-bridge.js` into `index.html`. */
export function injectTelegramBridgeHtml(
  html: string,
  options: {
    includeTelegramWebAppSdk?: boolean;
    telegramWebAppSdkUrl?: string;
    includeAdsgramSdk?: boolean;
    sdkUrl?: string;
    bridgePath?: string;
  } = {},
): string {
  const tags = [];
  if (options.includeTelegramWebAppSdk !== false) {
    tags.push({
      markerAttr: 'data-om-telegram-webapp-sdk',
      src: options.telegramWebAppSdkUrl ?? TELEGRAM_WEB_APP_SDK_URL,
      allowHttps: true,
    });
  }
  if (options.includeAdsgramSdk !== false) {
    tags.push({ markerAttr: 'data-om-adsgram-sdk', src: options.sdkUrl ?? TELEGRAM_ADSGRAM_SDK_URL, allowHttps: true });
  }
  tags.push({ markerAttr: 'data-om-telegram-bridge', src: options.bridgePath ?? './telegram-sdk-bridge.js', allowHttps: false });
  return injectScriptTagsHtml(html, tags);
}
