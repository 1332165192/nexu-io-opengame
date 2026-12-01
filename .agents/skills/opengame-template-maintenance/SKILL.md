---
name: opengame-template-maintenance
description: Maintain official OpenGame lobby templates for product and content teams. Use for contributor submissions, catalog changes, testing a template, releasing to Prism dev or production, and withdrawing a listing.
---

# Maintain an official OpenGame template

Start with the requested player-visible change. Resolve the game name to its stable ID and establish the target environment from the request. Carry an existing authorization forward within its scope. A Git merge publishes public source changes. A Prism production release is a separate operation and requires authorization for that release.

## Choose where to make the change

- **Catalog only** (visibility, editorial order, CMS cover override). Open the current publication for the bound Prism resource `game-templates`, channel `default`. Edit the matching ID in the intended locales. For a cover, use the existing file library and a supported cover URL. Use the [cover skill](../opengame-template-cover/SKILL.md) when artwork needs creating or cropping.
- **Changes maintained in Git** (gameplay, assets, default cover, card copy and translations). Locate the game under `templates/games/<id>/`. Edit a source-backed game directly. For a card-only game, use the [hosted contribution workflow](../../../docs/repository-storage.md#contribute-a-hosted-game-without-prism-access) to open its pinned public R2 archive, play the change and save a reviewable delta. For a new game, match an existing source-backed template, keep its ID unique and run `npm run check` for card/index consistency and `node scripts/game-template-publication.ts --check-edits` for hosted edit pins. To exercise the full publication build without uploading, hydrate game LFS media as in the publisher workflow and run `node scripts/game-template-publication.ts --prepare-catalog <temporary-output.json>`. For a TOP earning badge, check the card's tags and verify both the badge and the filtered lobby.
- The dev importer syncs Git-provided names, summaries and controls, including translations supplied by Git. Fix durable copy changes at their source. It preserves CMS-only cards, editorial visibility and custom cover/preview overrides. Updating gameplay in a game with a standalone preview also requires checking that preview. New imported cards start hidden. Hiding a listing leaves existing personal copies intact.
- **Withdraw from all official catalogs.** For a permanent withdrawal covering the public checkout too, add the stable ID to `withdrawnGameTemplates` in `shared/game-contract.ts`. Carry the change through the R2 publication, dev import and authorized production publication. Verify absence in both catalogs. For a temporary Prism-only hide, change the target locales’ visibility in Prism.

## Preview a contribution on a colleague's computer

Use a separate checkout of the requested PR head on the colleague's machine. Identify the game ID, use the Node version from CI and install missing dependencies with `npm ci`. Start Studio from that checkout:

- For a game with a local `templates/games/<id>/index.html`, run `npm run dev`.
- For a hosted game, run `node scripts/game-template-edits.ts open <id> <fresh-directory>`, then set `OPENGAME_PRISM_TEMPLATE_DIR` to that directory's absolute path for `npm run dev`. This reconstructs the submitted files before the new bundle is published.

Open the local Studio URL printed at startup, find the game in Game Studio and click its play button. Verify one change from the PR and leave the preview running for the colleague. This playtest uses the public catalog or R2 base and requires no Prism account. A request for local preview ends here.

## Bring a contributor change to production

1. Validate the contribution in the local Studio. Find the card, start the game, perform an input and create a playable Remix for a change to a game package. For a hosted edit, reopen from a fresh directory and verify the submitted change. Route the reviewed change through a PR to main.
2. After merge, locate the successful [R2 publication](https://github.com/nexu-io/opengame/actions/workflows/publish-game-templates.yml) and its catalog artifact for the exact main commit. This makes the public build available. A failed or incomplete packaging run cannot supply the dev import.
3. Follow the [dev delivery procedure](../../../docs/repository-storage.md#deliver-a-github-template-change-to-prism-dev). Run the plan against live dev, compare IDs, changed fields and locales to the request, and explain unexpected changes before applying. Use the dedicated internal runner when configured or the documented authenticated internal CLI. Report a queued run as queued. Keep private logs and Prism credentials inside the corporate environment.
4. On a request to publish dev, use the reviewed commit and a new dev version. Read back the delivered publication. For a new listing, set its visibility in the intended locales on dev for acceptance. For a catalog-only change, start from current dev, edit only the relevant fields, save and publish the edited version directly in Prism.
5. Check the affected surfaces in a Studio that reads that Prism environment. For code changes, test the actual lobby preview and a new Remix against a specific visible change. For listing changes, verify search/visibility, artwork or the relevant filter in the affected languages. Default local Studio uses the public catalog. Return a dev preview or version link, what changed and what still needs product acceptance.
6. When production is requested for the tested change, use Prism's configured production submission and approval flow. Compare against current production to preserve concurrent edits. If the release content changes, deploy and verify that revision on dev before submitting. Check the resulting production publication and the affected live lobby interaction. Report the actual stage reached, version or publication link, and any pending approval.

## Recover a partial or incorrect release

Inspect the run, publication and private receipts before retrying an interrupted import. If dev changed in the meantime, generate a fresh plan. For a mistaken editorial change, restore the affected fields from the prior publication into the latest content. For broken gameplay, keep the change on dev or, if authorized, hide the affected live card while preparing the corrected package. Return one short update in the requester's language identifying the template, environment and verified result.
