> See [source and execution notes](../PROVENANCE.md).

# Playable Ads — OpenMotion Recipe

**Scope:** Explicit **30–60 s buy-side playable ad** requests only (instant-play slice, no save storage, App Store CTA) — **never** from `non-binding` UI metadata alone or commercial mini-games. Self-contained (no bulk sibling reads). **Overrides:** *first-frame play (no title screen)* + *deterministic `logic.js` + `simulate`*.

Goals: **first touch plays**, **early win → near-fail tension → twist finale**, **clear CTA end card**.

## 1. Non-Negotiable Rules

1. **Portrait (`390×844`/`720×1280`):** Scale `u=min(containerW/390,containerH/844)` (themed letterbox, no black bars, `overflow:hidden`, 0 horizontal overflow at `390×844`). Keep top `56×56 px` clear (`#mute` inset ≥64 px or bottom dock). Capture `720×1280`; `<canvas>` fills desktop behind centered 9:16 playfield (no `aspect-ratio`/narrow `max-width`; never `update_meta.cover="assets/playtests/..."`).
2. **Modular local runtime (no CDNs):** Keep `index.html`, `logic.js`, `client.js`, `style.css`. Use literal `/motion-api/assets/<assetId>/versions/<versionId>/media` URLs (no `startsWith('/')` guards; offscreen `new Image()`). Package via Sec 6 only when requested.
3. **No storage/dialogs/redirects:** Zero `localStorage`/`sessionStorage`/cookies/`alert`/`confirm`/`prompt`/`location.href`/`reload()`. Replay resets in memory.
4. **First frame plays:** Live playfield + animated `#hand` cue (2–5 words). First touch starts play, hides `#hand`, unlocks audio; re-show after `config.hintDelay` s idle (3 s).
5. **Master `config` & i18n (`logic.js`):** Put `difficulty`/`lang`/`startLevel`/`hintDelay`/`maxSeconds`/`lives`/`levels`/`palette`/`cta`/`store`/`strings` (`en`/`zh-CN`/`es`) in `export const config` via `./kits/PlayableShell.js` (`window.__OM_PLAYABLE_CONFIG__` + `?diff/lang/cta/ios/android/level`). No floating tuning panel.
6. **Deterministic `logic.js`:** 6 exports + `pilot`/`referenceRoute`/`summarize` (`maxDanger` 0–1). `reference` wins all (L1 `<=0.35`, mid `0.6–0.9`, twist `0.5–0.9`); `idle` loses (`over:true`) before `maxSeconds`.
7. **Audio & looping BGM (first-touch unlocked, anti-clipping):** Silent pre-touch; first input starts SFX + looping background music bed (literal `/motion-api/assets/...`; `./kits/SafeAudioKit.js` synthesized 8–16 bar loop on compressor `musicBus` only if `paidGenerationPolicy="forbid"`, declined, or pure-code). `#mute` toggles both; Replay never stacks loops; pause audio + loop + timer on hide/blur.
8. **Defaults & kits:** Never ask upfront for network/lang/difficulty/trailer. Reuse `./kits/PlayableShell.js`, `./kits/SafeAudioKit.js`, `./kits/OneHandInput.js`.

## 2. Level Arc, Art & End Cards

- **3–5 levels (30–60 s):** L1 (6–12 s win) -> L2/L3 (near-fail; >=3 units dip) -> Final Twist (new rule). Auto-clear `0.8–1.2 s` (`phase:'clear'`).
- **Art pack** (unless pure-code/`paidGenerationPolicy="forbid"`): 1 backdrop + 1–2 hero/prop sprites + 1 BGM + 1 SFX (`wait_all`). Hues >=60 deg, targets >=48 px (1.3x pad), bands: HUD `0-96`, play `96-760`, CTA `760-844`. Polish <=1 pass.
- **End cards (win & fail):** Open `0.8–2 s` over dimmed frame; encouraging fail title (<=16 chars + tip, no "Game over"); primary CTA (`id="cta-end" data-cta`, 0.6 s guard, explicit tap only) + **Play again** (never `openStore()`).

## 3. Store CTA Hook & Container Lifecycle

Never stub `window.mraid`/`FbPlayableAd`/`ExitApi`/`openAppStore`/`install` — detect at tap time:

```js
let lastCta = -1e9;
const adEvents = (window.__adEvents = []);
function track(name, data = {}) { adEvents.push({ name, t: +(performance.now() / 1000).toFixed(2), ...data }); }
function storeUrl() { const s = L.config.store; return (/android/i.test(navigator.userAgent || '') ? s.android : s.ios) || s.ios || s.android || ''; }
function openStore(source) {
  const now = performance.now(); if (now - lastCta < 300) return; lastCta = now;
  track('cta_click', { source }); sfx('cta');
  const url = storeUrl();
  try {
    if (window.mraid?.open) return window.mraid.open(url);
    if (window.FbPlayableAd?.onCTAClick) return window.FbPlayableAd.onCTAClick();
    if (window.ExitApi?.exit) return window.ExitApi.exit();
    if (typeof window.openAppStore === 'function') return window.openAppStore();
    if (typeof window.install === 'function') return window.install();
  } catch (e) { console.warn('cta', e); }
  try { if (window.parent !== window) window.parent.postMessage({ type: 'openmotion:cta', url }, '*'); } catch {}
  if (url) window.open(url, '_blank', 'noopener'); // strip for ad networks
}
const pauseReasons = new Set();
function setPaused(reason, on) {
  on ? pauseReasons.add(reason) : pauseReasons.delete(reason);
  const paused = pauseReasons.size > 0;
  setAudioPaused(paused);
  if (!paused) lastFrameTs = performance.now();
}
function whenAdVisible(start) {
  const m = window.mraid; if (!m) return start();
  let started = false, mraidReady = m.getState() !== 'loading', mraidViewable = Boolean(m.isViewable?.()), viewableChanged = false;
  const sync = () => {
    const active = mraidReady && mraidViewable;
    setPaused('container', !active);
    if (active && !started) { started = true; start(); }
  };
  m.addEventListener('ready', () => { mraidReady = true; if (!viewableChanged && typeof m.isViewable === 'function') mraidViewable = Boolean(m.isViewable()); sync(); });
  m.addEventListener('viewableChange', on => { viewableChanged = true; mraidViewable = Boolean(on); sync(); });
  sync();
}
if (document.hidden) setPaused('page', true);
document.addEventListener('visibilitychange', () => setPaused('page', document.hidden));
window.addEventListener('blur', () => setPaused('blur', true));
window.addEventListener('focus', () => setPaused('blur', false));
```

Track `first_input`/`level_start`/`level_clear`/`win`/`loss`/`end_card`/`replay`/`cta_click`/`mute`; call `window.gameReady?.()` (first frame), `window.gameEnd?.()` (end card), `window.gameRetry?.()` (replay). Skip loop simulation, level timer, and player input (`if (pauseReasons.size > 0) return;`) when paused. Expose `{ selfId:'player-1', players:{'player-1':{connected:true,x,y,z:0}}, phase, result, paused:pauseReasons.size>0, ad:{events:adEvents.slice(-40),endCard:endShown}, audio }` in `window.__omGame.getState()`.

## 4. Genre Archetypes (`reference` wins, `idle` loses)

`movementThreshold: 0` in `playtest` for stationary tap/draw puzzles.

| Genre | Input | Mechanics & Guard |
|---|---|---|
| **Racing/Party/Swim** | Hold/drag | Rubber-band rivals, rank/zone cue, telegraph, wrong gear slows |
| **Runner/Crowd** | Drag/hold | `+5`/`×2` vs `-3`/`÷2` gates, popups, capped units, boss HP |
| **Stack/Pull pin** | Drag/tap (`≥1.3×`) | Sway + miss limit OR pin order + wrong pin fails + goal meter |
| **Defense/Grow/Shoot** | Joystick/drag | Auto-fire/size tiers + pullback, telegraphed bosses, idle loses |
| **Tycoon/Card** | Joystick/drag | Flying items + upgrade OR 4 cards + energy + deploy glow |
| **Draw/Match/Jam** | Stroke/swipe/tap | Solver-verified layout, ink/move/dock/life limit fails idle |

## 5. Verification

1. `validate`: 0 external URLs, valid ESM, 0 storage/dialog/redirect, byte cap.
2. `simulate`: `reference` wins; `idle` loses (`over:true`) before `maxSeconds`.
3. **1 `playtest`** (`containerAudit`/`audioAudit`/`personaAudit`): `intro`/`play`/`win_end`/`fail_end`, 0 overflow at `390×844`, MRAID dual-gate, clip-free audio, 4 personas, `runSelfTests()`.
4. `capture_cover` (`720×1280`), `update_meta`, `set_status("ready")`, `present`.
5. *Optional trailer:* `opendesign_studio_action(studio="game", action="trailer", params={ subAction:"start", mode:"playable_fail_close" })`.

## 6. Multi-Channel Export (Only If Requested)

| Network (`network`) | Format / Cap | CTA & Key Rule |
|---|---|---|
| `applovin`/`unity`/`liftoff`/`mraid` | Single HTML (5 MB) | `mraid.open(url)`; AppLovin/Liftoff/MRAID inject `mraid.js` first, Unity via container; Liftoff dual-gate; no `window.open` |
| `meta`/`moloco` | Meta: HTML ≤2 MB/Zip 2–5 MB; Moloco: HTML (5 MB) | `FbPlayableAd.onCTAClick()`; no `mraid.js`/`XMLHttpRequest`/redirects; Meta auto-zips >2 MB |
| `google` | Zip (`index.html`, 5 MB) | `ExitApi.exit()` + `exitapi.js` + `<meta name="ad.orientation">` |
| `tiktok`/`douyin_playable` | Zip + `config.json` (5/3 MB) | `openAppStore()`/`playableSDK.openAppStore()`; `https://sf16-muse-va.ibytedtos.com/obj/union-fe-nc-i18n/playable/sdk/playable-sdk.js` + `config.json` (`{"playable_orientation":1,"playable_languages":["zh","en"]}`, `2` landscape); no `mraid.js` |
| `tencent_playable` | Zip (`index.html`, 3 MB) | `TencentGDT.NATIVE.doClick()`; ASCII filenames, no cross-origin/MRAID |
| `mintegral` | HTML or `<Name>.zip` (5 MB) | `window.install()`; no `mraid.js`; `gameStart`/`gameClose` + `gameReady()`/`gameEnd()`/`gameRetry()`; Playturbo: `<Name>.zip` wrapping `<Name>.html` with identical `[A-Za-z0-9_]+` basename |

- **Export:** `opendesign_studio_action(studio="game", action="export", projectId, params={ format:"playable", network, ios, android, lang, difficulty, ctaText })` OR HTTP **`GET`** `/motion-api/games/:id/export?bundle=classic` (never `HEAD`/`curl --head`) to materialize `_shared-assets/` & compile ESM+`importmap` to classic IIFE scripts. Verify 0 external `http(s)://` (except approved SDKs), 0 `/motion-api/`, 0 `localStorage` crashes, explicit-tap CTA, exact bytes vs cap.

## 7. Studio Handoff & Portal Upload

1. **Defaults & zero waste:** Blank iOS/Android URLs -> `https://apps.apple.com/app/id000000000` (never stall; swap real links pre-launch). Skip redundant web searches or `sed`/`rg` on `publish-portal.mjs`; wire hooks + HTTP `GET` `/export?bundle=classic` or `action="export"`.
2. **Build-first Two-Mode Rule:** **NEVER ask `"你有广告主账号吗？"` upfront** — build & verify first, then note in one sentence that B2B ad consoles require enterprise accounts (Mintegral `adv.mintegral.com/cn/signup` needs corporate docs; Moloco `portal.moloco.cloud`/`moloco.com/contact-us` needs multi-day sales onboarding, not instant login). Never funnel testers into corporate signup.
   - **Mode A (`node skills/openmotion-game/scripts/publish-portal.mjs`, default zero-login validators):**
     - **Mintegral/Playturbo:** `open mintegral-preview` (`https://www.playturbo.com/review`) — `<Name>.zip` (`<=5 MB`, `[A-Za-z0-9_]+`); plain `<html>` (`document.documentElement.lang` in JS) + `<meta name="viewport" content="width=device-width,user-scalable=no,initial-scale=1.0, minimum-scale=1.0,maximum-scale=1.0"/>` passes `HTML requirements`; play to end + tap CTA so `Game End Call method` & `CTA Call method` flip `Undetected`->`Done` (10/10 `Test Success`; `action.json` optional for live campaigns).
     - **AppLovin:** `open applovin-preview` (`https://p.applov.in/playablePreview?create=1`, `?create=1` required) — CTA shows `"You have successfully clicked"` (+ optional AppLovin Playable Preview QR).
     - **Google Ads:** `open google-ads-preview` (`https://h5validator.appspot.com/adwords/asset`) — verify `ExitApi.exit()` + `ad.size`/`ad.orientation`.
     - **Others:** Meta `https://developers.facebook.com/tools/playable-preview/` (personal FB login); TikTok Ads Manager -> Smart+ App Promotion -> Playable Preview Tool; Unity Ad Testing QR; Moloco/Liftoff: verify offline in Chromium + optional Playturbo/AppLovin cross-check.
   - **Mode B (production):** ONLY `open <portal>` (`google-ads`/`mraid <url>`/network slug) after confirming an active advertiser account.
   - **Chrome guardrails (`~/.openmotion/publish-profiles/<portal>`):** `open` -> pause on `needsLogin`/`hasCaptcha` (check `authHint`) -> `wait-login` -> `inspect` -> `fill`/`upload --file`. Never handle passwords/SMS/cookies or CAPTCHAs; **always stop before final launch/publish/submit/payment/delete (`SAFETY_STOP_FINAL_SUBMIT`)**.
