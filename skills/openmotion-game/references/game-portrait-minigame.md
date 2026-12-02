> See [source and execution notes](../PROVENANCE.md).

# Portrait Standalone Mini-Game — Game Mode Recipe

**Scope:** Apply when the user wants a **portrait single-player mini-game that is itself the product** — something players replay, progress through and that can be published to a mini-game platform (the "Ad-revenue game" / 赚钱游戏 intent, "make a game I can ship / earn from"). It is the game-mode counterpart of a playable ad: the same short, readable three-stage session, but the last stage is played to the end, the result screen offers **Replay + Next**, progress is saved, and there is **no advertising call to action anywhere**. Do **not** apply it to an explicitly requested buy-side playable ad creative, to landscape or 3D briefs, or to non-build questions. Neutral UI composer metadata never selects this recipe by itself; the user's request does. Self-contained: read no other reference section unless a rule below is impossible without it.

**Format overrides:** the regular `#start` flow, the `logic.js` boundary by state model, media routing, the `window.__omGame` hook and delivery order all stay exactly as written in `start`. This recipe only adds the session shape, the result screen, saving, tuning and the checks below.

## 1. Non-Negotiable Game-Mode Rules

1. **It is a game, not an ad.** Create or correct the draft with `playableAd=false` (`openmotion_game_update_meta` when a pre-created draft carries the flag). Ship zero download or "Play now" call-to-action buttons, zero app-store or external links, zero ad-network or MRAID calls, zero locked-content teasers that send the player elsewhere, and no ad-network packaging.
2. **Portrait `390×844` design space** scaled by `u = min(containerW / 390, containerH / 844)` on a full-bleed themed backdrop (never black bars, zero horizontal overflow at `390×844`, cover and playtest captured at `720×1280`). One thumb plays everything; primary controls sit in the lower two thirds.
3. **Standard local OpenMotion runtime, zero third-party CDNs:** modular `index.html`, `client.js`, `style.css` (plus `logic.js` when the state model calls for it) so validate, playtest, local and cloud publish keep working. Never collapse into one inlined HTML file.
4. **Three languages** (`en`, `zh-CN`, `es`) in one `strings` table; `?lang=` switches them and no screen leaks an untranslated key.
5. **Every third-party source ships under a new title** with none of its brand, logo, character names or store identity; the user's own game keeps its own title.

## 2. Session Shape

A first session is **three stages** that a Normal-difficulty player finishes in about **45–75 s** (`config.sessionSeconds`, default 60, accepted range 30–300). The structure fills only what the user left open: a described or supplied source game keeps **its own length and every one of its systems** (several resources, upgrade chains, unlockable areas, health and enemies) — never drop a system to fit the window, and never add a timer, a loss or a bonus the source does not have.

- **Stage 1 — learn (payoff at 12–25 s):** one verb, at most 3 active zones, first reward within 3 s of the first input. The first action always succeeds and the player cannot lose in the first 10 s.
- **Stage 2 — twist (payoff at 35–50 s):** same verb and controls, **exactly one new rule** the player must use, a visibly different place, harder by a stated step. A stage that ends on a boss gets its own boss art.
- **Stage 3 — finale (payoff at 50–65 s):** fully playable to its end. Never a preview, a gate or a cut-off.
- **Every payoff is a change the player caused and can see:** a power step that at least doubles throughput (tool, helper, machine, second channel) in economy / carry / tycoon loops, or a visible world transformation in any other loop.
- **Between stages:** 1.0–1.5 s celebration (banner, reward count-up), then the next goal. No loading screen, no menu, no leftover banner on the first frame of the next stage.
- **Teach without a tutorial screen:** the first action teaches the verb; show one hint at a time; teach the first real danger with one brief slow-motion beat per session and skip it on Replay.

## 3. Result Screen, Next and Saving

- **Finale then result:** the last payoff runs as a 3–5 s finale, then a result badge (1.0–1.5 s), then the result card with the **score, the best score, `#replay` and `#next`**.
- **Primary button by outcome:** on a win `#next` is primary and `#replay` secondary; on a loss or a timeout `#replay` is primary. Replay is reachable from every end state and never reloads the page.
- **`#next` advances; it never just restarts.** It starts the next entry of `config.levels`; past the last authored entry it derives the next level from a seeded step (`level` index drives more targets, faster tempo or a new arrangement) so the level number keeps climbing. The HUD shows the current level.
- **Save progress locally** under one namespaced key (`om:<game-id>:save`) holding `{ level, best, muted, lang }`. Read and write through one small `store` object (`get`/`set`) backed by `localStorage` inside `try/catch`: when storage is unavailable or throws (sandboxed previews and playtests block it) the same object keeps the values in memory and the game still plays from level 1. Reloading the page resumes at the saved level with the saved best score. Store nothing personal and send nothing over the network.
- **Local events only:** `track(name, data)` appends to `window.__events` (`start`, `stage`, `win`, `loss`, `next`, `replay`); it never calls a network or an SDK.
- **Ad placements only on request:** when the user explicitly asks for rewarded or interstitial slots, route every call through one `ads` object (`ads.showRewarded()` / `ads.showInterstitial()`) that resolves immediately on the web build and is the single seam a platform port replaces. Never import or call a real ad SDK in the web build.

## 4. Balance and Tuning

- **One `config` block** holds every tunable (`difficulty`, `lang`, `startLevel`, `sessionSeconds`, `lives`, `levels`, speeds, counts, `palette`, `strings`) with URL overrides (`?diff=`, `?lang=`, `?level=`, `?seconds=`). Easy / Normal / Hard change values, never rules.
- **`danger` (0–1)** measures how close the player is to losing. Normal is tuned to the edge: stage 1 peaks at `<= 0.35`, stage 2 at `0.6–0.9`, the finale at `0.5–0.9`; Easy sits lower and Hard higher by a stated step. Pursuers and rivals use rubber-band speed so a struggling player is not buried and a strong one is still pressed.
- **Tune against a human, not a perfect bot:** balance with a scripted player that waits `0.25 s` before reacting to each new target. When the game has a deterministic `logic.js`, expose `pilot`, `referenceRoute` and `summarize` (per-stage `maxDanger`) so `openmotion_game_simulate` proves `reference` clears all three stages inside the danger bands and `idle` loses terminally. **A game with no lose condition** (a source or brief that shows none: tycoon, sandbox, exploration) keeps none: skip the danger bands, the idle-loss proof and the loss card, and prove instead that an idle session stays stable and an active one still reaches every payoff. A real-time game without `logic.js` reports the same per-stage `maxDanger` through `window.__omGame.runSelfTests()`.
- **`?tune` panel:** with `?tune` in the URL show a compact overlay (at most 6 sliders bound to `config` numbers, live without reload, hidden otherwise) so values can be adjusted after delivery without rebuilding the game.

## 5. Verify Before `ready`

Stay inside the playtest budget in `start` (one consolidated playtest, at most 8 captures):

1. `openmotion_game_validate` with zero diagnostics and zero cloud-publish portability warnings, plus a source audit of `index.html` and `client.js` confirming **zero** call-to-action buttons, store or external URLs, ad-network or MRAID identifiers, and a `playableAd` flag that is `false`.
2. Real inputs clear stage 1, the stage transition shows no leftover banner, and stage 3 is played to its finale.
3. The win card shows score, best score, `#next` as the primary button and `#replay`; pressing `#next` raises the level number and changes the layout or the numbers.
4. When the game can be lost, a forced loss shows `#replay` as the primary button; in every game Replay resets cleanly without stacking audio loops.
5. `window.__omGame.runSelfTests()` round-trips the save through the `store` object with an injected in-memory backend (write, read back, resume at the saved level with the saved best score) and proves a throwing backend falls back to level 1 without errors. Persistence across a real page reload cannot be observed in the sandboxed playtest: name it as unverified in the final reply.
6. `?lang=zh-CN` and `?lang=es` show no English or raw keys; `?tune` shows the panel and a slider change takes effect live.

Report in the final reply which of these were verified by playtest and which still need a real device (touch feel, audio, safe areas).
