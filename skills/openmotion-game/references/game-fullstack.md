# Full-Stack Cloud Games (Auth + Database + Server Functions)

Use this guide whenever a game project enables `fullstack: true` or requires player authentication, persistent cloud saves, verified leaderboards, or server-side anti-cheat.

## 1. Architecture & Mutual Exclusion

- **Dual-track runtime**: Every full-stack game scaffolds with a zero-config per-game local backend (`.backend/store.json`) and canonical Supabase SQL/Edge-Function templates (`supabase/migrations/001_om_game_core.sql`, `supabase/functions/*/index.ts`). Creators can test immediately without credentials and optionally switch to remote Supabase BYOK in the `Cloud` panel or via `openmotion_game_update_meta`.
- **Playable Ads are strictly offline**: `playableAd: true` and `targetPlatform: "playable"` forbid any network requests (`connect-src 'none'`) and are mutually exclusive with `fullstack: true`. Never add `sdk/game-bridge.js` network calls or auth/leaderboard modals inside a Playable Ad.

## 2. Unified `GameBridge` SDK (`sdk/game-bridge.js`)

Never scatter raw `fetch()`, `wx.login()`, or `FBInstant.*` calls across gameplay code. Route all backend interactions through `sdk/game-bridge.js`:

- **Auth (Guest-First Lossless Upgrade Funnel)**:
  1. On boot, call `await GameBridge.restoreSession()` then `await GameBridge.ensureSession()` so players enter gameplay immediately without a blocking login wall.
  2. Offer an optional Account modal where guests can upgrade to an email/password account via `GameBridge.linkAccount(email, password, nickname)` — keeping the exact same `user.id`, saves, and leaderboard history.
  3. Existing accounts sign in with `GameBridge.login(email, password)` or create a new account with `GameBridge.signUp(email, password, nickname)`.
  4. Mini-game platforms (`wechat`, `tiktok`, `meta`) exchange platform login codes through `GameBridge.exchangePlatformAuth(code, platform, nickname)`.
- **Cloud Saves (Optimistic Concurrency)**:
  - Load with `await GameBridge.loadSave(slot = 'default')`.
  - Save at level completion, checkpoint, or run end with `await GameBridge.saveProgress({ level, coins, payload })`. `GameBridge` automatically handles `expectedRevision` and resolves `409 REVISION_CONFLICT`.
- **Anti-Cheat Run Tickets & Leaderboard**:
  - Call `await GameBridge.startRun()` when a run begins to obtain a one-time server `runId`.
  - On run completion, call `await GameBridge.submitScore({ score, board })` (or `submitVerifiedScore(score)`). The server validates run ownership, single-use ticket, minimum duration, and max score-per-second rate before writing to `leaderboard_scores`.
  - Fetch leaderboard + caller rank in one round trip via `await GameBridge.getLeaderboard('main', 10)`.
- **Offline Playtest Mode (`?omMockCloud=1`)**: `openmotion_game_playtest` automatically appends `?omMockCloud=1`, switching `GameBridge` to deterministic in-memory mock data so tests never pollute real player records.

## 3. Core Database Schema & RLS Contract

Keep custom game state inside `game_saves.payload` (`jsonb`) on top of the 4 RLS-enforced tables in `supabase/migrations/001_om_game_core.sql`:

- `player_profiles`: public read, owner-only write (`auth.uid() = id`).
- `game_saves`: owner-only read/write (`auth.uid() = user_id`), composite key `(user_id, slot)`, optimistic `revision` integer.
- `game_runs`: RLS enabled with no client write policy; written/consumed exclusively by `start-game-run` and `submit-score-verify`.
- `leaderboard_scores`: public read; written exclusively by `submit-score-verify`.

## 4. Configuration & Security Boundaries

- Configure backend provider (`local` | `supabase` | `none`), enabled `authProviders` (`anonymous`, `email_password`, `platform_native`), feature `capabilities`, and `antiCheat` thresholds (`minRunDurationMs`, `maxScorePerSecond`, `maxScore`) via `openmotion_game_update_meta({ id, backend })`.
- Update client files, `supabase/migrations/*.sql`, and `supabase/functions/**/*.ts` via `openmotion_game_write_files`.
- **Never** place `service_role`, `sb_secret_`, `WX_APP_SECRET`, `FB_APP_SECRET`, or `TT_CLIENT_SECRET` in client files (`index.html`, `client.js`, `sdk/game-config.js`, `sdk/game-bridge.js`). `openmotion_game_validate` blocks leaked secrets automatically.
