import type { GameCustomization, GameRemixSpec } from '../shared/game-contract.ts';

const validId = /^[a-zA-Z0-9_-]{1,80}$/;
const validAsset = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:png|webp|jpe?g)$/i;

function invalid(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

function imageBytes(value: string) {
  const data = /^data:image\/(?:jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(value)?.[1];
  if (!data || data.length > 4 * 1024 * 1024) invalid('Invalid remix image');
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      !bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) &&
      !(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')) invalid('Invalid remix image format');
  return bytes;
}

export function remixSelectionInput(raw: unknown): GameCustomization {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !['skinId', 'params', 'images'].includes(key))) invalid('Invalid template customization');
  const { skinId, params, images } = raw as Record<string, unknown>;
  if (skinId !== undefined && (typeof skinId !== 'string' || !validId.test(skinId))) invalid('Invalid remix skin');
  for (const [kind, value] of Object.entries({ params, images })) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 40) invalid('Invalid remix ' + kind);
    for (const [id, item] of Object.entries(value)) {
      if (!validId.test(id) || ['__proto__', 'prototype', 'constructor'].includes(id)) invalid('Invalid remix field');
      if (kind === 'params' ? typeof item !== 'number' || !Number.isFinite(item) : typeof item !== 'string') invalid('Invalid remix value');
    }
  }
  return {
    ...(skinId ? { skinId: skinId as string } : {}),
    ...(params ? { params: Object.fromEntries(Object.entries(params as Record<string, number>).sort(([a], [b]) => a.localeCompare(b))) } : {}),
    ...(images ? { images: Object.fromEntries(Object.entries(images as Record<string, string>).sort(([a], [b]) => a.localeCompare(b))) } : {}),
  };
}

/** Compile the confirmed selection into ordinary game files, shared by play, export and the Agent. */
export async function applyRemixSelection(spec: GameRemixSpec | undefined, options: GameCustomization, files: {
  read(path: string): Promise<Buffer>;
  write(path: string, bytes: Buffer): Promise<void>;
}) {
  if (!options.skinId && !options.params && !options.images) return;
  if (!spec) invalid('This template does not declare remix settings');
  const skin = spec.skins.find(item => item.id === (options.skinId ?? spec.skins[0]?.id));
  if (!skin) invalid('This template does not declare that skin');
  const query = new URLSearchParams();
  if (skin !== spec.skins[0]) query.set('skin', skin.id);
  for (const [key, value] of Object.entries(options.params ?? {})) {
    const param = spec.params.find(item => item.id === key);
    if (!param || value < param.min || value > param.max) invalid('Invalid value for remix parameter ' + key);
    query.set(key, String(value));
  }
  for (const [name, value] of Object.entries(options.images ?? {})) {
    const hero = name === spec.heroAsset;
    const part = spec.themeAi?.parts.find(item => item.asset === name);
    const originalFile = hero ? spec.skins[0]?.hero ?? part?.file : part?.file;
    if (!originalFile || !validAsset.test(originalFile)) invalid('Unknown remix artwork ' + name);
    const selectedFile = skin === spec.skins[0] ? originalFile : (hero && skin.hero) || 'skins/' + skin.id + '/' + originalFile;
    if (!validAsset.test(selectedFile)) invalid('Invalid skin artwork path');
    let bytes: Buffer;
    if (value.startsWith('data:')) bytes = imageBytes(value);
    else {
      if (!hero || !validAsset.test(value) || !spec.skins.some(item => item.hero === value || item.heroes?.some(option => option.src === value))) invalid('Unknown hero image');
      bytes = await files.read(value);
    }
    await files.write(selectedFile, bytes);
  }
  if (query.size) {
    const entry = (await files.read('index.html')).toString('utf8');
    // Keep the package playable without any Studio bridge. Known templates can also read the defaults
    // in an opaque iframe where the browser disallows history.replaceState.
    const bootstrap = `<script>(function(){const u=new URL(location.href);for(const [k,v] of new URLSearchParams(${JSON.stringify(query.toString())}))if(!u.searchParams.has(k))u.searchParams.set(k,v);window.OG_REMIX_SEARCH=u.search;try{history.replaceState(history.state,"",u.href)}catch{}})();</script>`;
    const source = entry.replace(/new URLSearchParams\(\s*(?:window\.)?location\.search\s*\)/g, 'new URLSearchParams(window.OG_REMIX_SEARCH || location.search)');
    const head = /<head(?:\s[^>]*)?>/i.exec(source);
    const offset = head ? head.index + head[0].length : /^\s*<!doctype[^>]*>/i.exec(source)?.[0].length ?? 0;
    await files.write('index.html', Buffer.from(source.slice(0, offset) + bootstrap + source.slice(offset)));
  }
}
