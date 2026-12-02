/**
 * Runs one conversation turn on Pilot, the cloud Agent service (OPEND-5966, OPEND-6092).
 *
 * Steps: (1) get the Pilot session and the conversation's game, (2) build the input, (3) record the send
 * ID in the conversation, then send, (4) read the turn's events, (5) decide when the turn is complete.
 * Step 1 is session management (`sessions.ts`). Steps 4 and 5 run together: the session's event stream is
 * shown in the conversation while Pilot's input state decides completion. A completed turn has shown every
 * event up to the input's final cursor; what the stream missed is read from the session history.
 *
 * The send ID is `og-turn:<chat ID>:<turn request ID>`. Pilot deduplicates inputs by this ID within a
 * session, so resending the same input after an uncertain result never runs it twice. The ID is written
 * to `chat.remote.activeInput` before sending so a restart can find the input (OPEND-5973) and Stop can
 * cancel it (OPEND-5972). It is cleared only once Pilot's answer is known.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { InputStatus, PilotClient } from '@powerformer-internal/pilot-sdk';
import type { SuperAgentPilotInput } from '../../../shared/super-agent.ts';
import { createPilotEventTranslator, type PilotEventSink } from './events.ts';
import { buildPilotInput, stripNul, type PilotGame } from './input.ts';
import type { PilotSession, PilotSessionGame, PilotSessions, PilotTurn } from './sessions.ts';

export type { PilotSession, PilotSessions, PilotTurn };

/** A send step that takes longer than this is treated as having an uncertain result. */
export const PILOT_SEND_DEADLINE_MS = 45_000;

/** After the input completes, how long the event stream gets to deliver the rest before history fills it in. */
export const PILOT_STREAM_SETTLE_MS = 5_000;

/** Page size and page limit when reading a session's history. */
const HISTORY_PAGE = 200;
const HISTORY_PAGES = 50;

export type PilotInputState = InputStatus;

/** The Pilot SDK client calls this module uses. */
export type PilotInputClient = Pick<PilotClient, 'sendInput' | 'getInput' | 'waitForInput' | 'events' | 'readHistory'>;

export type PilotTurnDeps = {
  sessions: PilotSessions;
  /** Reads the game's metadata; throws when the game does not exist. */
  readGame(gameId: string): Promise<PilotGame>;
  /** Writes the conversation record to disk and resolves once it is durable. */
  persist(): Promise<unknown>;
  /** Aborted when the user stops the turn or the conversation closes. */
  signal: AbortSignal;
  /** Receives the turn's progress as conversation run events; without it progress is not shown. */
  onEvent?: PilotEventSink;
  sendDeadlineMs?: number;
  streamSettleMs?: number;
  log?: (message: string, detail?: Record<string, unknown>) => void;
};

export type PilotTurnInput = { requestId: string; text: string };

export type PilotTurnOutcome =
  /** The turn completed; `game` is the game the turn worked on, for the delivery check. */
  | { state: 'idle'; game?: PilotSessionGame }
  | { state: 'failed'; error: string }
  /** The turn was stopped by its owner; the caller has already ended it. */
  | { state: 'stopped' };

export const PILOT_MESSAGES = {
  previousTurnRunning: 'The previous message is still running on the cloud Agent. Try again in a moment.',
  sendUncertain: 'Could not reach the cloud Agent. Try again.',
  sessionLost: 'The cloud Agent session could not be restored. Try again.',
  gameNotFound: "Could not find this conversation's game.",
  emptyMessage: 'A non-empty message is required.',
  inputTooLarge: 'This message is too long for the cloud Agent. Shorten it and try again.',
  rejected: 'The cloud Agent could not accept this message. Try again.',
  turnFailed: 'The cloud Agent could not finish this message.',
  turnCancelled: 'The cloud Agent stopped this message.',
  notConfigured: 'The cloud Agent is not configured.',
  unavailable: 'The cloud Agent is unavailable. Try again later.',
  modelUnavailable: 'The selected cloud model is unavailable. Choose another model.',
} as const;

/** The Pilot input request ID of a turn. */
export function pilotInputRequestId(chatId: string, turnRequestId: string): string {
  return `og-turn:${chatId}:${turnRequestId}`;
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Pilot may have recorded the input: the request reached it but no answer came back. */
function isUncertain(error: unknown): boolean {
  return errorCode(error) === 'result_uncertain' || (error as { uncertain?: unknown } | null)?.uncertain === true;
}

function sessionErrorMessage(error: unknown): string {
  switch (errorCode(error)) {
    case 'game_not_found': return PILOT_MESSAGES.gameNotFound;
    case 'model_unavailable': return PILOT_MESSAGES.modelUnavailable;
    case 'pilot_unavailable': return PILOT_MESSAGES.unavailable;
    case 'not_configured': return PILOT_MESSAGES.notConfigured;
    default: return error instanceof Error && error.message ? error.message : PILOT_MESSAGES.unavailable;
  }
}

function rejectionMessage(error: unknown): string {
  switch (errorCode(error)) {
    case 'input_too_large':
    case 'body_too_large':
      return PILOT_MESSAGES.inputTooLarge;
    case 'unavailable':
    case 'stream_limit':
    case 'rate_limited':
      return PILOT_MESSAGES.unavailable;
    default:
      return PILOT_MESSAGES.rejected;
  }
}

class TurnStopped extends Error {}

type SendResult =
  | { kind: 'accepted' }
  | { kind: 'session-missing' }
  /** Pilot may hold the input; keep the send record. */
  | { kind: 'uncertain' }
  /** Pilot did not take the input; the send record can go. */
  | { kind: 'rejected'; error: unknown }
  /** Pilot already holds a different input with this ID; keep the send record. */
  | { kind: 'conflict'; error: unknown };

type FinalInput = Awaited<ReturnType<PilotInputClient['waitForInput']>>;

/**
 * Where this turn's events start: nowhere for a new session, after the recorded cursor for a session that has
 * one, and after the last settled event for an older session that never recorded one. `undefined` means the
 * start could not be found, so the turn is followed without showing progress rather than replaying old events.
 */
async function startCursor(
  client: PilotInputClient,
  session: PilotSession,
  recorded: { sessionId: string; value: string } | undefined,
  signal: AbortSignal,
): Promise<string | null | undefined> {
  if (session.fresh) return null;
  if (recorded?.sessionId === session.sessionId) return recorded.value;
  try {
    let after: string | null = null;
    let last: string | null = null;
    for (let page = 0; page < HISTORY_PAGES; page += 1) {
      const result = await client.readHistory(session.sessionId, { after, limit: HISTORY_PAGE, signal });
      if (result.items.length) last = result.items[result.items.length - 1].cursor;
      if (!result.next) return last;
      after = result.next;
    }
  } catch {
    // Progress is optional; completion does not depend on it.
  }
  return undefined;
}

/**
 * Waits for the input's final state while showing the session's events. Returns the final state and the
 * cursor of the last event shown.
 */
export async function followPilotTurn(input: {
  client: PilotInputClient;
  sessionId: string;
  requestId: string;
  after: string | null | undefined;
  onEvent?: PilotEventSink;
  /** Called after the sink has applied a whole settled event, including events read from history. */
  onSettled?: (cursor: string) => void;
  signal: AbortSignal;
  settleMs: number;
  log: (message: string, detail?: Record<string, unknown>) => void;
}): Promise<{ final: FinalInput; cursor: string | null }> {
  const { client, sessionId, requestId, signal } = input;
  const translator = input.onEvent && input.after !== undefined
    ? createPilotEventTranslator(input.onEvent, requestId)
    : null;
  let cursor = input.after ?? null;
  let target: string | null = null;
  const stop = new AbortController();
  const streamSignal = AbortSignal.any([signal, stop.signal]);
  const advance = (value: string) => {
    cursor = value;
    input.onSettled?.(value);
  };

  const consume = translator ? (async () => {
    try {
      for await (const update of client.events(sessionId, { after: cursor, signal: streamSignal })) {
        if (streamSignal.aborted) break;
        await translator.apply(update);
        if (update.kind === 'settled') {
          advance(update.event.cursor);
          if (target !== null && cursor === target) break;
        }
      }
    } catch (error) {
      if (!streamSignal.aborted) input.log('Pilot event stream ended early', { sessionId, error: (error as Error)?.message });
    }
  })() : Promise.resolve();

  let final: FinalInput;
  try {
    final = await client.waitForInput(sessionId, requestId, signal);
  } catch (error) {
    stop.abort();
    await consume;
    throw error;
  }

  if (translator && final.state === 'completed') {
    target = final.finalCursor;
    if (cursor !== target) await Promise.race([consume, delay(input.settleMs, undefined, { signal: streamSignal }).catch(() => {})]);
  }
  stop.abort();
  await consume;

  // The stream may have stopped before the final event; read the rest from the session history.
  if (translator && final.state === 'completed' && cursor !== final.finalCursor && !signal.aborted) {
    try {
      let after = cursor;
      for (let page = 0; page < HISTORY_PAGES && cursor !== final.finalCursor; page += 1) {
        const result = await client.readHistory(sessionId, { after, limit: HISTORY_PAGE, signal });
        for (const event of result.items) {
          signal.throwIfAborted();
          await translator.apply({ kind: 'settled', event });
          advance(event.cursor);
          if (cursor === final.finalCursor) break;
        }
        if (!result.next) break;
        after = result.next;
      }
    } catch (error) {
      if (!signal.aborted) input.log('Could not read the rest of the Pilot turn', { sessionId, error: (error as Error)?.message });
    }
  }
  return { final, cursor };
}

export async function runPilotTurn(
  turn: PilotTurn,
  input: PilotTurnInput,
  deps: PilotTurnDeps,
): Promise<PilotTurnOutcome> {
  const { chat } = turn;
  const { signal, sessions } = deps;
  const deadlineMs = deps.sendDeadlineMs ?? PILOT_SEND_DEADLINE_MS;
  const log = deps.log ?? (() => {});
  const requestId = pilotInputRequestId(chat.id, input.requestId);

  const checkStopped = () => {
    if (signal.aborted) throw new TurnStopped();
  };

  /** One send attempt; a deadline overrun counts as an uncertain result. */
  const attempt = async (
    command: ReturnType<PilotInputClient['sendInput']>,
  ): Promise<SendResult> => {
    checkStopped();
    const deadline = AbortSignal.timeout(deadlineMs);
    try {
      await command.execute(AbortSignal.any([signal, deadline]));
      return { kind: 'accepted' };
    } catch (error) {
      checkStopped();
      if (deadline.aborted || isUncertain(error)) return { kind: 'uncertain' };
      const code = errorCode(error);
      if (code === 'not_found') return { kind: 'session-missing' };
      if (code === 'request_conflict') return { kind: 'conflict', error };
      return { kind: 'rejected', error };
    }
  };

  /**
   * Sends the input, settling an uncertain result: resend the same command once, then ask Pilot whether
   * it holds the input; if it does not, send one last time.
   */
  const deliver = async (client: PilotInputClient, sessionId: string, text: string, requestId: string): Promise<SendResult> => {
    const command = client.sendInput(sessionId, text, requestId);
    let result = await attempt(command);
    if (result.kind !== 'uncertain') return result;
    result = await attempt(command);
    if (result.kind !== 'uncertain') return result;
    checkStopped();
    try {
      await client.getInput(sessionId, requestId, AbortSignal.any([signal, AbortSignal.timeout(deadlineMs)]));
      return { kind: 'accepted' };
    } catch (error) {
      checkStopped();
      if (errorCode(error) !== 'not_found') return { kind: 'uncertain' };
    }
    return attempt(command);
  };

  const clearActiveInput = async () => {
    const remote = chat.remote;
    if (!remote || remote.activeInput?.requestId !== requestId) return;
    delete remote.activeInput;
    await deps.persist();
  };

  const fail = async (error: string, clear: boolean): Promise<PilotTurnOutcome> => {
    if (clear) await clearActiveInput();
    return { state: 'failed', error };
  };

  try {
    // OPEND-5973 settles an earlier input that may still be running; until then do not replace it.
    if (chat.remote?.activeInput) {
      return { state: 'failed', error: PILOT_MESSAGES.previousTurnRunning };
    }
    if (!stripNul(input.text).trim()) return { state: 'failed', error: PILOT_MESSAGES.emptyMessage };

    // Step 1: the session and the conversation's game.
    let session: PilotSession;
    let client: PilotInputClient;
    try {
      session = await sessions.ensureSession(turn);
      client = sessions.createPilotClient(turn);
    } catch (error) {
      checkStopped();
      return { state: 'failed', error: sessionErrorMessage(error) };
    }
    checkStopped();

    let game: PilotGame | null = null;
    if (session.game?.gameId) {
      try {
        game = await deps.readGame(session.game.gameId);
      } catch {
        checkStopped();
        return { state: 'failed', error: PILOT_MESSAGES.gameNotFound };
      }
    }

    // Step 2: the input.
    const buildText = async (current: PilotSession) => buildPilotInput({
      text: input.text,
      game,
      summary: current.fresh ? await sessions.sessionSummary(turn) : '',
    });
    let text = await buildText(session);
    checkStopped();

    let after = await startCursor(client, session, chat.remote?.cursor, signal);
    checkStopped();

    // Step 3: record the send ID, then send.
    const record: SuperAgentPilotInput = { requestId, sessionId: session.sessionId, startedAt: Date.now() };
    chat.remote = { ...chat.remote, activeInput: record };
    await deps.persist();

    let result = await deliver(client, session.sessionId, text, requestId);
    if (result.kind === 'session-missing') {
      log('Pilot session missing; rebuilding', { chatId: chat.id, sessionId: session.sessionId });
      try {
        session = await sessions.rebuildSession(turn);
      } catch (error) {
        checkStopped();
        return fail(sessionErrorMessage(error), true);
      }
      checkStopped();
      record.sessionId = session.sessionId;
      after = null;
      await deps.persist();
      text = await buildText(session);
      checkStopped();
      result = await deliver(client, session.sessionId, text, requestId);
      if (result.kind === 'session-missing') return fail(PILOT_MESSAGES.sessionLost, true);
    }
    switch (result.kind) {
      case 'uncertain':
        return fail(PILOT_MESSAGES.sendUncertain, false);
      case 'conflict':
        log('Pilot input ID already used by a different input', { chatId: chat.id, requestId, code: errorCode(result.error) });
        return fail(PILOT_MESSAGES.rejected, false);
      case 'rejected':
        log('Pilot rejected the input', { chatId: chat.id, requestId, code: errorCode(result.error) });
        return fail(rejectionMessage(result.error), true);
      default:
        break;
    }

    // Steps 4 and 5: show the turn's events and wait for the input's final state.
    let followed: { final: FinalInput; cursor: string | null };
    let cursorAdvanced = false;
    try {
      followed = await followPilotTurn({
        client,
        sessionId: session.sessionId,
        requestId,
        after,
        onEvent: deps.onEvent,
        onSettled(value) {
          if (chat.remote?.activeInput !== record) return;
          chat.remote.cursor = { sessionId: session.sessionId, value };
          cursorAdvanced = true;
        },
        signal,
        settleMs: deps.streamSettleMs ?? PILOT_STREAM_SETTLE_MS,
        log,
      });
      checkStopped();
    } catch (error) {
      // A known final state saves the cursor with the cleared input below. On interruption keep both.
      if (cursorAdvanced && chat.remote?.activeInput === record) await deps.persist();
      checkStopped();
      log('Could not read the Pilot input state', { chatId: chat.id, requestId, code: errorCode(error) });
      return fail(PILOT_MESSAGES.sendUncertain, false);
    }
    const { final } = followed;
    if (!cursorAdvanced && followed.cursor && chat.remote?.activeInput === record) {
      chat.remote.cursor = { sessionId: session.sessionId, value: followed.cursor };
    }
    if (final.state === 'completed') {
      await clearActiveInput();
      return { state: 'idle', ...(session.game ? { game: session.game } : {}) };
    }
    return fail(
      final.state === 'cancelled' ? PILOT_MESSAGES.turnCancelled : `${PILOT_MESSAGES.turnFailed} ${final.reason}`.trim(),
      true,
    );
  } catch (error) {
    if (error instanceof TurnStopped) return { state: 'stopped' };
    throw error;
  }
}
