/**
 * One-shot handoff into the Super Agent game market from elsewhere in the app (e.g. the Explore Fable 5.2
 * spotlight): open a model topic and/or prefill the composer. Navigation to game mode carries no parameters, so
 * the request is parked here and taken by the market once it shows; an event covers a market already mounted.
 */
export type GameMarketEntry = { topic?: 'fable'; prompt?: string };

const EVENT = 'om:game-market-entry';
/** The market may mount, unmount and remount while the route settles, so an entry stays readable briefly. */
const ENTRY_TTL_MS = 4000;
let pending: { entry: GameMarketEntry; at: number; id: number } | null = null;
let nextId = 1;

export function requestGameMarketEntry(entry: GameMarketEntry) {
  pending = { entry, at: Date.now(), id: nextId++ };
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT));
}

/** The entry still waiting (re-reading it is safe: applying an entry is idempotent). */
export function readGameMarketEntry(): { entry: GameMarketEntry; id: number } | null {
  if (!pending || Date.now() - pending.at > ENTRY_TTL_MS) return null;
  return { entry: pending.entry, id: pending.id };
}

export function onGameMarketEntry(listener: () => void) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/** Drop the entry once a visible market has applied it (deferred a tick so a repeated effect still sees it). */
export function settleGameMarketEntry(id: number) {
  setTimeout(() => { if (pending?.id === id) pending = null; }, 0);
}
