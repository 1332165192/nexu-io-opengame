# CrazyGames Publishing & SDK v3 Guide

Use this reference when preparing, adapting, validating, or packaging an OpenGame HTML5 project for **CrazyGames** (`developer.crazygames.com`), covering both **Basic Launch** (SDK-free soft launch) and **Full Launch** (CrazyGames SDK v3 monetization).

Official documentation (verified 2026-12-02):

- Technical requirements & upload limits: <https://docs.crazygames.com/requirements/technical/>
- Launch stages (Basic vs Full Launch): <https://docs.crazygames.com/publishing/launch-stages/>
- HTML5 SDK v3 guide: <https://docs.crazygames.com/sdk/html5-v3/>
- QA Preview Tool: <https://www.crazygames.com/preview>
- Developer Portal: <https://developer.crazygames.com/>

## Basic Launch vs Full Launch

| Dimension | Basic Launch (Soft Test) | Full Launch (Monetized Global Release) |
| --- | --- | --- |
| Purpose | 7–21 day traffic evaluation (auto-completes after ≥7 days and 500+ plays) | Permanent global catalog release after CrazyGames QA approval |
| CrazyGames SDK v3 | **Optional** (ship clean HTML5 build immediately) | **Mandatory** (`init`, lifecycle hooks, settings mute sync, video ads) |
| Monetization | Ads disabled by platform during test | Midgame & rewarded video ads enabled (optional IAP via Xsolla) |
| Max total ZIP size | **≤ 50 MB** (strict limit without SDK) | **≤ 250 MB** total (initial download **≤ 50 MB**, **≤ 20 MB** for mobile homepage) |
| Max file count | **≤ 1,500 files** | **≤ 1,500 files** |

## Technical & Package Requirements

1. **Root `index.html` layout:** Place `index.html` directly at the ZIP archive root (not wrapped inside a top-level subdirectory).
2. **Relative paths only:** All HTML, CSS, JS, JSON, image, audio, and 3D asset references must resolve cleanly inside the unzipped root (`./_shared-assets/...`, `./assets/...`). Never leave leading-slash host paths (`/assets/...`) or Studio URLs (`/motion-api/assets/...`, `/motion-api/games/.../play/...`, `localhost`, `127.0.0.1`).
3. **Build from `/export`, never raw files:** Studio's CrazyGames package builder (and manual CLI packaging) must fetch `/motion-api/games/:id/export` so workspace library media are bundled under `_shared-assets/` and Studio URLs are rewritten automatically. Remove export-injected local-run helpers (`serve.mjs`, `Start-Mac.command`, `Start-Windows.bat`, `PLAY-README.txt`) unless the game itself ships a file at that path in `/files`, and exclude Studio metadata (`game.json`, `publish/`, `design/`, `trailer/`, `wechat-minigame/`, `assets/playtests/`).
4. **No competing portal links or broken offline behavior:** Remove outbound links/logos pointing to other web portals, avoid blocking alerts (`alert`/`confirm`/`prompt`), and ensure audio starts only after a player gesture.

## CrazyGames SDK v3 Integration Recipe

Add the official v3 SDK script inside `<head>` of `index.html` (before game boot modules):

```html
<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>
```

Notice SDK v3 method updates compared to legacy v2:

- Use `window.CrazyGames.SDK.game.loadingStart()` and `loadingStop()` (legacy `sdkGameLoadingStart` / `sdkGameLoadingStop` are retired).
- `await window.CrazyGames.SDK.init()` is asynchronous and **must resolve** before calling any SDK module.
- `window.CrazyGames.SDK.ad.requestAd(type, callbacks)` uses callback objects (`{ adStarted, adFinished, adError }`) rather than returning a Promise.
- Respect `window.CrazyGames.SDK.environment` (`'crazygames'`, `'local'`, `'disabled'`). When running inside OpenGame Studio preview or under `'disabled'`, wrap SDK calls defensively so the game stays playable without throwing.

### Copy-Paste Ready Wrapper (`cgSdk.js`)

Create a self-contained helper module and connect it to the game's audio mixer, pause state, and ad triggers:

```js
// cgSdk.js — Defensive CrazyGames HTML5 SDK v3 bridge
let initialized = false;
let platformMuted = false;
let userMuted = false;
let onAudioState = () => {};
let onPauseState = () => {};

function syncMute() {
  onAudioState(platformMuted || userMuted);
}

export function setUserMuted(muted) {
  userMuted = Boolean(muted);
  syncMute();
}

export function isEffectiveMuted() {
  return platformMuted || userMuted;
}

export function isPlatformMuteForced() {
  return platformMuted;
}

function getSdk() {
  return window.CrazyGames?.SDK ?? null;
}

function isSdkUsable() {
  const sdk = getSdk();
  return Boolean(sdk && initialized && sdk.environment !== 'disabled');
}

export async function initCrazyGames({ setMuted, setPaused } = {}) {
  if (typeof setMuted === 'function') onAudioState = setMuted;
  if (typeof setPaused === 'function') onPauseState = setPaused;

  const sdk = getSdk();
  if (!sdk || sdk.environment === 'disabled') {
    syncMute();
    return false;
  }
  try {
    await sdk.init();
    initialized = true;
    platformMuted = Boolean(sdk.game?.settings?.muteAudio);
    syncMute();
    sdk.game?.addSettingsChangeListener?.((next) => {
      platformMuted = Boolean(next?.muteAudio);
      syncMute();
    });
    return true;
  } catch {
    initialized = false;
    syncMute();
    return false;
  }
}

export function notifyLoadingStart() {
  if (!isSdkUsable()) return;
  try { getSdk().game.loadingStart(); } catch {}
}

export function notifyLoadingStop() {
  if (!isSdkUsable()) return;
  try { getSdk().game.loadingStop(); } catch {}
}

export function notifyGameplayStart() {
  if (!isSdkUsable()) return;
  try { getSdk().game.gameplayStart(); } catch {}
}

export function notifyGameplayStop() {
  if (!isSdkUsable()) return;
  try { getSdk().game.gameplayStop(); } catch {}
}

export function triggerHappyTime() {
  if (!isSdkUsable()) return;
  try { getSdk().game.happytime(); } catch {}
}

export async function checkAdblock() {
  if (!isSdkUsable()) return false;
  try {
    return Boolean(await getSdk().ad.hasAdblock());
  } catch {
    return false;
  }
}

export function showMidgameAd(onDone) {
  const sdk = getSdk();
  if (!isSdkUsable() || typeof sdk?.ad?.requestAd !== 'function') {
    onDone?.();
    return;
  }
  let finished = false;
  const resume = () => {
    if (finished) return;
    finished = true;
    onPauseState(false);
    syncMute();
    onDone?.();
  };
  try {
    sdk.ad.requestAd('midgame', {
      adStarted: () => {
        onPauseState(true);
        onAudioState(true);
      },
      adFinished: resume,
      adError: resume,
    });
  } catch {
    resume();
  }
}

export function showRewardedAd({ onReward, onUnavailable } = {}) {
  const sdk = getSdk();
  if (!isSdkUsable() || typeof sdk?.ad?.requestAd !== 'function') {
    onUnavailable?.('sdk_disabled');
    return;
  }
  let settled = false;
  const finish = (rewarded, reason) => {
    if (settled) return;
    settled = true;
    onPauseState(false);
    syncMute();
    if (rewarded) onReward?.();
    else onUnavailable?.(reason ?? 'ad_error');
  };
  try {
    sdk.ad.requestAd('rewarded', {
      adStarted: () => {
        onPauseState(true);
        onAudioState(true);
      },
      adFinished: () => finish(true),
      adError: (_err, data) => finish(false, data?.reason ?? 'unfilled'),
    });
  } catch {
    finish(false, 'exception');
  }
}
```

### Mandatory Lifecycle & QA Redlines

- **Mute priority:** `platformMuted` (`SDK.game.settings.muteAudio`) always overrides the game's internal sound toggle. If the portal sets `muteAudio = true`, the game stays silent even if the player taps an in-game unmute button.
- **Pause & silence during ads:** Inside `adStarted`, pause both game simulation/timers and all Web Audio / `<audio>` channels immediately; restore inside both `adFinished` and `adError`.
- **AdBlock graceful degradation:** Never lock gameplay, show blocking modals, or throw uncaught rejections when `hasAdblock()` is `true` or `requestAd` triggers `adError` (`reason: "unfilled"`). Rewarded ad buttons should fail softly (e.g., show a brief toast that ads are currently unavailable) while core gameplay continues.
- **Accurate `gameplayStart` / `gameplayStop`:** Fire `gameplayStart()` only when interactive play actually starts or resumes (not on splash logos or main menus), and fire `gameplayStop()` on pause, menus, level end screens, and game over. Keep `happytime()` reserved for major wins or high scores.

## Local Export, Cover Artwork & English Store Metadata

Before opening any browser portal, prepare every upload artifact locally so the submission step requires zero manual file assembly from the user:

1. **Export from `/export`, not raw files:** Download `<origin>/motion-api/games/<gameId>/export` (never assemble directly from `/files`), unzip to a temporary directory, delete export-added local helpers (`serve.mjs`, `Start-Mac.command`, `Start-Windows.bat`, `PLAY-README.txt`) when absent from `GET <origin>/motion-api/games/<gameId>/files`, prune Studio directories (`game.json`, `publish/`, `design/`, `trailer/`, `wechat-minigame/`, `assets/playtests/`), and repack with `index.html` directly at the ZIP root as `<slug>-crazygames.zip`. If `/export` responds `413`, stop and reduce heavy image/audio/3D file sizes non-destructively first.
2. **Prepare cover artwork & gameplay media:** Fetch the game cover (`<origin>/motion-api/games/<gameId>/play/assets/cover.png` or the `cover` field returned by `openmotion_game_get`) to a local image file; if the Developer Portal asks for gameplay screenshots, capture native frames with `openmotion_game_playtest` without modifying `assets/cover.png`.
3. **Draft English listing metadata:** From `openmotion_game_get` metadata and verified input bindings, prepare ready-to-fill English copy:
   - **Title:** Clear English title matching the game build.
   - **Description:** Concise 2–4 sentence English overview highlighting the core hook, progression, and win/loss loop.
   - **Tags:** 3–5 accurate genre/mechanic tags (e.g. `Action`, `Arcade`, `Puzzle`, `Casual`, `Physics`).
   - **Controls:** Explicit key/mouse/touch instructions verified in `openmotion_game_playtest` (e.g. `WASD / Arrow keys to move, Space to jump, Mouse click to interact`).

## Visible Browser Automation (`publish-portal.mjs`) & QA Sandbox

CrazyGames has no official upload CLI, so drive both the optional preview sandbox and `developer.crazygames.com` through the visible persistent Chrome helper `skills/openmotion-game/scripts/publish-portal.mjs` (profile stored at `~/.openmotion/publish-profiles/crazygames`):

1. **Optional QA Tool pre-check (`crazygames-qa`):**
   - Append `?useLocalSdk=true` and `?muteAudio=true` during local verification to test simulated ad overlays and portal mute priority.
   - Optionally launch `node skills/openmotion-game/scripts/publish-portal.mjs open crazygames-qa` to open `https://www.crazygames.com/preview` visibly.
   - If login or CAPTCHA appears, pause and ask the user to clear it in the visible Chrome tab; otherwise upload `<slug>-crazygames.zip` (`upload crazygames-qa --file <zipPath>`) and confirm zero 404s, initial download ≤ 50 MB (target ≤ 20 MB for mobile homepage), and expected SDK v3 logs (`loadingStart`, `loadingStop`, `gameplayStart`, `gameplayStop`, `requestAd` pause/mute and `adError` recovery).
2. **Developer Portal automation (`crazygames`):**
   - Launch `node skills/openmotion-game/scripts/publish-portal.mjs open crazygames` to open `https://developer.crazygames.com/` in visible Chrome.
   - Check `needsLogin` and `hasCaptcha` in the returned JSON. Never ask for passwords, SMS codes, or session cookies in chat, and never fill password fields (`SAFETY_STOP_PASSWORD`). If login or human verification is present, stop and ask the user to complete sign-in directly inside the Chrome window, then wait via `node skills/openmotion-game/scripts/publish-portal.mjs wait-login crazygames` (or resume once the user replies).
   - Once authenticated, use `inspect`, `click`, `fill`, and `upload` commands against element `--ref`, `--label`, `--text`, or `--selector` targets to create a new game (or open the target draft), upload local `<slug>-crazygames.zip`, upload the cover artwork/screenshots, choose Basic Launch or Full Launch + orientation + category, and populate every English field (`Title`, `Description`, `Tags`, `Controls`), saving the draft.
   - **Strict final-submit guard:** Never click `Submit for review`, accept CrazyGames developer agreements, or trigger irreversible publish/payment/delete actions (`publish-portal.mjs` enforces `SAFETY_STOP_FINAL_SUBMIT`). Stop right before final submission, verify the saved draft state with `inspect`, and hand the visible browser tab to the user for personal review and submission.

## Agent Execution Workflow

When the user selects **CrazyGames** in the publish panel or asks to package, adapt, or publish a game for CrazyGames (only pause for sign-in, CAPTCHA, or final submission confirmation):

1. **Inspect current project:** Call `openmotion_game_get` and `openmotion_game_read_file` on `index.html` and primary JS entry modules to check `crazygames-sdk-v3.js` / `CrazyGames.SDK` presence, orientation, asset sizes, and English title/description metadata.
2. **Adapt & integrate SDK v3 on demand:**
   - Keep Basic Launch builds SDK-free only when the user specifically wants a quick no-SDK test under 50 MB and no partial SDK hooks exist.
   - Whenever Full Launch monetization is needed, requested, or SDK hooks are incomplete, wire `crazygames-sdk-v3.js` plus the defensive `cgSdk.js` wrapper into `index.html`, audio controller, pause loop, `gameplayStart`/`gameplayStop`, and midgame/rewarded ad spots.
   - Keep `/motion-api/assets/.../media` URLs as untouched whole literals and convert any leading-slash paths (`/assets/...`) to relative `./...` paths. Run `openmotion_game_validate` and `openmotion_game_playtest` confirming zero runtime errors, working mute control, and clean win/loss/restart flow, update English `openmotion_game_update_meta`, and restore status via `openmotion_game_set_status("ready")`.
3. **Export local ZIP, cover & English listing copy:** Build `<slug>-crazygames.zip` locally from `/motion-api/games/<gameId>/export` (matching Studio's right-hand Basic Launch reference checks: root `index.html`, ≤ 1,500 files, ≤ 50 MB Basic / ≤ 250 MB Full Launch), save cover/screenshot files locally, and prepare English `Title`, `Description`, `Tags`, and `Controls`.
4. **Drive QA sandbox & Developer Portal automatically:** Optionally verify `<slug>-crazygames.zip` in `crazygames-qa`, then launch `publish-portal.mjs open crazygames`, pause only if login/CAPTCHA is required, and complete game creation, ZIP/cover upload, and English metadata entry automatically.
5. **Hand off before final submission:** Report verified archive size, file count, Basic vs Full Launch SDK v3 status, prepared English metadata, and filled portal fields (strictly without claiming unverified portal results), and ask the user to inspect the visible CrazyGames Developer Portal window and click `Submit for review` personally.
