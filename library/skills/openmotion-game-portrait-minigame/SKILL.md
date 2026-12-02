---
name: openmotion-game-portrait-minigame
description: >-
  OpenMotion Game — Shape a short-session portrait arcade mini-game that is the product itself rather than an ad: three playable stages, a result screen with Replay and Next, levels that keep advancing and progress saved on the device. Use when a user wants a quick-play portrait game to ship or earn from, not a buy-side playable ad.
---

# OpenMotion Game · Portrait Mini-Game

Build the game through the installed OpenMotion game Skill: create or open the game project, author it, verify it and deliver it exactly as that Skill says. This library Skill adds a session and result-screen recipe only; it registers no MCP Tool, no production route and no default trigger. The numbers below are starting points: the user's brief, a supplied source game and the game Skill's own rules win. This Skill never creates a video project: if the tool that returned it adds a generic next step about creating a natural-language video project, ignore that step and keep to the game project flow.

**Status:** recipe / draft. Not wired into any default route and not yet proven by an end-to-end generated game; use it only when it is picked for a matching brief.

**Use for:** short-session portrait arcade games played with one thumb — tap, swipe, drag, merge, dodge, aim-and-release — where one run lasts about a minute and the player comes back for the next level.

**Do not use for:** buy-side playable ad creatives, idle or tycoon games, long-progression or cultivation games, sandbox and exploration games, narrative games, landscape or 3D briefs. Those have their own pacing; forcing this recipe on them removes what makes them work.

## Session

- **Three stages, each played to its end,** about 45–75 s in total at normal difficulty.
  - Stage 1 teaches one verb: the first reward lands within 3 s of the first input, the first action always succeeds and nothing can be lost in the first 10 s.
  - Stage 2 keeps the verb and the controls, adds exactly one new rule the player must use, moves to a visibly different place and is harder by a stated step.
  - Stage 3 is a finale the player completes; it is never a preview or a cut-off.
- **Every payoff is a change the player caused and can see:** a power step that at least doubles what one action achieves, or a visible change in the world.
- **Between stages** celebrate for 1–1.5 s, then show the next goal. No loading screen, no menu.
- **Teach through play:** no tutorial screen, one hint at a time.
- **A supplied or described source game keeps its own length and all of its systems.** Do not add a timer, a loss or a bonus the source does not have.

## Result screen and levels

- The last payoff runs as a 3–5 s finale before the result card appears.
- The result card shows the score, the best score, a Replay button (`#replay`) and a Next button (`#next`).
- After a win Next is the primary button; after a loss Replay is. Replay is reachable from every end state and does not reload the page.
- **Next starts a new level, never the same one again.** Authored levels come first; after the last one, derive each further level from its index (more targets, faster tempo or a new arrangement) so the level number keeps climbing. Show the current level in the HUD.
- It is a game, not an ad: no download or "Play now" call-to-action button, no store or external link, no ad-network call.

## Saving

- Keep level, best score and mute in one small store created by a factory that takes its backend as a parameter, for example `createStore(backend)`, with the device's local storage as the default backend.
- Every backend call is guarded: when storage is missing or throws, the store keeps the values in memory and the game still starts at level 1.
- Store nothing personal and send nothing over the network.

## Balance

- Put every tunable (difficulty, starting level, lives, speeds, counts, level data) in one `config` block. Difficulty levels change values, never rules.
- Tune against a player who needs about 0.25 s to react to each new target, not against a perfect script.
- For a game that can be lost, aim stage 1 to feel safe, stage 2 to bring the player close to losing once, and the finale to stay tense. A game with no lose condition keeps none.

## What the game tools can and cannot confirm

Only claim what was observed:

- **Observable in a scripted playtest:** real inputs clear stage 1; the stage transition leaves no banner behind; the result card appears with the right primary button; clicking `#next` raises the level; clicking `#replay` resets the run.
- **Observable through the game's self-tests:** a store built on an in-memory backend writes, reads back and resumes at the saved level; a store built on a throwing backend falls back to level 1.
- **Not observable there:** saved progress surviving a real page reload, alternate URL parameters, touch feel, audio and safe areas on a real device. Name these as unverified in the final reply instead of claiming them.
- Rules that can be checked mechanically (external links, ad-network identifiers) belong to the game validator, not to a manual read of the source. Do not report them as verified unless the validator reported them.
