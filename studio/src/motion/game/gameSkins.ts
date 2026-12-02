// Prebuilt looks and tunable numbers for game templates.
// A template declares them in its card (`remix` in templates/games/<id>/game.json) and ships the looks
// inside its own bundle under skins/<id>/, so a remix copy carries every look with it. The player swaps
// the look, drags numbers and drops in a hero picture before any Agent runs.
// MOCK: what the player picked is remembered in this browser only. The service does not yet store the
// pick on the copy (see GameRemixOptions.skinId / params); everything marked MOCK needs that first.
import { useSyncExternalStore } from 'react';
import type { GameCard, GameRemixSpec } from '../../../../shared/game-contract';
import { bundledGames } from './gameCatalog';

export type GameSkin = GameRemixSpec['skins'][number];
export type GameParam = GameRemixSpec['params'][number];
export type GameSkinTemplate = GameRemixSpec & { id: string; orientation?: GameCard['orientation'] };
/** `hero` replaces the template's hero picture: a file in the game's bundle, or a small data URL the player uploaded. */
export type GameSkinSelection = { skinId: string; params: Record<string, number>; hero?: string };
/** MOCK: what a copy was made from. The service should store this on the game record instead. */
export type GameCopyRecord = GameSkinSelection & { templateId: string; createdAt: number };
export type GameAgentEdit = { prompt: string; kind: 'swap' | 'gameplay'; startedAt: number; finishedAt?: number; mock?: boolean };
/** What a remix-aware game reports to the Studio (`postMessage` with `type: 'og-state'`). */
export type GameRemixEvent = { event: string; mode?: string; level?: number; score?: number; goal?: number; timeLeft?: number };

export const ORIGINAL_SKIN_ID = 'original';

const safeId = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const safePath = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(value) && !value.includes('..');
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Keeps only well-formed looks and numbers from a card; a card without them yields null. */
export function readRemixSpec(card: Pick<GameCard, 'id' | 'orientation' | 'remix'> | null | undefined): GameSkinTemplate | null {
  const spec = card?.remix;
  if (!card || !spec || typeof spec !== 'object') return null;
  const skins = (Array.isArray(spec.skins) ? spec.skins : []).filter(skin => skin && safeId.test(skin.id) && typeof skin.name === 'string' && safePath(skin.thumb))
    .map(skin => ({
      id: skin.id, name: skin.name, thumb: skin.thumb,
      ...(safePath(skin.hero) ? { hero: skin.hero } : {}),
      heroes: (Array.isArray(skin.heroes) ? skin.heroes : []).filter(hero => hero && safeId.test(hero.id) && typeof hero.name === 'string' && safePath(hero.src)),
    }));
  const freeTries = spec.heroAi && Number.isInteger(spec.heroAi.freeTries) && spec.heroAi.freeTries >= 0 ? spec.heroAi.freeTries : null;
  const mockResults = Object.fromEntries(Object.entries(spec.heroAi?.mockResults ?? {}).filter(([id, file]) => safeId.test(id) && safePath(file)));
  const params = (Array.isArray(spec.params) ? spec.params : []).filter(param => param && safeId.test(param.id) && typeof param.label === 'string'
    && finite(param.min) && finite(param.max) && param.max > param.min && finite(param.step) && param.step > 0 && finite(param.default));
  const heroAsset = typeof spec.heroAsset === 'string' && safeId.test(spec.heroAsset) ? spec.heroAsset : undefined;
  if (skins.length < 2 && params.length === 0 && !heroAsset) return null;
  return {
    id: card.id,
    orientation: card.orientation,
    skins: skins.length ? skins : [{ id: ORIGINAL_SKIN_ID, name: 'Original version', thumb: 'cover.webp' }],
    params,
    ...(heroAsset ? { heroAsset } : {}),
    ...(heroAsset && freeTries !== null ? { heroAi: { freeTries, mockResults } } : {}),
  };
}

const templates = new Map<string, GameSkinTemplate | null>();
/** The looks and numbers a built-in template declares, or null when it declares none. */
export function remixTemplateFor(gameId: string | null | undefined): GameSkinTemplate | null {
  if (!gameId) return null;
  if (!templates.has(gameId)) templates.set(gameId, readRemixSpec(bundledGames.find(game => game.id === gameId)));
  return templates.get(gameId) ?? null;
}

export function defaultSelection(template: GameSkinTemplate): GameSkinSelection {
  return { skinId: template.skins[0]?.id ?? ORIGINAL_SKIN_ID, params: {} };
}

export function paramValue(param: GameParam, selection: GameSkinSelection | null | undefined): number {
  const value = selection?.params[param.id];
  return finite(value) ? Math.min(param.max, Math.max(param.min, value)) : param.default;
}

/** Only the numbers that differ from the template defaults; this is what travels to `gameApi.remix`. */
export function changedParams(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const param of template.params) {
    const value = paramValue(param, selection);
    if (value !== param.default) out[param.id] = value;
  }
  return out;
}

/** Every number with its current value, for a live `og-tune` message. */
export function allParams(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): Record<string, number> {
  return Object.fromEntries(template.params.map(param => [param.id, paramValue(param, selection)]));
}

export function isOriginalSelection(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): boolean {
  const skinId = selection?.skinId ?? template.skins[0]?.id;
  return skinId === template.skins[0]?.id && !selection?.hero && Object.keys(changedParams(template, selection)).length === 0;
}

export function formatParamValue(param: GameParam, value: number): string {
  const digits = Math.max(0, (String(param.step).split('.')[1] ?? '').length);
  const shown = value.toFixed(digits);
  return param.unit === '×' ? `×${shown}` : param.unit ? `${shown} ${param.unit}` : shown;
}

/** The look and numbers as the query a remix-aware game reads on load (`skin=sea&time=120`). */
export function playQuery(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): string {
  const query = new URLSearchParams();
  const skinId = selection?.skinId;
  if (skinId && skinId !== template.skins[0]?.id && template.skins.some(skin => skin.id === skinId)) query.set('skin', skinId);
  for (const [id, value] of Object.entries(changedParams(template, selection))) query.set(id, String(value));
  return query.toString();
}

/** A file inside a game's playable bundle. Asking for it makes the service fetch the bundle if needed. */
export const gamePlayFileUrl = (gameId: string, file: string) => `/motion-api/games/${encodeURIComponent(gameId)}/play/${file.split('/').map(encodeURIComponent).join('/')}`;

/** True for a hero picture kept in the game's bundle rather than uploaded by the player. */
export const isBundleHero = (hero: string | undefined): hero is string => Boolean(hero) && !hero!.startsWith('data:') && safePath(hero);

/** Where the Studio shows a hero picture from: the bundle file, or the uploaded data URL itself. */
export const heroPreviewUrl = (gameId: string, hero: string) => (isBundleHero(hero) ? gamePlayFileUrl(gameId, hero) : hero);

/**
 * Draws a hero from a sentence.
 * CALL POINT (MOCK): the drawing service is not connected. This waits a few seconds and answers with the
 * bundle picture the card names for the look. The real call should send `prompt` and the look's style,
 * store the result on the game, and reject with a 402-style error once the account's allowance is used.
 */
export function drawHeroWithAi(template: GameSkinTemplate, skinId: string, _prompt: string, waitMs = 5000): Promise<string> {
  const result = template.heroAi?.mockResults?.[skinId] ?? Object.values(template.heroAi?.mockResults ?? {})[0];
  return new Promise((resolve, reject) => {
    window.setTimeout(() => (result ? resolve(result) : reject(new Error('No drawing available'))), waitMs);
  });
}

/** Shrinks a picked image to a small PNG data URL that fits a postMessage and browser storage. */
export async function heroDataUrl(file: Blob, maxSide = 256): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/png');
}

// ---- what the player picked, the copies made from it, and Agent edits (browser-side MOCK state) -----

type RemixState = {
  selections: Record<string, GameSkinSelection>;
  copies: Record<string, GameCopyRecord>;
  agentEdits: Record<string, GameAgentEdit>;
  /** Template whose "make it mine" click is waiting for sign-in. */
  pendingMakeMine: string | null;
  /** A hero drawing that is waiting for sign-in: the sentence is kept so it starts right after. */
  pendingHeroAi: { gameId: string; prompt: string } | null;
  /** Heroes the player uploaded or had drawn, per template, so they stay among the options. */
  heroLibrary: Record<string, Array<{ id: string; src: string; kind: 'upload' | 'ai' }>>;
  /** MOCK: drawings used so far in this browser; the account's real allowance belongs to the service. */
  heroAiUsed: number;
  mockSignedIn: boolean;
};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const SESSION_KEY = 'og.remix-flow.session.v3';
const COPIES_KEY = 'og.remix-flow.copies.v2';
const read = <T,>(storage: 'sessionStorage' | 'localStorage', key: string, fallback: T): T => {
  try {
    const raw = window[storage].getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback;
  } catch { return fallback; }
};
const write = (storage: 'sessionStorage' | 'localStorage', key: string, value: unknown) => {
  try { window[storage].setItem(key, JSON.stringify(value)); } catch { /* private mode or full storage: state stays in memory */ }
};
const emptySession = (): Omit<RemixState, 'copies'> => ({ selections: {}, agentEdits: {}, pendingMakeMine: null, pendingHeroAi: null, heroLibrary: {}, heroAiUsed: 0, mockSignedIn: false });
const initialState = (): RemixState => {
  const session = typeof window === 'undefined'
    ? emptySession()
    : read('sessionStorage', SESSION_KEY, emptySession());
  const copies = typeof window === 'undefined' ? {} : read<Record<string, GameCopyRecord>>('localStorage', COPIES_KEY, {});
  return { ...session, copies };
};
let state: RemixState = initialState();
const setState = (next: RemixState) => {
  state = next;
  if (typeof window !== 'undefined') {
    const { copies, ...session } = next;
    write('sessionStorage', SESSION_KEY, session);
    write('localStorage', COPIES_KEY, copies);
  }
  emit();
};

export const useRemixState = () => useSyncExternalStore(subscribe, () => state, () => state);
export const getRemixState = () => state;

export function setSkinSelection(templateId: string, selection: GameSkinSelection) {
  setState({ ...state, selections: { ...state.selections, [templateId]: selection } });
}
export function setPendingMakeMine(templateId: string | null) {
  if (state.pendingMakeMine !== templateId) setState({ ...state, pendingMakeMine: templateId });
}
export function setPendingHeroAi(pending: RemixState['pendingHeroAi']) {
  setState({ ...state, pendingHeroAi: pending });
}
export function addHeroToLibrary(templateId: string, src: string, kind: 'upload' | 'ai') {
  const existing = state.heroLibrary[templateId] ?? [];
  if (existing.some(item => item.src === src)) return;
  // Newest first, and only a handful: uploads are data URLs kept in browser storage.
  setState({ ...state, heroLibrary: { ...state.heroLibrary, [templateId]: [{ id: `${kind}-${Date.now().toString(36)}`, src, kind }, ...existing].slice(0, 4) } });
}
export function countHeroAiUse() {
  setState({ ...state, heroAiUsed: state.heroAiUsed + 1 });
}
export function setMockSignedIn(value: boolean) {
  setState({ ...state, mockSignedIn: value });
}
/** MOCK: remembers which look, numbers and hero a copy was made with, until the service stores them. */
export function recordGameCopy(copyId: string, record: Omit<GameCopyRecord, 'createdAt'>) {
  setState({ ...state, copies: { ...state.copies, [copyId]: { ...record, createdAt: Date.now() } } });
}
export function updateGameCopy(copyId: string, selection: GameSkinSelection) {
  const existing = state.copies[copyId];
  if (!existing) return;
  setState({ ...state, copies: { ...state.copies, [copyId]: { templateId: existing.templateId, createdAt: existing.createdAt, ...selection } } });
}
export function startAgentEdit(copyId: string, edit: Pick<GameAgentEdit, 'prompt' | 'kind'>) {
  setState({ ...state, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, startedAt: Date.now() } } });
}
export function finishAgentEdit(copyId: string, mock = false) {
  const edit = state.agentEdits[copyId];
  if (!edit || edit.finishedAt) return;
  // The Agent redrew the hero inside the copy's own files: the picture picked earlier must not cover it.
  const copy = state.copies[copyId];
  const copies = edit.kind === 'swap' && !mock && copy?.hero
    ? { ...state.copies, [copyId]: { templateId: copy.templateId, createdAt: copy.createdAt, skinId: copy.skinId, params: copy.params } }
    : state.copies;
  setState({ ...state, copies, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, finishedAt: Date.now(), ...(mock ? { mock: true } : {}) } } });
}

export function clearAgentEdit(copyId: string) {
  if (!state.agentEdits[copyId]) return;
  const { [copyId]: _removed, ...rest } = state.agentEdits;
  setState({ ...state, agentEdits: rest });
}

/** Test seam. */
export function resetGameSkinsForTest() {
  state = { ...emptySession(), copies: {} };
  emit();
}
