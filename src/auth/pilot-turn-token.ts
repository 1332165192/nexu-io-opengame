/**
 * Per-turn MCP tokens for the cloud Pilot Agent (OPEND-6188).
 *
 * For each Pilot turn OpenGame issues a short-lived access token and a refresh token and hands both to Pilot
 * with `sendInput`. Pilot sends the access token as `Authorization: Bearer` when the Agent calls OpenGame's
 * cloud MCP during that turn, and exchanges the refresh token at `POST /oauth/token` for a new pair before the
 * access token expires. Both tokens name the user, the workspace, the turn and, in a game conversation, the game
 * (OPEND-6350: a conversation without a game still gets tokens for the Motion tools). The access token is
 * never stored; the verifier also confirms the turn is still running, so it stops working as soon as its turn
 * ends. The refresh token carries the generation of the turn's grant (`pilot-turn-grants.ts`), which stores
 * only a hash of the current one.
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
export const PILOT_TURN_REFRESH_TOKEN_TYPE = 'og_pilot_turn_refresh' as const;
export const PILOT_TURN_REFRESH_TOKEN_PREFIX = 'og_ptr_' as const;
/** The request header in which Pilot names the Shelf revision it committed before the MCP call. */
export const PILOT_SHELF_REVISION_HEADER = 'x-shelf-revision' as const;
/** A leaked access token works for at most this long; Pilot refreshes it for longer turns. */
export const DEFAULT_PILOT_TURN_TOKEN_TTL_SEC = 15 * 60;

const PILOT_TURN_ENVELOPE: SignedTokenEnvelopeFormat = {
  prefix: PILOT_TURN_TOKEN_PREFIX,
  keyDomain: 'opengame:pilot-turn-token:hmac-sha256:v1',
  maxLength: 2048,
};

const PILOT_TURN_REFRESH_ENVELOPE: SignedTokenEnvelopeFormat = {
  prefix: PILOT_TURN_REFRESH_TOKEN_PREFIX,
  keyDomain: 'opengame:pilot-turn-refresh-token:hmac-sha256:v1',
  maxLength: 2048,
};

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;

export interface PilotTurnClaims {
  readonly workspaceId: string;
  readonly userId: string;
  /** The conversation's game; absent in a conversation without one, whose turns get no game tools. */
  readonly gameId?: string;
  readonly chatId: string;
  /** The Pilot input request ID of the turn. */
  readonly turnId: string;
}

/** A refresh token's claims: the turn, the grant generation it was issued for and its single-use nonce. */
export interface PilotTurnRefreshClaims extends PilotTurnClaims {
  readonly generation: number;
  readonly nonce: string;
}

/** What Pilot receives for one turn, and again from each refresh. */
export interface PilotTurnTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Seconds until the access token expires. */
  readonly expiresIn: number;
}

type ClaimPayload = { wid: string; uid: string; gid?: string; cid: string; tid: string };

type Payload = ClaimPayload & {
  typ: typeof PILOT_TURN_TOKEN_TYPE;
  iat: number;
  exp: number;
};

type RefreshPayload = ClaimPayload & {
  typ: typeof PILOT_TURN_REFRESH_TOKEN_TYPE;
  gen: number;
  jti: string;
};

export function isPilotTurnToken(token: string | null | undefined): boolean {
  return typeof token === 'string' && token.startsWith(PILOT_TURN_TOKEN_PREFIX);
}

function claimPayload(claims: PilotTurnClaims): ClaimPayload {
  const ids = [claims.workspaceId, claims.userId, claims.chatId, claims.turnId];
  if (claims.gameId !== undefined) ids.push(claims.gameId);
  for (const value of ids) {
    if (!ID_RE.test(value)) throw new Error('Invalid Pilot turn token claim');
  }
  return {
    wid: claims.workspaceId,
    uid: claims.userId,
    ...(claims.gameId !== undefined ? { gid: claims.gameId } : {}),
    cid: claims.chatId,
    tid: claims.turnId,
  };
}

function readClaims(raw: Record<string, unknown>): PilotTurnClaims | null {
  const { wid, uid, gid, cid, tid } = raw;
  for (const value of [wid, uid, cid, tid]) {
    if (typeof value !== 'string' || !ID_RE.test(value)) return null;
  }
  if (gid !== undefined && (typeof gid !== 'string' || !ID_RE.test(gid))) return null;
  return {
    workspaceId: wid as string,
    userId: uid as string,
    ...(gid !== undefined ? { gameId: gid as string } : {}),
    chatId: cid as string,
    turnId: tid as string,
  };
}

export function signPilotTurnToken(
  claims: PilotTurnClaims,
  secret: string,
  options: { ttlSec?: number; nowMs?: number } = {},
): string {
  const iat = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const payload: Payload = {
    typ: PILOT_TURN_TOKEN_TYPE,
    ...claimPayload(claims),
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
  const claims = readClaims(raw);
  const { iat, exp } = raw;
  if (!claims) return null;
  if (typeof iat !== 'number' || typeof exp !== 'number' || !Number.isInteger(iat) || !Number.isInteger(exp) || exp <= iat) return null;
  const now = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (exp <= now) return null;
  return claims;
}

/** Signs a refresh token. It has no expiry of its own: its grant decides how long it can be used. */
export function signPilotTurnRefreshToken(claims: PilotTurnRefreshClaims, secret: string): string {
  if (!Number.isSafeInteger(claims.generation) || claims.generation < 0 || !NONCE_RE.test(claims.nonce)) {
    throw new Error('Invalid Pilot turn refresh token claim');
  }
  const payload: RefreshPayload = {
    typ: PILOT_TURN_REFRESH_TOKEN_TYPE,
    ...claimPayload(claims),
    gen: claims.generation,
    jti: claims.nonce,
  };
  return signSignedTokenEnvelope(payload, secret, PILOT_TURN_REFRESH_ENVELOPE);
}

/** Checks the signature and shape of a refresh token. Returns its claims, or null for any invalid token. */
export function verifyPilotTurnRefreshToken(
  token: string | null | undefined,
  secret: string,
): PilotTurnRefreshClaims | null {
  const raw = verifySignedTokenEnvelope(token, secret, PILOT_TURN_REFRESH_ENVELOPE);
  if (!raw || raw.typ !== PILOT_TURN_REFRESH_TOKEN_TYPE) return null;
  const claims = readClaims(raw);
  const { gen, jti } = raw;
  if (!claims) return null;
  if (typeof gen !== 'number' || !Number.isSafeInteger(gen) || gen < 0) return null;
  if (typeof jti !== 'string' || !NONCE_RE.test(jti)) return null;
  return { ...claims, generation: gen, nonce: jti };
}
