---
name: opendesign
description: >-
  Unified OpenDesign platform entry routing creative requests across playable browser games (opendesign-game),
  HTML interactive prototypes, slide decks, documents and WebGL (opendesign-design), editable motion videos and
  templates (opendesign-motion), and standalone multimodal capabilities or asset generation (opendesign-media)
  through the 15-tool opendesign_* MCP kernel. Pure general coding, Q&A, or repository development does not
  trigger OpenDesign production workflows.
---

# OpenDesign

Unified multi-studio platform for playable browser games, HTML design deliverables, editable motion videos, and multimodal media capabilities through one 15-tool `opendesign_*` MCP kernel.

## Connect once and check scope

1. **Non-production guard**: Pure general programming questions, explanations, or repository code edits do not trigger OpenDesign creative tools. Answer directly without calling `opendesign_*`.
2. **Verify connection when producing**: Discover the connected `opendesign_*` MCP tools first (`opendesign_discover(target="workspace")` or `opendesign_project_read(action="list")`). Reuse an existing connection and existing projects; never reinstall a working runtime.
3. **Never hard-delete**: Project mutations are non-destructive (`action="archive"` is reversible trash).

## Route once to the matching L1 specialist

Select the matching specialist Skill (or read its `opendesign://workflow/<domain>/start` resource via `resources/read`, or `opendesign_catalog(kind="workflows", action="get", id="<domain>/start")` when the host lacks `resources/read`) and continue directly in that domain without re-routing:

| User intent | Specialist Skill | MCP workflow resource |
| --- | --- | --- |
| Build, remix, iterate, validate, playtest, or publish playable 2D/3D/9:16 browser games, or source/preview game sprites & 3D models | `opendesign-game` | `opendesign://workflow/game/start` |
| Create, edit, annotate, version-restore, or export interactive HTML prototypes, 16:9 slide decks, documents, website clones, live dashboards, or WebGL2 scenes | `opendesign-design` | `opendesign://workflow/design/start` |
| Plan, create, locally edit, template-adapt, recreate, preview, lint, or export editable Hyperframes motion videos and templates | `opendesign-motion` | `opendesign://workflow/motion/start` |
| Discover or run atomic multimodal capabilities (`remove-background`, `relight`, `speech`, `music`, `sound-effects`, `3d-asset`, `asr-transcribe`) or standalone image/video/audio generation and billing quotes | `opendesign-media` | `opendesign://workflow/media/start` |

## Cross-studio sessions

Users may work across multiple studios in one conversation (for example, building a Design Studio prototype first and then creating a companion Game Studio mini-game or Motion promo). Keep each project's `studio` and `projectId` separate, load only the newly needed L1 specialist when switching studios, and preserve earlier deliverables untouched unless asked to revise them.
