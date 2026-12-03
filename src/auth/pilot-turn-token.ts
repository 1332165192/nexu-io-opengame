/**
 * Per-turn MCP token for the cloud Pilot Agent (OPEND-6188).
 *
 * OpenGame signs one token for each Pilot turn and hands it to Pilot with `sendInput`. Pilot sends it as
 * `Authorization: Bearer` when the Agent calls OpenGame's cloud MCP during that turn. The token names the
 * user, the workspace, the game and the turn; it is never stored. The verifier additionally confirms the
 * turn is still running, so a token stops working as soon as its turn ends even before it expires.
 *
 * Pilot commits the sandbox changes to a new Shelf revision before each MCP call and names it in the
 * `X-Shelf-Revision` header, so the game tools read exactly what the Agent just wrote.
 */
import {
  signSignedTokenEnvelope,
  verifySignedTokenEnvelope,
  type SignedTokenEnvelopeFormat,
} from './signed-token-envelope.ts';

export const PILOT_TURN_TOKEN_TYPE = 'og_pilot_turn' as const;
export const PILOT_TURN_TOKEN_PREFIX = 'og_ptt_' as const;
/** The request header in which Pilot names the Shelf revision it committed before the MCP call. */
export const PILOT_SHELF_REVISION_HEADER = 'x-shelf-revision' as const;
/** Upper bound for one turn; the turn-state check normally ends a token much earlier. */
export const DEFAULT_PILOT_TURN_TOKEN_TTL_SEC = 2 * 60 * 60;

const PILOT_TURN_ENVELOPE: SignedTokenEnvelopeFormat = {
  prefix: PILOT_TURN_TOKEN_PREFIX,
  keyDomain: 'opengame:pilot-turn-token:hmac-sha256:v1',
  maxLength: 2048,
};

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

export interface PilotTurnClaims {
  readonly workspaceId: string;
  readonly userId: string;
  readonly gameId: string;
  readonly chatId: string;
  /** The Pilot input request ID of the turn. */
  readonly turnId: string;
}

type Payload = {
  typ: typeof PILOT_TURN_TOKEN_TYPE;
  wid: string;
  uid: string;
  gid: string;
  cid: string;
  tid: string;
  iat: number;
  exp: number;
};

export function isPilotTurnToken(token: string | null | undefined): boolean {
  return typeof token === 'string' && token.startsWith(PILOT_TURN_TOKEN_PREFIX);
}

export function signPilotTurnToken(
  claims: PilotTurnClaims,
  secret: string,
  options: { ttlSec?: number; nowMs?: number } = {},
): string {
  for (const value of [claims.workspaceId, claims.userId, claims.gameId, claims.chatId, claims.turnId]) {
    if (!ID_RE.test(value)) throw new Error('Invalid Pilot turn token claim');
  }
  const iat = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const payload: Payload = {
    typ: PILOT_TURN_TOKEN_TYPE,
    wid: claims.workspaceId,
    uid: claims.userId,
    gid: claims.gameId,
    cid: claims.chatId,
    tid: claims.turnId,
    iat,
    exp: iat + (options.ttlSec ?? DEFAULT_PILOT_TURN_TOKEN_TTL_SEC),
  };
  return signSignedTokenEnvelope(payload, secret, PILOT_TURN_ENVELOPE);
}

/** Checks the signature, shape and expiry. Returns the claims, or null for any invalid token. */
export function verifyPilotTurnToken(
  token: string | null | undefined,
  secret: string,
  options: { nowMs?: number } = {},
): PilotTurnClaims | null {
  const raw = verifySignedTokenEnvelope(token, secret, PILOT_TURN_ENVELOPE);
  if (!raw || raw.typ !== PILOT_TURN_TOKEN_TYPE) return null;
  const { wid, uid, gid, cid, tid, iat, exp } = raw;
  for (const value of [wid, uid, gid, cid, tid]) {
    if (typeof value !== 'string' || !ID_RE.test(value)) return null;
  }
  if (typeof iat !== 'number' || typeof exp !== 'number' || !Number.isInteger(iat) || !Number.isInteger(exp) || exp <= iat) return null;
  const now = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (exp <= now) return null;
  return { workspaceId: wid as string, userId: uid as string, gameId: gid as string, chatId: cid as string, turnId: tid as string };
}
