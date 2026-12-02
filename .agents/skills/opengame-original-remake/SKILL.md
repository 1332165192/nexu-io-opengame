---
name: opengame-original-remake
description: >-
  Execute a Clean-Room Original Remake of a game template or genre reference into a detached, scratch-authored, high-craft, store-ready HTML5/WeChat mini-game with full asset provenance and an 8-pillar automated compliance self-audit (including AST code similarity, perceptual image dHash, and WeChat 4MB/anti-stub checks). Trigger when the user wants to commercialize or refresh a built-in template for WeChat/Douyin/TapTap release or software copyright filing, preserve core gameplay quality while removing third-party template/engine residue, or rebuild an original game from abstract gameplay rules. Do NOT trigger for casual personal template tweaks, non-commercial Fast Path remixes, cover-only updates, or legal advice requests.
---

# OpenGame Clean-Room Original Remake (`opengame-original-remake`)

Rebuild a reference template's core gameplay into a **high-craft, 100% original, store-review-ready game project** backed by `provenance.json` and an 8-pillar `COMMERCIAL_AUDIT.md` pre-release self-check report — preserving the original's fun, controls, and polish while maximizing platform review readiness.

## 1. Trigger Boundaries & Positioning Guardrails

### When to Trigger (Audit-First Triage)
- **Built-in template remix with explicit commercial intent:** The user wants to **commercialize**, **refresh/de-template (`一键翻新/原创重制`)**, or **submit to stores** (WeChat Mini Game, Douyin, TapTap) starting from a compiled third-party template (`cocos-js/`, `src/settings.json`, sharded `.ttf.part*` fonts, bundled SDKs).
- **Publish-time triage on an existing workspace game:** Run the `< 1s` `scripts/audit-original-remake.mjs --china-store` check first:
  - **Green (clean original, 9/9 PASS):** Skip full remake; proceed straight to platform export/publish.
  - **Yellow (clean code/art, missing only store UI/hygiene such as `健康游戏忠告`, CADPA badge, or size trim):** Patch surgically in place without replacing gameplay or user art.
  - **Red (compiled template residue or high AST/dHash overlap):** Warn clearly, never silently overwrite, and after explicit opt-in detach into a new project while preserving the creator's custom tweaks and original uploaded art.
- **Read-only risk Q&A:** Answer honestly (optionally running read-only audit) without creating or editing game files, then offer Clean-Room Original Remake as an explicit opt-in.

### When NOT to Trigger
- **Casual non-commercial template remix:** Keep first-time remix fast on the standard `openmotion-game` Fast Path; do not force a multi-minute remake on casual tweaks.
- **Already-clean scratch games:** Do not rewrite clean scratch games when the user merely asks to export or publish to WeChat/TapTap.
- **Cover-only updates:** Use `opengame-template-cover`.
- **Legal warranty requests:** Never promise legal immunity, copyright clearance, or guaranteed store approval. Always state plainly that OpenGame provides technical clean-room reconstruction and pre-submission self-audit tools — not legal counsel. Also keep platform boundaries explicit: universal clean-room + TapTap H5 packaging is covered; WeChat still requires DevTools real-device testing & submission; Douyin `tt.*` runtime and mandatory sidebar revisit (`tt.navigateToScene`) require a dedicated Douyin adapter.
- **Forbidden terminology:** Never call or market this capability as "copyright laundering", "anti-plagiarism", or `洗版权 / 防查重`.

## 2. Five-Stage Clean-Room Procedure (Quality × Review Pass Rate)

Follow the complete specification at `skills/openmotion-game/references/game-original-remake.md` (MCP resource `openmotion://workflow/game/remake`):

1. **Stage 1 — Black-Box Spec Extraction (`design/gameplay-spec.md`, NEVER stop here):** Extract strictly theme-agnostic rules, traceable `INV-1..N` math/solvability invariants, and a mandatory **5–8 item `FEEL-1..8` Must-Preserve Feel & Interaction Parity Checklist** (zero source code, identifiers, filenames, CSS, pixel coords, or reference theme/IP terms; tag store-unsafe template stubs as `[Store-Safe Abstraction]`). Never stop the run after Stage 1 or after creating an empty draft — complete all 5 stages end-to-end and deliver the playable, `ready` detached game before replying.
2. **Stage 2 — Four-Axis Anti-Reskin Blueprint (`design/remake-plan.md`, `design/style.md`, `design/assets.csv`):** Lock divergence across all 4 human-review axes: (1) cross-theme world & silhouettes, (2) distinct color/lighting style, (3) redesigned HUD/modals with top-right capsule clearance (`104×48`), and (4) ≥ 1 real playable Signature Twist.
3. **Stage 3 — Detached Scratch Build (No Quality Downgrade, Full Code + Painted Art + Audio Rebuild):** In a clean context with zero access to source template files, build cleanly separated ESM modules (`src/config.js`, `src/game.js`, `src/renderer.js`, `src/audio.js`, `src/main.js`) matching the source's dimension. For character/action/survivor 2D games whenever image generation is available, default to a cohesive **painted raster pack** (3:4 cover + seamless floor tile + transparent WebP hero/enemy/boss sprites with contact-sheet QA, Y-sorting, walk squash-and-stretch, and silhouette hit-flash) rather than rough geometric shapes; use bespoke layered Canvas 2D vector art only for graphic-icon puzzles or offline fallback (never bare OS emojis). When live audio capabilities are authorized, also materialize short looping BGM/SFX (`music` / `sound-effects`) as compact local MP3/OGG under `assets/audio/` (never runtime `/motion-api/assets/...` URLs, and never video inside the 4 MB client), falling back cleanly to Web Audio synthesis. Encode all `INV-1..N` invariants into `window.__omGame.runSelfTests()`. Keep bundle ≤ 4 MB, zero direct/indirect `eval`/`new Function`, zero giant minified non-vendor bundles, zero dead buttons/`敬请期待`/`alert()`, OS system-safe fonts (or verified OFL fonts with bundled license), and zero external CDNs.
4. **Stage 4 — Provenance & 8-Pillar Automated Audit:** Populate 100% publishable client file coverage (`schemaVersion: 1`, `project`, `fonts`, `files` — dev servers like `serve.mjs` are automatically excluded) in `provenance.json` and run:
   ```bash
   node scripts/audit-original-remake.mjs <project-dir> \
     --source-zip <reference-template.zip> \
     --refresh-hashes \
     --out-md <project-dir>/COMMERCIAL_AUDIT.md \
     --out-json <project-dir>/design/audit-report.json
   ```
   Require **8/8 PASS** with zero skipped checks (engine/minified-bundle residue, SHA-256 dedup, fonts/externals, protected IP, 100% provenance, **JS AST structural similarity**, **image perceptual dHash**, and **4 MB / no-eval / no-dead-UI / no-emoji-slop store readiness**).
5. **Stage 5 — Feel Parity, Live Playtest, Visual Polish & Export-Only Release Kit:** Verify zero console/page/404 errors, zero mobile overflow (`390×844`), zero top-right `104×48` capsule HUD collisions, and all `INV-*` self-tests passing (using `openmotion_game_playtest` or standalone `puppeteer-core` + local Chrome fallback); exercise live actions/tools/win-lose transitions, sign off `FEEL-1..8`, inspect ≥ 4 real gameplay screenshots, run one focused polish pass if any visual defect appears, and re-verify `8/8 PASS` with `--refresh-hashes`. Keep source readable for soft-copyright (`软著`), and run `node scripts/export-remake-release.mjs <project-dir>` to emit hardened `esbuild` release zips (`web-release.zip`, `wechat-release.zip`), CPCC 60-page soft-copyright source, and `SUBMISSION_KIT.md` (prefer WeChat official `游戏深度保护` before uploading to WeChat, and follow China store account-safety red lines: WeChat/TapTap first; Douyin requires exact-title soft-copyright, zero external traffic diversion, zero fake ad stubs).

## 3. Deliverable Checklist

- [ ] `design/gameplay-spec.md` (abstract rules + Must-Preserve Feel Parity Checklist)
- [ ] `design/remake-plan.md` (4-axis divergence + Signature Twist), `design/style.md`, `design/assets.csv`
- [ ] Clean decoupled modular scratch codebase (≤ 4 MB, zero `eval`, zero dead buttons, top-right safe-zone aware)
- [ ] `provenance.json` with **100%** publishable file coverage and verified SHA-256 digests
- [ ] `COMMERCIAL_AUDIT.md` showing **8/8 PASS** with explicit non-legal-guarantee disclaimer
- [ ] Verified headless playtest with zero runtime errors and visually inspected 4+ gameplay screenshots
