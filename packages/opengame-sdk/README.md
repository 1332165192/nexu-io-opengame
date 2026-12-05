# `@opengame/sdk` (`OpenDesignGameSDK`)

Zero-dependency modular client SDK base for OpenGame projects.

## Architecture

- **`src/core/` (`SdkKernel`)**: Thin shared kernel owning unified `OpenDesignGameSDK` global configuration (`src/core/config.ts`, mounting `window.OpenDesignGameSDK` plus compatibility aliases `OpenGameSDK`, `GameBridge`, `OpenGamePlaygama`), host platform detection (`openpaas`, `playgama`, `wechat`, `douyin`, `telegram`, `youtube`, `crazygames`, `poki`, `web`), lifecycle dispatching (`firstFrameReady`, `ready`, `gameplayStart`, `gameplayStop`, host suspend/resume & audio interruption), ref-counted `AudioGuard` mute locks, compatible `AbortSignal` fallback, and structured event bus.
- **`src/modules/`**: Opt-in capability plugins assembled via `bridge.use(module)`:
  - `ads`: Monetization guard core + adapters (`mock`, `minigame`, `adsgram`, `monetag-tma`, `youtube`, `crazygames`, `poki`, plus host-specific adapters added by target integrations)
  - `storage`: Cross-host persistence (`sud.*`, `wx/tt.*`, `ytgame.game.loadData/saveData`, `localStorage`, memory fallback)
  - `device`: Haptic feedback (`vibrate`) and logical viewport + capsule safe-area rect (`getViewport`)
  - `share`: Native host share (`sud.shareAppMessage`, `wx.shareAppMessage`, Web Share / clipboard fallback)
  - `ui`: Lightweight native/web `showToast` and `showModal`
  - `engagement`: Cross-platform score submission (`ytgame.engagement.sendScore`, `wx.setUserCloudStorage`, event fallback)
- **`src/bridges/`**: Standalone browser/export script generators for channel packagers (`crazygames-sdk-bridge.js`, `telegram-sdk-bridge.js`).

## Boundaries

- Zero Node.js built-in imports.
- Zero Studio/Gateway imports.
- Safe in non-DOM pure-JS runtimes and standard browsers.
