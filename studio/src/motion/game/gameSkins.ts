// Prebuilt skins and tunable numbers for game templates (prototype).
// A template that ships skins lets the player swap the look and drag a few numbers before any Agent runs.
// PROTOTYPE: the manifest and the skinned builds are read from a local preview folder through the dev
// server (`/game-skins/*`); the service does not yet store skins, apply them to a copy, or persist numbers.
// Everything marked MOCK below needs a backend counterpart before this ships.
import { useSyncExternalStore } from 'react';

export type GameSkin = { id: string; name: string; thumb: string | null; entry: string; note?: string };
/** `{value}` in `replace` receives the chosen number. Every `find` must be present in the entry HTML. */
export type GameParamPatch = { find: string; replace: string };
export type GameParam = {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit?: string;
  /** `query`: the build reads the number from its URL (`?<id>=<value>`). `patch`: rewrite the entry HTML. */
  via: 'query' | 'patch';
  patches: GameParamPatch[];
};
export type GameSkinTemplate = { id: string; title: string; orientation?: 'landscape' | 'portrait'; skins: GameSkin[]; params: GameParam[] };
export type GameSkinSelection = { skinId: string; params: Record<string, number> };
/** MOCK: what a copy was made from. The service should store this on the game record instead. */
export type GameCopyRecord = GameSkinSelection & { templateId: string; createdAt: number };
export type GameAgentEdit = { prompt: string; kind: 'swap' | 'gameplay'; startedAt: number; finishedAt?: number; mock?: boolean };

export const GAME_SKIN_BASE = '/game-skins/';
export const ORIGINAL_SKIN_ID = 'original';

const goldMinerPatches: Record<string, GameParamPatch[]> = {
  roundSeconds: [
    { find: 'timeLeft: 60,', replace: 'timeLeft: {value},' },
    { find: 'state.timeLeft = 60;', replace: 'state.timeLeft = {value};' },
  ],
  hookSpeed: [{ find: 'let speed = 560;', replace: 'let speed = {value};' }],
  goldValue: [{
    find: "const canvas = document.getElementById('game');",
    replace: "Object.keys(ITEM_CFG).forEach(function(k){if(/^Gold/.test(k))ITEM_CFG[k].val=Math.round(ITEM_CFG[k].val*{value});});\n  const canvas = document.getElementById('game');",
  }],
  goalScale: [{
    find: 'const STAGE_GOALS = [650, 1450, 2450, 3700, 5200];',
    replace: 'const STAGE_GOALS = [650, 1450, 2450, 3700, 5200].map(function(v){return Math.round(v*{value}/10)*10;});',
  }],
};

/** Patch rules known to the client, keyed by template then number id, used when the manifest carries none. */
const builtInPatches: Record<string, Record<string, GameParamPatch[]>> = { 'gold-miner': goldMinerPatches };

const goldMinerParams: GameParam[] = [
  { id: 'roundSeconds', label: 'Time per level', min: 30, max: 120, step: 5, default: 60, unit: 's', via: 'patch', patches: goldMinerPatches.roundSeconds },
  { id: 'hookSpeed', label: 'Hook speed', min: 300, max: 1000, step: 20, default: 560, via: 'patch', patches: goldMinerPatches.hookSpeed },
  { id: 'goldValue', label: 'Gold value', min: 0.5, max: 3, step: 0.25, default: 1, unit: '×', via: 'patch', patches: goldMinerPatches.goldValue },
  { id: 'goalScale', label: 'Level goal', min: 0.5, max: 2, step: 0.1, default: 1, unit: '×', via: 'patch', patches: goldMinerPatches.goalScale },
];

/** Used when `/game-skins/skins.json` is missing, and to fill templates the manifest does not list. */
export const builtInSkinTemplates: GameSkinTemplate[] = [
  {
    id: 'tile-stack',
    title: 'Tile Stack',
    skins: [
      { id: ORIGINAL_SKIN_ID, name: 'Original version', thumb: 'tile-stack/assets/icon00-33Tfz9gv.png', entry: 'tile-stack/index.html' },
      { id: 'ocean', name: 'Ocean', thumb: 'tile-stack-ocean/assets/icon00-33Tfz9gv.png', entry: 'tile-stack-ocean/index.html' },
    ],
    params: [],
  },
  {
    id: 'gold-miner',
    title: 'Gold Miner Classic',
    skins: [
      { id: ORIGINAL_SKIN_ID, name: 'Original version', thumb: 'remix-flow-fallback/gold-miner/assets/mo_big_gold.png', entry: 'remix-flow-fallback/gold-miner/index.html' },
    ],
    params: goldMinerParams,
  },
];

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : '');
const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const safeId = /^[A-Za-z0-9_.-]{1,128}$/;
const safePath = (value: unknown) => {
  const path = text(value).replace(/^\.?\//, '');
  return path && !path.includes('..') && !/^[a-z]+:/i.test(path) ? path : '';
};

/** Reads the manifest leniently: a `templates` list or a flat list of skin rows both work. */
export function normalizeSkinManifest(raw: unknown): GameSkinTemplate[] {
  const root = raw as { templates?: unknown } | unknown[] | null;
  const rows: unknown[] = Array.isArray(root) ? root : Array.isArray(root?.templates) ? (root!.templates as unknown[]) : [];
  const byId = new Map<string, GameSkinTemplate>();
  const ensure = (id: string, title: string) => {
    let entry = byId.get(id);
    if (!entry) {
      entry = { id, title: title || id, skins: [], params: [] };
      byId.set(id, entry);
    } else if (title && entry.title === entry.id) entry.title = title;
    return entry;
  };
  const addSkin = (template: GameSkinTemplate, row: Record<string, unknown>) => {
    const entry = safePath(row.entry ?? row.path ?? row.url);
    const id = text(row.id ?? row.skin ?? row.skinId);
    if (!entry || !safeId.test(id) || template.skins.some(item => item.id === id)) return;
    template.skins.push({
      id,
      name: text(row.name ?? row.label ?? row.title) || id,
      thumb: safePath(row.thumb ?? row.thumbnail ?? row.cover) || null,
      entry,
      ...(text(row.note) ? { note: text(row.note) } : {}),
    });
  };
  const addParam = (template: GameSkinTemplate, row: Record<string, unknown>, viaQuery: boolean) => {
    const id = text(row.id ?? row.key);
    const min = num(row.min, NaN);
    const max = num(row.max, NaN);
    if (!safeId.test(id) || !(max > min) || template.params.some(item => item.id === id)) return;
    const declared = Array.isArray(row.patches)
      ? (row.patches as Array<Record<string, unknown>>)
        .map(item => ({ find: text(item?.find), replace: typeof item?.replace === 'string' ? item.replace : '' }))
        .filter(item => item.find && item.replace.includes('{value}'))
      : [];
    const patches = declared.length ? declared : viaQuery ? [] : builtInPatches[template.id]?.[id] ?? [];
    if (!patches.length && !viaQuery) return;
    const step = num(row.step, 1);
    template.params.push({
      id,
      label: text(row.label ?? row.name) || id,
      min,
      max,
      step: step > 0 ? step : 1,
      default: Math.min(max, Math.max(min, num(row.default, min))),
      ...(text(row.unit) ? { unit: text(row.unit) === '倍' ? '×' : text(row.unit) } : {}),
      via: patches.length ? 'patch' : 'query',
      patches,
    });
  };
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const templateId = text(Array.isArray(row.skins) ? row.id ?? row.template ?? row.templateId : row.template ?? row.templateId);
    if (!safeId.test(templateId)) continue;
    const template = ensure(templateId, text(Array.isArray(row.skins) ? row.title ?? row.name : row.templateTitle));
    if (row.orientation === 'portrait' || row.orientation === 'landscape') template.orientation = row.orientation;
    if (Array.isArray(row.skins)) {
      for (const skin of row.skins) if (skin && typeof skin === 'object') addSkin(template, skin as Record<string, unknown>);
      if (Array.isArray(row.params)) for (const param of row.params) if (param && typeof param === 'object') addParam(template, param as Record<string, unknown>, row.paramsVia === 'query');
    } else {
      addSkin(template, row);
    }
  }
  return [...byId.values()].filter(template => template.skins.length > 0);
}

/** The manifest wins per template; built-in entries fill the templates it leaves out. */
export function mergeSkinTemplates(manifest: GameSkinTemplate[], fallback = builtInSkinTemplates): GameSkinTemplate[] {
  const listed = new Set(manifest.map(item => item.id));
  return [...manifest, ...fallback.filter(item => !listed.has(item.id))];
}

export const skinAssetUrl = (path: string | null | undefined) => (path ? `${GAME_SKIN_BASE}${path}` : null);

export function defaultSelection(template: GameSkinTemplate): GameSkinSelection {
  return { skinId: template.skins[0]?.id ?? ORIGINAL_SKIN_ID, params: {} };
}

export function paramValue(param: GameParam, selection: GameSkinSelection | null | undefined): number {
  const value = selection?.params[param.id];
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(param.max, Math.max(param.min, value)) : param.default;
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

export function isOriginalSelection(template: GameSkinTemplate, selection: GameSkinSelection | null | undefined): boolean {
  const skinId = selection?.skinId ?? template.skins[0]?.id;
  return skinId === template.skins[0]?.id && Object.keys(changedParams(template, selection)).length === 0;
}

export function formatParamValue(param: GameParam, value: number): string {
  const digits = Math.max(0, (String(param.step).split('.')[1] ?? '').length);
  const shown = value.toFixed(digits);
  return param.unit === '×' ? `×${shown}` : param.unit ? `${shown} ${param.unit}` : shown;
}

/** Applies the chosen numbers to the entry HTML. `missing` lists numbers whose anchor text was not found. */
export function applyParamPatches(html: string, template: GameSkinTemplate, selection: GameSkinSelection): { html: string; missing: string[] } {
  let out = html;
  const missing: string[] = [];
  for (const param of template.params) {
    const value = paramValue(param, selection);
    if (value === param.default) continue;
    if (param.via === 'query') continue;
    if (!param.patches.every(patch => out.includes(patch.find))) {
      missing.push(param.id);
      continue;
    }
    for (const patch of param.patches) out = out.replace(patch.find, () => patch.replace.replaceAll('{value}', String(value)));
  }
  return { html: out, missing };
}

/** Numbers the build reads from its own URL. */
export function paramQuery(template: GameSkinTemplate, selection: GameSkinSelection): string {
  const query = new URLSearchParams();
  for (const param of template.params) {
    const value = paramValue(param, selection);
    if (param.via === 'query' && value !== param.default) query.set(param.id, String(value));
  }
  return query.toString();
}

/** Makes relative asset paths inside a patched `srcdoc` document resolve against the skin folder. */
export function withBaseHref(html: string, entryUrl: string): string {
  const base = `<base href="${entryUrl.replace(/[^/]*$/, '')}">`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, match => `${match}${base}`) : `${base}${html}`;
}

// ---- catalog -------------------------------------------------------------------------------------

type Catalog = { status: 'idle' | 'loading' | 'ready'; source: 'manifest' | 'built-in'; templates: GameSkinTemplate[] };
let catalog: Catalog = { status: 'idle', source: 'built-in', templates: [] };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function loadSkinCatalog(fetcher: typeof fetch = fetch): Promise<Catalog> {
  if (catalog.status !== 'idle') return Promise.resolve(catalog);
  catalog = { ...catalog, status: 'loading' };
  return fetcher(`${GAME_SKIN_BASE}skins.json`, { cache: 'no-store' })
    .then(res => (res.ok && /json/i.test(res.headers.get('content-type') ?? '') ? res.json() : Promise.reject(new Error('no manifest'))))
    .then(raw => {
      const listed = normalizeSkinManifest(raw);
      catalog = listed.length
        ? { status: 'ready', source: 'manifest', templates: mergeSkinTemplates(listed) }
        : { status: 'ready', source: 'built-in', templates: builtInSkinTemplates };
    })
    .catch(() => { catalog = { status: 'ready', source: 'built-in', templates: builtInSkinTemplates }; })
    .then(() => { emit(); return catalog; });
}

export function useSkinCatalog(): Catalog {
  const value = useSyncExternalStore(subscribe, () => catalog, () => catalog);
  // Unit tests of other screens never reach for the preview folder; skin tests seed the catalog themselves.
  if (value.status === 'idle' && typeof window !== 'undefined' && import.meta.env.MODE !== 'test') void loadSkinCatalog();
  return value;
}

export function findSkinTemplate(templates: GameSkinTemplate[], gameId: string | null | undefined): GameSkinTemplate | null {
  return gameId ? templates.find(item => item.id === gameId) ?? null : null;
}

// ---- what the player picked, the copies made from it, and Agent edits (browser-side MOCK state) -----

type RemixState = {
  selections: Record<string, GameSkinSelection>;
  copies: Record<string, GameCopyRecord>;
  agentEdits: Record<string, GameAgentEdit>;
  /** Template whose "make it mine" click is waiting for sign-in. */
  pendingMakeMine: string | null;
  mockSignedIn: boolean;
};
const SESSION_KEY = 'og.remix-flow.session.v1';
const COPIES_KEY = 'og.remix-flow.copies.v1';
const read = <T,>(storage: 'sessionStorage' | 'localStorage', key: string, fallback: T): T => {
  try {
    const raw = window[storage].getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback;
  } catch { return fallback; }
};
const write = (storage: 'sessionStorage' | 'localStorage', key: string, value: unknown) => {
  try { window[storage].setItem(key, JSON.stringify(value)); } catch { /* private mode: state stays in memory */ }
};
const initialState = (): RemixState => {
  const session = typeof window === 'undefined'
    ? { selections: {}, agentEdits: {}, pendingMakeMine: null, mockSignedIn: false }
    : read('sessionStorage', SESSION_KEY, { selections: {}, agentEdits: {}, pendingMakeMine: null as string | null, mockSignedIn: false });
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
export function setMockSignedIn(value: boolean) {
  setState({ ...state, mockSignedIn: value });
}
/** MOCK: remembers which skin and numbers a copy was made with, until the service stores it on the copy. */
export function recordGameCopy(copyId: string, record: Omit<GameCopyRecord, 'createdAt'>) {
  setState({ ...state, copies: { ...state.copies, [copyId]: { ...record, createdAt: Date.now() } } });
}
export function updateGameCopy(copyId: string, selection: GameSkinSelection) {
  const existing = state.copies[copyId];
  if (!existing) return;
  setState({ ...state, copies: { ...state.copies, [copyId]: { ...existing, ...selection } } });
}
export function startAgentEdit(copyId: string, edit: Pick<GameAgentEdit, 'prompt' | 'kind'>) {
  setState({ ...state, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, startedAt: Date.now() } } });
}
export function finishAgentEdit(copyId: string, mock = false) {
  const edit = state.agentEdits[copyId];
  if (!edit || edit.finishedAt) return;
  setState({ ...state, agentEdits: { ...state.agentEdits, [copyId]: { ...edit, finishedAt: Date.now(), ...(mock ? { mock: true } : {}) } } });
}
export function clearAgentEdit(copyId: string) {
  if (!state.agentEdits[copyId]) return;
  const { [copyId]: _removed, ...rest } = state.agentEdits;
  setState({ ...state, agentEdits: rest });
}

/** Test seam. */
export function resetGameSkinsForTest(templates?: GameSkinTemplate[]) {
  catalog = templates ? { status: 'ready', source: 'built-in', templates } : { status: 'idle', source: 'built-in', templates: [] };
  state = { selections: {}, copies: {}, agentEdits: {}, pendingMakeMine: null, mockSignedIn: false };
  emit();
}
