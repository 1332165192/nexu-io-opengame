> Written for OpenMotion; see [source and execution notes](../PROVENANCE.md).

# Clean-Room Original Remake (`原创商业重制`)

Use this workflow whenever a creator wants to transform a built-in template or reference genre into an **independent, high-craft, store-ready original game** (such as WeChat Mini Game, Douyin, TapTap H5, or software-copyright filing preparation) while preserving full gameplay enjoyment and interactive polish.

## 1. Positioning & Non-Negotiable Red Lines

- **Official framing:** Always present this process as **Clean-Room Original Remake (`原创商业重制`)** — rebuilding an original title from abstract gameplay mechanics with freshly authored code, art, audio, and verifiable asset provenance.
- **Forbidden framing:** Never call, position, or describe this workflow as "copyright laundering", "anti-plagiarism", "evading similarity checks", or `洗版权 / 防查重`.
- **No legal guarantee:** OpenGame is an AI authoring tool and does **not** provide legal advice, copyright clearance, or commercial compliance warranties. Every generated `COMMERCIAL_AUDIT.md` must state clearly that automated checks are technical pre-submission aids only and do not constitute legal assurance.
- **Mandatory Fast-Path Break:** Built-in templates may ship compiled third-party engine exports (e.g., Cocos Creator `cocos-js/`, `src/settings.json`, sharded `.ttf.part*` fonts, or bundled third-party SDKs). Whenever commercial release, store submission, IP hygiene, de-templating, or original remake intent is expressed on a compiled template copy, **never** deliver the template copy as-is and **never** edit copied template files in place. Start a detached project via `openmotion_game_create` with zero files carried over from the reference package.

## 1.5 Trigger Timing, Audit-First Triage & Platform Boundaries

- **Keep casual remix fast:** Do **not** force Clean-Room Original Remake on default non-commercial template remixes; only trigger early when the creator explicitly requests commercial release, store submission, soft-copyright prep, or original remake.
- **Keep read-only Q&A read-only:** If the creator only asks whether a template carries copyright/review risk, answer honestly (optionally running read-only `scripts/audit-original-remake.mjs` on an existing workspace project) without creating or editing game files, and offer Clean-Room Original Remake as an explicit opt-in.
- **Audit-first triage before rewriting existing projects (`< 1s` scan via `scripts/audit-original-remake.mjs --china-store`):**
  - **Green (clean scratch or already-remade project, all checks pass):** Do **not** rewrite; proceed directly to platform export/publish.
  - **Yellow (clean source and art, missing only lightweight store UI/hygiene such as opening `健康游戏忠告`, CADPA `8+/12+/16+` modal, Simplified Chinese strings, or image compression):** Patch surgically in place **without** altering gameplay or replacing the creator's art.
  - **Red (compiled engine residue such as `cocos-js/`, sharded blobs, or high AST/dHash overlap with templates):** Warn clearly, **never silently overwrite the existing project**, and after explicit user confirmation detach into a new project via `openmotion_game_create` while **preserving the creator's intentional theme/balance customizations and original user-uploaded art** (rebuilding only the risky template engine and unmodified template assets).
- **Honest platform alignment scope:**
  - *Universal clean-room foundation (covered):* Independent modular code, original art/audio, `provenance.json`, 9-pillar automated self-check, 60-page CPCC soft-copyright source kit, and TapTap H5 single-root zip + clean 512×512 icon packaging.
  - *WeChat Mini Game (partial — sandbox verified, real DevTools submission still required):* DOM-free `wechat-minigame/game.js`, capsule clearance, `wx.onHide`/`wx.onAudioInterruptionBegin` lifecycle, and `WXImage` readiness checks align with public WeChat developer docs and mock-sandbox checks; real device testing, official `游戏深度保护`, WeChat DevTools upload, ICP filing, and human review remain mandatory via Game Studio's WeChat publish workflow.
  - *Douyin Mini Game (adapter not yet included):* Shares the universal clean-room & soft-copyright base, but Douyin's `tt.*` runtime, mandatory sidebar revisit (`tt.navigateToScene`), 20 MB total-package cap, and strict manual anti-reskin review require a dedicated Douyin platform adapter beyond this base workflow.

## 2. Five-Stage Clean-Room Pipeline (Quality × Review Readiness)

### Stage 1 — Isolated Spec & Feel Parity Extraction (`design/gameplay-spec.md`)

Enforce a strict **Clean-Room Wall** between reference study and production **while ALWAYS completing all 5 stages end-to-end in the same run**:

1. **Continuous end-to-end execution (MANDATORY — never stop at Stage 1 or `draft`):** Never finish the turn after writing `design/gameplay-spec.md`, writing a plan, or calling `openmotion_game_create`. Inside Studio Super Agent (Codex/Claude), execute Stages 1→5 continuously in one run until the new detached game is built (`openmotion_game_write_files`), verified (`validate` + `playtest` + `capture_cover`), audited (`scripts/audit-original-remake.mjs --china-store`), marked `ready` (`openmotion_game_set_status`), and presented (`present_artifact(kind="game-project", projectId=newId)`). Keep Stage 1's `design/gameplay-spec.md` strictly black-box and theme-agnostic (zero code snippets, identifiers, filenames, CSS rules, pixel coordinates, or reference theme/IP nouns) and never open reference scripts/configs/assets again once Stage 3 starts. (Only use separate read-only Spec Analyst / fresh Builder subagents when the host explicitly supports orchestrated subagents — and even then the parent coordinator must finish all 5 stages and deliver the playable game before replying.)
2. **Extract abstract rules, traceable math invariants (`INV-1..N`), AND a mandatory `Must-Preserve Feel & Interaction Parity Checklist` (`FEEL-1..8`):**
   - Core loop, 3C control responsiveness (e.g., floating virtual joystick deadzone, tap-to-tray arc speed, swipe feel, auto-aim cadence).
   - Entity archetypes, occlusion/collision boundaries, wave/stage pacing, economy, tools/upgrades/evolutions, and climax/boss phases.
   - **Solvability & fairness invariants (`INV-1..N`):** Assign stable IDs to genre-critical math rules so the remake never ships broken stages (e.g., for layered tile-match/puzzles: reverse-constructed solvable layouts, symbol counts divisible by match size, smooth onboarding Stage 1 vs genuinely deep Stage 2; for 3D physics drop/merge: explicit 3D camera pitch/container bounds, collision groups, and post-merge wall-clamping so larger merged bodies never tunnel out; for dual-phase strategy/grid auto-battlers: non-overlapping grid placement, deterministic merge upgrades, and isolated prep-vs-battle state transitions; for action games: fair telegraph timing, non-unfair spawns, readable danger warnings).
   - **Must-Preserve Feel & Micro-Interaction Parity (`FEEL-1..8`):** List 5–8 concrete tactile feedback curves and signature moments with stable IDs (e.g., ease-out flight arcs, sliding tray auto-sort, hit-flash & knockback, floating popups, combo pitch escalation, danger-state pulse, Undo/Pop-out/Shuffle polish, screen-wide magnet/bomb, boss warning lines). Tag items `[Observed Parity]`, `[Parity Upgrade]` (when filling a clear UX polish gap), or `[Store-Safe Abstraction]` (when replacing store-unsafe template stubs such as fake web rewarded-ad alerts with clean self-contained mechanics). Stage 5 must check off every single item.
3. **Strict prohibition:** Never copy, transpile, rename, or retain any script, minified bundle, JSON level table, sprite atlas, Spine rig, texture, audio clip, font file, CSS stylesheet, or SDK wrapper from the reference template.

### Stage 2 — Four-Axis Anti-Reskin Blueprint & Asset Plan (`design/remake-plan.md`, `design/style.md`, `design/assets.csv`)

To pass human platform review without looking like a thin reskin ("同质化/换皮"), explicitly lock **all four divergence axes** in `design/remake-plan.md`:

1. **Cross-theme world & character silhouettes:** Reject near-clone swaps (e.g., never turn modern zombies into slightly different mutant soldiers). Pick a visually unmistakable fantasy, cast, and enemy roster.
2. **Distinct palette & lighting hierarchy:** Write `design/style.md` following Game Studio stylization guidelines with an unmistakably different color temperature, ground-to-signal contrast, and art medium.
3. **Re-architected HUD & modal language:** Redesign HUD placement, card styling, iconography, and title framing rather than mimicking the reference layout. Reserve **top-right capsule clearance** on portrait HUDs so later WeChat Mini Game porting never clips buttons behind the platform capsule.
4. **Playable Signature Twist (`≥ 1`):** Pair the preserved core loop with at least one genuine original mechanic (e.g., a kill-charged resonance pulse, environmental hazard combo, or dual-stance weapon shift) and freshly tuned progression numbers.
5. **Clean naming & asset manifest:** Invent original English and Chinese titles, cast, and ability names verified against protected franchises and reference titles. Document every planned asset in `design/assets.csv` with explicit `source` (`original-authored`, `original-procedural`, `original-generated-ai`, `cc0-public-domain`, `system-safe`, `open-source-licensed`) and `license`.

### Stage 3 — Detached Scratch Implementation (Zero Downgrade, Store-Ready Architecture)

Build the playable game from scratch inside a newly created workspace project (`openmotion_game_create`), matching the reference template's **dimensionality and polish**:

1. **No dimension or visual-craft downgrade (`No-Emoji-Slop` & Original Asset Pipeline):**
   - **2D action / survivor / puzzle / casual:** Author crisp, commercial-grade Canvas 2D visuals. **Never** use raw system emoji glyphs (`🍎🐑⭐`) as primary game sprites or tile faces (they break cross-OS consistency and look amateurish). Every icon/entity must combine a **distinct silhouette + distinct color coding** (multi-layer gradients, ink outlines, highlights, 3D tile bevels/cast shadows, unmistakable blocked-dimmed vs active-lit states).
   - **Original AI Art & Sprite Materialization (DEFAULT for character/action/survivor/strategy 2D remakes whenever image generation is authorized):** Pure procedural geometric Canvas shapes look visibly rough next to illustrated compiled templates. For character-driven 2D games, generate a cohesive studio-grade painted pack: a **3:4 commercial cover**, a **seamless top-down/side backdrop floor tile** (`512×512` WebP), and **isolated transparent sprites** for hero, 3–4 enemy archetypes, and Boss (via native `parameters.background: "transparent"`, `remove-background`, or flat `#00FF00` chroma-key extraction with green-spill suppression, verified on a contact sheet over the real floor). **Batching & chroma-key safeguards:** stagger image generation to `<= 2` concurrent requests to avoid transient `503` throttling, and keep lime-green pigments off `#00FF00` chroma-keyed sprite silhouettes (render emerald/green energy glows procedurally in Canvas instead). Layer painted sprites with Y-depth sorting, contact shadows, walk squash-and-stretch, directional flip, and cached exact-silhouette hit-flash. **Materialize all generated rasters as compact local WebP files under `assets/`** (never leave runtime `/motion-api/assets/...` URLs inside standalone commercial exports), keep total bundle comfortably ≤ 4 MB, and record each file in `provenance.json` as `original-generated-ai`. Reserve pure procedural multi-layered vector Canvas drawing for graphic-icon tile puzzles (e.g., ceramic mahjong tiles) or offline environments where no image model is available.
   - **Original Audio Pipeline:** Never reuse any source template audio. When live audio capabilities (`music`, `sound-effects`) are authorized, generate a short seamless looping BGM (`15–30s`, compressed `.mp3`/`.ogg` `<= 400 KB`) and 3–5 signature SFX, materialize them locally under `assets/audio/`, and register them in `provenance.json` as `original-generated-ai`. Always pair with zero-latency Web Audio synthesis for micro-UI/combo SFX (and full Web Audio look-ahead BGM fallback when live audio is unavailable or declined), with mute toggle and `visibilitychange` auto-pause. Keep generated video strictly outside the 4 MB game client (reserve video only for external store trailers).
   - **3D templates:** Author in Three.js using OpenGame's offline vendored `vendor/three.module.min.js` (declared `origin: "open-source-licensed"`, `license: "MIT"` in `provenance.json`) and 3D kits (`VisualKit.js`, `VfxKit.js`, `HumanoidRigController.js`) plus sculpted PBR geometry, freshly generated 3-view→3D (`3d-asset`), or verified CC0 `.glb` meshes. Never downgrade a 3D reference into flat 2D.
2. **Port-friendly, testable, & soft-copyright-friendly modular code:**
   - Separate pure gameplay simulation, stage generators & balance (`src/config.js`, `src/game.js`) cleanly from Canvas rendering (`src/renderer.js`), audio synthesis (`src/audio.js`), and DOM/input wiring (`src/main.js`). This keeps source code clean and human-readable for 60-page software-copyright extraction AND dramatically reduces rework when porting to DOM-free WeChat Mini Game (`wechat-minigame/game.js`).
   - Encode Stage 1's mathematical & state invariants directly in `window.__omGame.runSelfTests()` (e.g., level solvability/divisibility, occlusion/blocking accuracy, powerup/undo reversibility, win/lose reachability).
   - Zero compiled engine leftovers (`cocos-js/`, `assets/*/import`, `assets/*/native`, `application.js`, `src/settings.json`, `*.part0`, large minified non-vendor bundles > 60 KB, or third-party SDKs).
3. **Store-safe technical hygiene:**
   - Keep total publishable bundle **≤ 4 MB** (WeChat Mini Game main package ceiling; export covers/rasters as crisp WebP and keep procedural/compressed audio lean).
   - **Zero direct or indirect `eval()`, `(0, eval)()`, `new Function()`, or `document.write()`**.
   - **Zero dead/placeholder buttons:** Never leave fake store/leaderboard/share buttons or `敬请期待` / `coming soon` / `TODO` / `alert()` stubs that trigger store human-review rejections.
   - **Top-right capsule safe zone:** On portrait views, keep interactive HUD controls clear of the top-right `104×48` logical-px WeChat capsule area.
   - **Commercial-safe typography:** Default to OS system font stacks (`system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`). Only bundle custom font files if verified free-commercial open-source (e.g., SIL OFL 1.1 / Apache 2.0) with an included `LICENSE` file and `provenance.json` declaration.
   - **Zero unauthorized external links:** No third-party CDNs, external font stylesheets, ad networks, or tracking beacons.
   - **China Store Splash & Lifecycle Compliance (mandatory for WeChat / TapTap / Douyin targets):**
     - Render visible heading `健康游戏忠告` + exact 48-character notice (`抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。`) on the opening/title screen (both Web and WeChat Canvas).
     - Render a clickable **CADPA age-rating badge (`8+` / `12+` / `16+`)** on the opening screen that opens a modal displaying the official age-rating notice (`适龄提示说明`).
     - Localize primary UI, buttons, HUD, and settlement screens into **Simplified Chinese**; never use real currency symbols (`￥`/`¥`/`RMB`/`$`) or inducement-share / advertising-law superlative copy (`分享到群`, `提现`, `折版`, `最高级`).
     - In WeChat Mini Game ports (`wechat-minigame/game.js`), wire `wx.onHide` to auto-pause active gameplay and suspend audio, `wx.onShow` to resume audio, and `wx.onAudioInterruptionBegin` / `wx.onAudioInterruptionEnd` for incoming calls and voice messages. When drawing sprites loaded via `wx.createImage()`, check `(img.naturalWidth || img.width) > 0 && img.complete !== false` (real `WXImage` instances expose `.width`/`.height` without HTMLImageElement `.naturalWidth`/`.complete`).

### Stage 4 — Provenance Manifest & 8-Pillar Automated Compliance Self-Audit

Maintain `provenance.json` at project root covering **100% of publishable client files** (local dev helpers such as `serve.mjs` and non-publishable `design/` artifacts are automatically excluded). Required top-level schema:

```json
{
  "schemaVersion": 1,
  "project": { "id": "my-original-slug", "title": "Original Title", "titleZh": "原创中文名", "remakeMethod": "clean-room-original-remake" },
  "fonts": [{ "family": "system-ui, sans-serif", "type": "system-safe", "license": "OS-provided system font stack" }],
  "files": [
    { "path": "index.html", "category": "code", "origin": "original-authored", "license": "Proprietary-Creator-Original", "authorOrTool": "Clean-room scratch authorship", "sha256": "<64-hex>", "notes": "9:16 entry shell" }
  ]
}
```

Then run the 8-pillar self-audit CLI:

```bash
node scripts/audit-original-remake.mjs <project-dir> \
  [--source-dir <reference-template-dir> | --source-zip <reference-template-zip>] \
  [--china-store] \
  [--refresh-hashes] \
  --out-md <project-dir>/COMMERCIAL_AUDIT.md \
  --out-json <project-dir>/design/audit-report.json
```

(Pass `--china-store` when targeting WeChat Mini Game, TapTap China, or Douyin to enforce Pillar 9: on-screen `健康游戏忠告` + 48 characters, clickable CADPA age-rating badge/modal, Simplified Chinese UI, zero real-currency/inducement copy, and WeChat `onHide`/`onAudioInterruption` lifecycle checks. Pass `--refresh-hashes` after polish edits to safely update `sha256` digests on already-declared `provenance.json` entries without auto-approving undeclared files.)

Require exit code `0` (**8/8 PASS**, zero blocking findings and zero skipped checks before commercial handoff):
1. **Engine compile residue (`engine-compile-residue`):** Zero Cocos/Unity/Laya/Egret build artifacts, sharded `.part0` blobs, giant minified non-vendor bundles, or third-party SDK bundles.
2. **SHA-256 deduplication (`sha256-dedup`):** Zero byte-identical matches against `templates/games/` or the reference source.
3. **Fonts & external links (`fonts-and-externals`):** Zero unlicensed/sharded fonts and zero unauthorized external CDN/SDK URLs.
4. **Protected IP & source titles (`protected-ip-scan`):** Zero hits on high-risk commercial IPs or dynamic source template titles/IDs.
5. **Provenance coverage (`provenance-coverage`):** 100% publishable file coverage in `provenance.json` with valid clean origins, licenses, and matching SHA-256 digests.
6. **JS AST / Token structural similarity (`ast-code-similarity`):** Normalized Acorn token-shingle check (< 20% structural overlap, including reassembled `.part0/.part1` source bundles) catching copied-and-renamed template code.
7. **Perceptual image similarity (`image-perceptual-dedup`):** 64-bit dHash perceptual check via local `sharp` (Hamming distance > 6/64) catching resized, recompressed, or lightly recolored template sprites/covers (surfaces `SKIPPED` loudly if `sharp` is absent).
8. **Platform & store review readiness (`platform-review-readiness`):** Publishable size ≤ 4 MB, valid `index.html`, zero direct/indirect `eval`/`new Function`/`document.write`, zero `敬请期待`/`coming soon`/`TODO`/`alert()` UI stubs, and zero raw OS emoji sprite slop (`>= 4` distinct emoji glyphs in a JS source file).

Fix every blocking red item and re-run until `8/8 PASS` before moving to Stage 5.

### Stage 5 — Feel Parity Verification, Fresh-Eyes Visual Polish & Delivery

1. Run standard Game Studio verification (flow, quality gates, and visual review rubric):
   - Static & ESM import validation (`openmotion_game_validate`);
   - Headless browser playtest (`openmotion_game_playtest`) with `window.__omGame.runSelfTests()` covering every `INV-1..N` invariant, zero `console.error` / `pageerror` / HTTP 404, zero horizontal overflow at `390×844`, and zero interactive HUD overlap inside the top-right `104×48` capsule safe zone.
   - **Standalone CLI fallback (outside OpenMotion MCP):** Run a short temporary script under `design/` using the repo's installed `puppeteer-core` pointed at local Chrome/Chromium (`executablePath`), serving the project on an ephemeral loopback port and stopping the server cleanly afterward.
   - Verify every item in Stage 1's **Must-Preserve Feel & Interaction Parity Checklist (`FEEL-1..8`)** actually works in live gameplay.
2. **Mandatory Live Interaction & Fresh-Eyes Visual Polish Pass:** Exercise real player input flows (opening screen → active moves/matches/tools → key modal/climax/settlement) and inspect at least 4 captured gameplay screenshots. Verify zero clipped HUD pills, zero overlapping text, clear top-right capsule safe-zone margin (`104×48`), unmistakable visual hierarchy, and crisp custom iconography (no emoji slop). On dual-phase grid/strategy layouts, explicitly test expanded grids (`>= 4` rows) simultaneously with conditional Boss HP bars so bottom cells never clip off-viewport. Fix every visual or feel defect in one focused polish pass, then re-capture and re-run `audit-original-remake.mjs --refresh-hashes` until `8/8 PASS`.
3. Capture/verify a clean commercial cover, update localized metadata (`en` + `zh-CN`), and mark status ready.
4. **Optional Export-Only Build Hardening & Store Pre-Submission Kit:**
   - **Never obfuscate readable source files:** Keep the project's modular ES source cleanly formatted for maintenance, 8-pillar audit, and 60-page software-copyright (`软著`) extraction. Run the export-only packager to generate hardened release builds strictly under `publish/release-kit/` without mutating source:
     ```bash
     node scripts/export-remake-release.mjs <project-dir> \
       [--source-zip <reference-template.zip>]
     ```
     This automatically blocks export unless the compliance audit passes, bundles/minifies `web-release.zip` and TapTap single-root-folder `<slug>-taptap-h5.zip` (+ 512×512 opaque `taptap-icon-512.png` cropped to the hero zone without slicing top lettering) via `esbuild`, minifies and re-smoke-tests `wechat-release.zip` (when `wechat-minigame/game.js` exists), extracts CPCC 50-line/page first/last 30-page soft-copyright source + design manual draft (`soft-copyright/`), and emits ready-to-paste `store-submission/SUBMISSION_KIT.md`. Always smoke-test the exported `taptap-h5.zip` / `web-release` directly in a headless browser before store upload to confirm zero 404s or bundler regressions.
   - **Platform Hardening Guidance:**
     - *WeChat Mini Game:* Continue with Game Studio's WeChat Mini Game porting & DevTools upload workflow and prefer WeChat DevTools' official **Game Deep Protection (`游戏深度保护`)** plugin/CLI on `wechat-release/game.js` (sandbox-safe, zero `eval` crashes, official ownership watermark).
     - *Cross-platform H5 / TapTap:* Continue with Game Studio's TapTap H5 publishing flow using the `esbuild`-minified `<slug>-taptap-h5.zip` / `web-release.zip`. If third-party JS protection (`javascript-obfuscator`) is additionally requested, disable `selfDefending`, `debugProtection`, `deadCodeInjection`, and heavy `controlFlowFlattening` (`<= 0.15`), then re-verify the exported artifact in headless Chrome and against the 4 MB cap.
   - **Platform Sequencing & Account-Safety Red Lines (China Stores):**
     - Recommended indie launch order: **WeChat Mini Game ≈ TapTap H5 → Douyin Mini Game** (strictest enforcement).
     - For China store submissions: add the required 48-character 《健康游戏忠告》 and age-rating badge; for Douyin, obtain software copyright (`软著`) *before* review with **exact character-for-character game title match** (one copyright per live game); include zero external WeChat/QQ/QR/URL traffic diversion, zero fake rewarded-ad dialogs, zero self-clicked ad fraud, and zero repetitive low-effort batch reskins.
5. In the final handoff, summarize the original theme, preserved gameplay & Signature Twist, `COMMERCIAL_AUDIT.md` 8/8 pass summary, and restate clearly that the audit assists technical pre-checks and soft-copyright preparation without constituting legal counsel or compliance guarantees.
