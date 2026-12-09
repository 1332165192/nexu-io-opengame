/**
 * Builds the text of one Pilot turn input (OPEND-5966).
 *
 * The input is the user's message followed by the turn's attachment list, the turn context block naming the
 * conversation's projects (OPEND-6489) and, for a new Pilot session, the summary of the earlier conversation. Instructions written for the local Agent (hidden
 * instructions, the resource manifest, browser annotations) are not forwarded: they name local tools and
 * paths that do not exist in the Pilot sandbox.
 */
import type { PilotSessionGame, PilotTurn } from './sessions.ts';
import { CloudTurnError } from './models.ts';
import { gamePublishPath, taptapPublishInstructions } from '../../../shared/taptap-publish.ts';
import { isHostedPackageTarget, type HostedPackageTarget, type SuperAgentResourceAttachment } from '../../../shared/super-agent.ts';
import { type SuperAgentChat } from '../../../shared/super-agent.ts';
import type { GameCard } from '../../../shared/game-contract.ts';
import { projectMountPath, type EntryMode } from '../../../shared/agent-projects.ts';
import { renderTurnContext, TURN_CONTEXT_MAX_REFERENCES, type TurnContextProject } from '../../../shared/agent-turn-context.ts';
import type { ChatProjectRecord } from '../../../src/contracts/agent-chat-projects.ts';

const HISTORY_TAG = 'openmotion-compacted-history';

export type PilotGame = Pick<
  GameCard,
  'title' | 'description' | 'controls' | 'remixOf' | 'genre' | 'style' | 'setting' | 'orientation' | 'playableAd' | 'status' | 'updatedAt'
>;

/** Pilot rejects text that contains NUL characters. */
export function stripNul(text: string): string {
  return text.includes('\0') ? text.replaceAll('\0', '') : text;
}

function wrap(tag: string, body: string): string {
  return `<${tag}>\n${body}\n</${tag}>`;
}

/** How the user started the conversation: the studio of its project, else the mode it was created in. */
export function conversationEntryMode(chat: Pick<SuperAgentChat, 'projectKind' | 'intent'>): EntryMode {
  const kind = chat.projectKind;
  if (kind === 'game' || kind === 'motion' || kind === 'design') return kind;
  return chat.intent === 'game' ? 'game' : chat.intent === 'video' ? 'motion' : chat.intent === 'design' ? 'design' : 'super-agent';
}

/** The composer options the user sent with this turn's message (genre, style, layout and the like). */
export function turnOptions(turn: PilotTurn): string[] {
  const message = turn.chat.messages.find(item => item.role === 'user' && item.id === turn.turnUserMessageId);
  return (message?.contextTags ?? []).filter(tag => tag.kind === 'param').map(tag => tag.label);
}

/** One conversation project as the turn context lists it; `game` is its card, when it could be read. */
export type PilotContextProject = { record: ChatProjectRecord; game?: PilotGame };

function contextProject({ record, game }: PilotContextProject): TurnContextProject {
  return {
    studio: record.studio,
    category: record.studio === 'design' ? 'prototype' : record.studio,
    id: record.projectId,
    title: game?.title || record.projectId,
    ...(record.shelfProjectId
      ? { mount: { path: projectMountPath(record.projectId, record.access), writable: record.access === 'rw', ...(record.access === 'ro' ? { ownership: 'owned' as const } : {}) } }
      : {}),
    ...(game?.status ? { status: game.status } : {}),
    ...(game?.controls ? { controls: game.controls } : {}),
    ...(game?.description ? { description: game.description } : {}),
  };
}

/**
 * The `<opendesign_turn_context>` block of one turn: the active project, then the other projects of the
 * conversation, which the block lists by ID.
 */
export function formatTurnContext(
  entryMode: EntryMode,
  active: PilotContextProject | undefined,
  others: readonly PilotContextProject[],
  options: readonly string[] = [],
): string {
  return renderTurnContext({
    entryMode,
    ...(options.length ? { options } : {}),
    ...(active ? { active: contextProject(active) } : {}),
    references: others.slice(0, TURN_CONTEXT_MAX_REFERENCES).map(contextProject),
  });
}

/** Read the selection from this user message only. A publish turn has one selected game. */
export function publishTurnAttachment(turn: PilotTurn) {
  const attachments = turn.chat.messages.find(item => item.role === 'user' && item.id === turn.turnUserMessageId)?.attachments;
  const selections = attachments?.filter(item => item.publishTarget !== undefined);
  if (!selections?.length) return undefined;
  if (selections.length !== 1 || selections[0].kind !== 'game-project') throw invalidPublishSelection();
  return selections[0];
}

function invalidPublishSelection() {
  return new CloudTurnError(409, 'publish_selection_mismatch', 'Reopen Publish on the selected game and try again.');
}

const channelGuides: Record<HostedPackageTarget, { file: string; guidance: string }> = {
  crazygames: {
    file: 'crazygames-publish.md',
    guidance: 'Start new games with ad-free Basic Launch. Studio builds the ZIP. The user tests it in CrazyGames QA Tool, unzips it and uploads the folder with index.html at the root in the Developer Portal, then submits for review.',
  },
  xiaohongshu: {
    file: 'xiaohongshu-minitool-publish.md',
    guidance: 'Check offline local assets, Chrome 61 / ES2017 code, externalized scripts, allowed file types and the 8 MB ZIP limit. Studio builds the ES2017 package. The user uploads it to Builder Hub, tests on a device and submits for review.',
  },
  openpaas: {
    file: 'openpaas-runtime3-port.md',
    guidance: 'Keep the Runtime 3 CommonJS port under openpaas-minigame/. Load ./openpaas-ads-bridge.js first in main.js. Run mock-sud-test.js before recording a successful port-report.json. Studio supplies the generated bridge and ad configuration. The user configures ad units in Studio, signs the package in PinK, uploads it in the OpenPaaS console, tests via HelloPinK and submits for review.',
  },
  playgama: {
    file: 'playgama-publish.md',
    guidance: 'Check root index.html, relative ASCII asset paths and semantic ad placements. Studio injects Playgama Bridge SDK v2 and playgama-bridge-config.json. The user uploads the ZIP, verifies ads and pause/mute behavior in Playgama QA Tool and submits in the developer console.',
  },
};

const packageChecks = ['Entry', 'Zip entry layout', 'Package size', 'File count', 'File names', 'Pure-ASCII filenames',
  'Relative paths', 'Local files', 'External resources', 'Dynamic code', 'ES modules', 'ES2017', 'Inline event handlers',
  'Inline scripts', 'Cold start size', 'Text budget', 'Uncompressed size', 'Unsupported files', 'Playgama Bridge SDK',
  'Runtime 3 entry', 'OpenPaaS Ads bridge', 'CrazyGames SDK v3'];

/** Build instructions from the hosted channel contract and verified mount. Browser-authored prompts never enter it. */
export async function pilotPublishInstructions(
  selection: SuperAgentResourceAttachment | undefined, game: PilotSessionGame | undefined,
  origin: string | undefined, orientation: PilotGame['orientation'], readRevision?: (projectId: string) => Promise<string | undefined>,
) {
  if (!selection) return undefined;
  const { id, publishTarget: target, publishAction: action, versionId: revision } = selection;
  if (game?.gameId !== id || (revision !== undefined &&
    (typeof revision !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(revision)))) throw invalidPublishSelection();
  if (target === 'taptap' && action === undefined && origin) return taptapPublishInstructions(id, origin, revision, orientation);
  if (!game.shelfProjectId || !isHostedPackageTarget(target) || !(action === 'fix' || (target === 'crazygames' && (action === 'guide' || action === 'sdk')))) {
    throw invalidPublishSelection();
  }
  if (revision && action !== 'guide' && await readRevision?.(game.shelfProjectId).catch(() => undefined) !== revision) {
    throw new CloudTurnError(409, 'publish_revision_changed', 'The selected revision is no longer current or could not be verified. Open the current game revision before requesting edits.');
  }
  const guide = channelGuides[target];
  const reported = selection.publishChecks;
  const checks = Array.isArray(reported) ? packageChecks.filter(label => reported.includes(label)) : [];
  return [
    `Use the openmotion-game Skill reference references/${guide.file} for the selected game ${id}${revision ? ` at revision ${revision}` : ''}.`,
    ...(origin ? [`Selected preview: ${origin}${gamePublishPath(id, 'play/', revision)}. Inspect this revision for the handoff.`] : []),
    action === 'guide' ? 'Explain the manual submission steps for this selected build. Keep the game files as they are.'
      : action === 'sdk' ? 'The user requested CrazyGames SDK v3 integration. Confirm Basic Launch has passed before enabling live ads. For Full Launch wire SDK.init(), loading and gameplay events, platform mute and ad callbacks with a graceful fallback.'
      : 'Inspect the mounted source and fix reproducible package blockers while preserving gameplay and original assets.',
    ...(action === 'fix' && checks.length ? [`Studio flagged these checks: ${checks.join(', ')}. Verify them against the game files.`] : []),
    guide.guidance,
    ...(action !== 'guide' ? ['Edit only the selected game in its mounted directory. Verify the edits with the available game validation and playtest tools. Studio packages the resulting revision.'] : []),
    'Use the mounted Skill and the tools listed for this turn. If a package or platform check is unavailable, name it and give the user the corresponding Studio download and manual console step. Leave account access, external uploads and submission to the user.',
  ].join('\n');
}

export type PilotInputParts = {
  /** The user's message exactly as sent. */
  text: string;
  /** The turn's attachment list (OPEND-6095); omitted when the turn has none. */
  attachments?: string;
  /** Server-generated instructions for this publish turn. */
  publishInstructions?: string;
  /** The turn's `<opendesign_turn_context>` block. */
  turnContext?: string;
  /** Summary of the earlier conversation; only for a new Pilot session. */
  summary?: string;
};

/** The text sent as one Pilot input. */
export function buildPilotInput({ text, attachments, turnContext, publishInstructions, summary }: PilotInputParts): string {
  const blocks = [stripNul(text)];
  if (attachments) blocks.push(stripNul(attachments));
  if (turnContext) blocks.push(stripNul(turnContext));
  if (publishInstructions) blocks.push(stripNul(publishInstructions));
  const history = stripNul(summary ?? '').trim();
  if (history) {
    blocks.push(wrap(HISTORY_TAG, `Earlier messages in this conversation were compacted into this summary:\n${history}`));
  }
  return blocks.join('\n\n');
}
