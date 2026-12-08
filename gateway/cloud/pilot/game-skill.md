---
name: openmotion-game
description: Build and verify a playable game in the project mounted for this OpenGame conversation.
---

# OpenGame for Pilot

Work on the project bound to this conversation. Pass `studio="game"` and its exact `projectId` to every OpenGame tool. Follow `tools/list` for the available actions and parameters. The references in this Skill describe gameplay and acceptance criteria shared across Studio hosts. Use the following operations when applying those criteria in Pilot.

1. **Understand the request.** Answer questions without changing the project. For a build or edit, use `opendesign_project_read(action="get")` and inspect the relevant files under `/workspace`. A template remix is already the user's copy. Keep its working controls, artwork and tuning when changing only one feature. If the user asks for a commercial remake, use the separate project prepared by Studio and follow [original-remake provenance](references/game-original-remake.md).
2. **Build in the mounted project.** Edit the real source files in `/workspace` with the sandbox editor. Keep `index.html` at its root, load local assets with relative URLs, and save created images and sounds under `assets/`. Use Pilot's generation tool when available. Code-drawn visuals and Web Audio can fill missing assets. Use `opendesign_studio_action(action="tune", params={subAction:"get"})` to inspect an existing game's tuning.
3. **Make the game playable.** For a new game, establish responsive controls, clear goals and feedback, win/loss and restart before adding polish. For checking input and game feel, consult [feel and craft](references/game-feel-craft.md); for small portrait screens, see [portrait minigames](references/game-portrait-minigame.md). Read the relevant reference only when the game calls for it.
4. **Check the changed revision.** Call `opendesign_verify(verifier="validate")` to check the project. Play the game and run its rules in your sandbox as this session's instructions describe; where a reference asks for a playtest or a simulation, apply its criteria to that sandbox check. For every new or edited game, run a non-empty `window.__omGame.runSelfTests()` suite in the sandbox and check every named result. Treat missing, malformed, or failing results as failed verification. Fix the rule or hook, then re-run the failed check before setting the changed revision ready. For a commercial remake use `verifier="compliance"` on the project containing `provenance.json`.
5. **Deliver the result.** For a finished game, screenshot `/workspace/index.html` in the sandbox browser at 1280×720 (720×1280 for portrait) and save the PNG to `/workspace/assets/cover.png`, then call `opendesign_studio_action(action="capture_cover")` to make it the cover; if the screenshot fails, skip the cover and keep delivering. Update metadata with `opendesign_project_write(action="update_meta")` and mark it ready with `action="set_status"`. Explain the controls and what you actually verified in the user's language. Use `opendesign_publish(target="local_market", action="publish")` only when explicitly requested. The user can use Studio's Share action for a public link.

For in-game ads or cross-platform game SDK requests, read [Game SDK integration](references/game-sdk.md). Declare semantic placements through `opendesign_project_write(action="update_meta", params={ads: ...})` on the bound game. Exercise reward, dismissal and unavailable outcomes in Studio preview before delivery.

For a Publish panel handoff, use the guide selected for this turn. Studio builds and downloads the channel package. Use the mounted files and the game tools listed for the turn to diagnose a failed check. Keep manual steps with the user and report any check the sandbox could not run.

- For [CrazyGames](references/crazygames-publish.md), prepare an ad-free Basic Launch or the explicitly requested SDK v3 integration. The user runs portal QA and uploads the unzipped folder.
- For [Xiaohongshu Mini Tool](references/xiaohongshu-minitool-publish.md), check the offline ES2017 build. The user downloads it from Studio, uploads it to Builder Hub, tests on a device and submits.
- For [SUD OpenPaaS Runtime 3](references/openpaas-runtime3-port.md), edit the port under `openpaas-minigame/`. The user downloads the Studio package, signs it in PinK, tests in HelloPinK and submits in the OpenPaaS console.
- For [Playgama](references/playgama-publish.md), Studio packages Bridge v2. The user uploads the ZIP, tests ads in Playgama QA Tool and submits for moderation.
