# Full-Stack & Multiplayer-Ready Cloud Games (Isolated Supabase + Extensible Bridge)

Use this guide whenever a game project enables `fullstack: true` or requires player authentication, persistent cloud saves, verified leaderboards, server-side anti-cheat, or multiplayer realtime rooms.

## 1. Per-Game Isolation & Single-Protocol Architecture

- **Strict per-game isolation (`<gameDir>/backend/`)**: Every full-stack game owns its isolated backend directory (`backend/cloud.manifest.json`, `backend/supabase/config.toml` with unique per-game `project_id` and disjoint local ports, `backend/supabase/migrations/001_om_game_core.sql`, `backend/supabase/migrations/002_om_game_multiplayer.sql`, and `backend/supabase/functions/*/index.ts`). Nothing is shared between different game projects or OpenMotion's main codebase, and `backend/` is automatically excluded from player `/play/` static serving and publish bundles.
- **Single-protocol parity (Local Supabase -> Remote Cloud -> Custom Cloud)**: Both local debugging (`provider: "supabase-local"`, managed per game via Supabase CLI + Docker) and remote production (`provider: "supabase"` BYOK) speak the exact same Supabase HTTP/Postgres/GoTrue/Realtime/Edge-Function protocol. You can also connect a custom HTTP/WebSocket backend (`provider: "custom"`) or plug in custom drivers via `GameBridge.registerDriver(...)` / `GameBridge.registerRoomDriver(...)`.
- **Playable Ads are strictly offline**: `playableAd: true` and `targetPlatform: "playable"` forbid any network requests (`connect-src 'none'`) and are mutually exclusive with `fullstack: true`. Never add `sdk/game-bridge.js` network calls or auth/leaderboard modals inside a Playable Ad.

## 2. Unified `GameBridge` SDK (`sdk/game-bridge.js`)

Never scatter raw `fetch()`, `wx.login()`, or `FBInstant.*` calls across gameplay code. Route all backend and multiplayer room interactions through `sdk/game-bridge.js`:

- **Auth (`GameBridge.auth` / top-level aliases — Guest-First Lossless Upgrade)**:
  1. On boot, call `await GameBridge.restoreSession()` then `await GameBridge.ensureSession()` so players enter gameplay immediately without a blocking login wall (handle network errors gracefully when local Supabase is stopped).
  2. Offer an optional Account modal where guests can upgrade via `await GameBridge.upgradeGuest({ email, password, nickname })` — keeping the exact same `user.id`, saves, and leaderboard history.
  3. Existing accounts sign in with `await GameBridge.signIn({ email, password })` or create a new account with `await GameBridge.signUp({ email, password, nickname })`.
  4. Mini-game platforms (`wechat`, `tiktok`, `meta`) exchange platform login codes through `await GameBridge.exchangePlatformAuth({ code, platform, nickname })`.
- **Cloud Saves (`GameBridge.db` — Optimistic Concurrency)**:
  - Load with `await GameBridge.loadSave(slot = 'default')`.
  - Save at checkpoints or run end with `await GameBridge.syncSave({ level, coins, payload })`. `GameBridge` automatically checks `revision` and surfaces `409 SAVE_CONFLICT` cleanly.
- **Anti-Cheat Run Tickets & Leaderboard (`GameBridge.functions`)**:
  - Call `await GameBridge.startRun()` at round start to mint a one-time server `runId` and seed.
  - At round end, call `await GameBridge.submitScore(score, { board })` to verify run ownership, elapsed duration, and score rate before updating `leaderboard_scores`.
  - Fetch rankings via `await GameBridge.leaderboard(20, 'main')`.
- **Multiplayer & Realtime Rooms (`GameBridge.rooms`)**:
  - Unified API across `supabase-realtime` (Phoenix Channels + `002_om_game_multiplayer.sql`), `openmotion-ws` (`/rooms/:code`), and `custom-ws` (or plugins via `GameBridge.registerRoomDriver`):
  - `createRoom({ code, maxPlayers })`, `joinRoom(code)`, `sendInput(action)`, `broadcast(event, payload)`, `startMatch()`, `onState(cb)`, `onPresence(cb)`, `onEvent(cb)`, `leaveRoom()`.

## 3. Core Database & Multiplayer Schema (`backend/supabase/migrations/`)

- `001_om_game_core.sql` (`player_profiles`, `game_saves`, `game_runs`, `leaderboard_scores`) with row-level security (`auth.uid()` owner isolation).
- `002_om_game_multiplayer.sql` (`game_rooms`, `game_room_players`) with authenticated read, host-only updates, and `supabase_realtime` publication enabled.

## 4. Configuration & Security Boundaries

- Configure provider (`supabase-local` | `supabase` | `custom` | `none`), `authProviders`, `capabilities`, `antiCheat` thresholds, `custom` endpoints, and `multiplayer` (`enabled`, `transport`, `maxPlayers`, `roomServerUrl`) via `openmotion_game_update_meta({ id, backend })`.
- Write client files, `backend/supabase/migrations/*.sql`, and `backend/supabase/functions/**/*.ts` via `openmotion_game_write_files`.
- **Never** place `service_role`, `sb_secret_`, `WX_APP_SECRET`, `FB_APP_SECRET`, or `TT_CLIENT_SECRET` in client files (`index.html`, `client.js`, `sdk/game-config.js`, `sdk/game-bridge.js`). `openmotion_game_validate` blocks leaked secrets automatically.
