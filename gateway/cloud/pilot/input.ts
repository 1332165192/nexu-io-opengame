/**
 * Builds the text of one Pilot turn input (OPEND-5966).
 *
 * The input is the user's message followed by the turn's attachment list, facts about the conversation's game
 * and, for a new Pilot session, the summary of the earlier conversation. Instructions written for the local Agent (hidden
 * instructions, the resource manifest, browser annotations) are not forwarded: they name local tools and
 * paths that do not exist in the Pilot sandbox.
 */
import type { PilotTurn } from './sessions.ts';
import type { GameCard } from '../../../shared/game-contract.ts';

/** Upper bound for the game context block, in UTF-8 bytes. */
export const PILOT_GAME_CONTEXT_MAX_BYTES = 2048;

const GAME_CONTEXT_TAG = 'openmotion-game-context';
const HISTORY_TAG = 'openmotion-compacted-history';

export type PilotGame = Pick<
  GameCard,
  'title' | 'description' | 'remixOf' | 'genre' | 'style' | 'setting' | 'orientation' | 'playableAd' | 'status' | 'updatedAt'
>;

/** Pilot rejects text that contains NUL characters. */
export function stripNul(text: string): string {
  return text.includes('\0') ? text.replaceAll('\0', '') : text;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/** Cuts `text` to at most `maxBytes` UTF-8 bytes without splitting a character. */
function clipBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (byteLength(text) <= maxBytes) return text;
  let out = '';
  let used = 0;
  for (const char of text) {
    const size = byteLength(char);
    if (used + size > maxBytes) break;
    out += char;
    used += size;
  }
  return out;
}

function wrap(tag: string, body: string): string {
  return `<${tag}>\n${body}\n</${tag}>`;
}

/** Game facts the Agent needs to continue work on the game, within PILOT_GAME_CONTEXT_MAX_BYTES. */
export function formatGameContext(game: PilotGame): string {
  const facts: Record<string, unknown> = {
    title: game.title,
    description: '',
    ...(game.remixOf ? { remixOf: game.remixOf } : {}),
    genre: game.genre,
    style: game.style,
    setting: game.setting,
    ...(game.orientation ? { orientation: game.orientation } : {}),
    ...(game.playableAd ? { playableAd: true } : {}),
    status: game.status,
    updatedAt: game.updatedAt,
  };
  const render = () => wrap(GAME_CONTEXT_TAG, JSON.stringify(stripJsonNul(facts), null, 2));
  const room = PILOT_GAME_CONTEXT_MAX_BYTES - byteLength(render());
  // JSON escaping can only grow the description, so shrink until the whole block fits.
  let description = clipBytes(stripNul(game.description ?? ''), room);
  facts.description = description;
  while (description && byteLength(render()) > PILOT_GAME_CONTEXT_MAX_BYTES) {
    description = clipBytes(description, byteLength(description) - 64);
    facts.description = description;
  }
  if (!description) delete facts.description;
  return render();
}

function stripJsonNul(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, typeof item === 'string' ? stripNul(item) : item]),
  );
}

/** A publish turn operates on the selected artifact without delivering a new game revision. */
export function taptapTurnAttachment(turn: PilotTurn, gameId?: string) {
  if (!gameId) return undefined;
  return turn.chat.messages.find(item => item.id === turn.turnUserMessageId)?.attachments?.find(item =>
    item.kind === 'game-project' && item.id === gameId && item.publishTarget === 'taptap');
}

export type PilotInputParts = {
  /** The user's message exactly as sent. */
  text: string;
  /** The turn's attachment list (OPEND-6095); omitted when the turn has none. */
  attachments?: string;
  /** Server-generated instructions for this publish turn. */
  publishInstructions?: string;
  /** The conversation's game; omitted when the conversation has none. */
  game?: PilotGame | null;
  /** Summary of the earlier conversation; only for a new Pilot session. */
  summary?: string;
};

/** The text sent as one Pilot input. */
export function buildPilotInput({ text, attachments, game, publishInstructions, summary }: PilotInputParts): string {
  const blocks = [stripNul(text)];
  if (attachments) blocks.push(stripNul(attachments));
  if (game) blocks.push(formatGameContext(game));
  if (publishInstructions) blocks.push(stripNul(publishInstructions));
  const history = stripNul(summary ?? '').trim();
  if (history) {
    blocks.push(wrap(HISTORY_TAG, `Earlier messages in this conversation were compacted into this summary:\n${history}`));
  }
  return blocks.join('\n\n');
}
