---
name: opendesign-game
description: >-
  Build, remix, iterate, validate, simulate, playtest, capture covers/trailers, and publish playable 2D, 3D, and
  9:16 browser games in OpenDesign Game Studio, or search and preview 2D sprites and 3D game models, using the
  unified opendesign_* MCP kernel. Do not use for HTML slide decks/prototypes (opendesign-design), motion videos
  (opendesign-motion), or standalone media generation (opendesign-media).
---

# OpenDesign Game Studio

Build, iterate, verify, and publish playable single-player (or explicitly requested multiplayer) browser games through the unified `opendesign_*` MCP kernel.

## Core Kernel v2 lifecycle

1. **Inspect or browse before creating**:
   - Resume an existing game or check workspace games: `opendesign_project_read(action="list"|"get", studio="game", projectId?)`.
   - Browse built-in remixable templates or public 2D/3D game assets: `opendesign_catalog(kind="templates"|"models_2d"|"models_3d", action="list"|"search"|"get", studio="game", query?)`.
2. **Create or remix**:
   - New game from brief: `opendesign_project_write(action="create", studio="game", title?, params={ prompt, genre?, style?: "2d"|"3d"|..., setting?, orientation?: "portrait"|"landscape", playableAd?, multiplayer? })`. Always pass `style: "3d"` for 3D briefs so vendored Three.js kits scaffold automatically.
   - Remix an existing game/template (templates are read-only): `opendesign_project_write(action="duplicate", studio="game", projectId, params={ ... })`.
3. **Read before editing**:
   - Inspect files with `opendesign_file_read(studio="game", projectId, path?)` (omit `path` to list files).
4. **Write source files atomically**:
   - `opendesign_file_write(action="write", studio="game", projectId, requestId, files=[{ path, content }], deletes?)`. Game files require no revision lock (`concurrency: "none"`), while read-only templates must be remixed via `duplicate` first.
   - Update metadata or lifecycle status: `opendesign_project_write(action="update_meta"|"set_status", studio="game", projectId, title?, status?: "building"|"ready"|"failed")`.
5. **Verify before delivery or publishing**:
   - Always run static & runtime checks: `opendesign_verify(studio="game", projectId, verifier="validate")`.
   - When `hasLogicModule` is true, run deterministic ticks: `opendesign_verify(studio="game", projectId, verifier="simulate", params={ scripts?, maxTicks? })`.
   - When verifying rendering/controls in headless Chrome: `opendesign_verify(studio="game", projectId, verifier="playtest", params={ scripts?, durationMs? })`.
   - Never claim a game passed validation or is playable without observing passing tool output from the latest files.
6. **Studio actions (cover, trailer, WeChat)**:
   - Cover capture: `opendesign_studio_action(studio="game", projectId, action="capture_cover", params={ delayMs? })`.
   - Trailer: `opendesign_studio_action(studio="game", projectId, action="trailer", params={ actions? })`.
   - WeChat Mini Game: call `opendesign_studio_action(studio="game", projectId, action="wechat", params={ subAction: "status" })` first; never ask the user for private key text or local key file paths.
7. **Publish & present**:
   - Local publish (when requested or explicitly authorized by the user): `opendesign_publish(target="local_market", action="publish", studio="game", projectId, requestId)`.
   - Open/preview in Studio: `opendesign_present(target="artifact", studio="game", projectId)` (or `assetId` + `versionId` for a standalone asset).

## Hard invariants

- **No unrequested paid generation**: Do not call `opendesign_capability_run` with `dryRun: false` when the user says no paid assets or has not authorized media generation; use procedural Canvas/SVG/Three.js visuals and Web Audio SFX instead.
- **Multi-turn iteration discipline**: On follow-up turns revising feel, difficulty, visuals, or bugs, inspect current files with `opendesign_file_read`, apply focused edits with `opendesign_file_write`, re-run `opendesign_verify(verifier="validate")`, and re-run `opendesign_publish(target="local_market", action="publish")` if the user requested publishing.
- **L2 craft guides on demand**: Read `opendesign://workflow/game/<section>` (`flow`, `craft`, `controls`, `gates`, `genres`, `sourcing`, `review`, `playable`, `wechat`) only when needed for complex mechanics or platform exports.
