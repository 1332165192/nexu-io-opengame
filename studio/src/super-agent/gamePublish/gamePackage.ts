/**
 * Builds real packages in the browser from the game's own files:
 *  - prefers `/motion-api/games/:id/export` for platform zips so workspace library assets
 *    (`/motion-api/assets/.../media`) and Studio play URLs are rewritten into `_shared-assets/...`
 *    and bundled cleanly;
 *  - falls back to `/files` + `/play/:path` or `/play/index.html` inlining when `/export` is
 *    unavailable (404/405/501), never silently falling back on 413 or server export errors;
 *  - wraps TapTap H5 zips inside one top-level folder (TapTap rejects index.html at the root);
 *  - splits inline scripts into files for Xiaohongshu;
 *  - builds playable ads per network (store button rewritten to the network CTA, network files added).
 * Every check result is measured on the file the user downloads.
 */
import { parse, type Literal, type Node } from 'acorn';
import {
  buildOpenPaaSAdsConfig,
  buildOpenPaaSBridgeScript,
  injectOpenPaaSBridgeHtml,
  OPENPAAS_ADS_CONFIG_FILE,
  OPENPAAS_BRIDGE_SCRIPT_FILE,
  type OpenPaaSExportUnits,
} from '../../../../shared/game-sdk/openpaas-bridge';
import {
  classifyOpenPaaSRuntime3Port,
  countConfiguredOpenPaaSUnits,
  inspectOpenPaaSMainJs,
  inspectOpenPaaSPortGraph,
  isModuleScriptForPath,
  OPENPAAS_IGNORED_ENTRY_RE,
  OPENPAAS_PORT_PREFIX_RE,
  openPaaSRuntime3Check,
  parseOpenPaaSSmokePassed,
  restoreOpenPaaSVfsRequires,
  type OpenPaaSMainJsInspection,
  type OpenPaaSRuntime3Status,
} from '../../../../shared/game-sdk/openpaas-port';
import type { GameAdPlacement } from '../../../../shared/game-sdk/schema';
import { hasExecutableBridgeScript } from '../../../../packages/opengame-sdk/src/bridges/common';

export {
  classifyOpenPaaSRuntime3Port,
  inspectOpenPaaSMainJs,
  type OpenPaaSMainJsInspection,
  type OpenPaaSRuntime3Status,
};
import {
  buildPlaygamaBridgeConfig,
  buildPlaygamaOpenGameBridgeScript,
  findNonAsciiPlaygamaPaths,
  findPlaygamaExternalHosts,
  hasOrderedPlaygamaBridgeScripts,
  hasPlaygamaAdHooks,
  injectPlaygamaBridgeHtml,
  isValidJsonObject,
  resolvePlaygamaInterstitialDelay,
  stripPlaygamaExternalSocialMeta,
  PLAYGAMA_ADAPTER_SCRIPT_FILE,
  PLAYGAMA_BRIDGE_CONFIG_FILE,
  PLAYGAMA_MAX_ARCHIVE_MB,
} from '../../../../shared/game-sdk/playgama-bridge';
import { playableNetwork, type PlayableNetwork } from './playableNetworks';
import {
  buildCrazyGamesPackageFromLoaded,
  CRAZYGAMES_INITIAL_LIMIT_MB,
  CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB,
  CRAZYGAMES_TOTAL_LIMIT_MB,
} from './crazygamesPackage';

export type GamePackageTarget = 'itch' | 'douyin' | 'xiaohongshu' | 'taptap' | 'taptap-store' | 'playgama' | 'crazygames' | 'openpaas' | 'playable';

export interface GamePackageCheck {
  /** English source key. */
  label: string;
  /** English source key, translated with `vars`. */
  value: string;
  vars?: Record<string, string | number>;
  /** Actionable recovery hint shown when this check fails (English source key). */
  fix?: string;
  fixVars?: Record<string, string | number>;
  tone: 'ok' | 'warn' | 'fail';
  /** Shown under a ready package as something the user must act on when uploading (failures are always shown). */
  notice?: boolean;
}

export interface GamePackageResult {
  fileName: string;
  bytes: number;
  limitBytes?: number;
  checks: GamePackageCheck[];
  blob: Blob;
}

export interface LoadedGameHtml {
  html: string;
  /** Local files that were inlined. */
  inlined: number;
  /** Local references that could not be read. */
  missing: string[];
}

// ---- Zip (store, no compression) ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Zip archive with stored (uncompressed) entries and UTF-8 names. */
export function zipStore(files: Array<{ name: string; data: Uint8Array | string }>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entries = files.map(file => {
    const name = encoder.encode(file.name);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    return { name, data, crc: crc32(data) };
  });
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const entry of entries) {
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, entry.crc, true);
    local.setUint32(18, entry.data.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, entry.name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), entry.name, entry.data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, entry.crc, true);
    dir.setUint32(20, entry.data.length, true);
    dir.setUint32(24, entry.data.length, true);
    dir.setUint16(28, entry.name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), entry.name);
    offset += 30 + entry.name.length + entry.data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((sum, part) => sum + part.length, 0)));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const ALREADY_COMPRESSED_EXT = /\.(?:png|jpe?g|webp|gif|avif|mp3|ogg|m4a|aac|mp4|webm|woff2|zip|gz|br)$/i;
const DEFLATE_MIN_BYTES = 128;

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    void writer.write(copy).then(() => writer.close(), () => {});
    const chunks: Uint8Array[] = [];
    const reader = stream.readable.getReader();
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return out;
  } catch {
    return null;
  }
}

async function decompressStream(bytes: Uint8Array, format: 'deflate-raw' | 'gzip'): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error(`Cannot decompress ${format} stream (DecompressionStream unavailable)`);
  }
  const stream = new DecompressionStream(format);
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  let writeError: unknown;
  const writePromise = writer.write(copy).then(() => writer.close()).catch(err => {
    writeError = err;
  });
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  if (writeError !== undefined) throw writeError;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  return decompressStream(bytes, 'deflate-raw');
}

/**
 * Reads a standard (non-ZIP64) ZIP archive containing stored (method 0) or Deflate (method 8)
 * entries via its End of Central Directory and Central Directory headers, verifying CRC-32 and
 * rejecting path-traversal entry names.
 */
export async function unzipArchive(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (bytes.byteLength < 22) throw new Error('Invalid ZIP archive: file is truncated');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minEocd; pos -= 1) {
    if (view.getUint32(pos, true) !== 0x06054b50) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === bytes.byteLength) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP archive: missing end-of-central-directory record');

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdStartDisk = view.getUint16(eocdOffset + 6, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (diskNumber !== 0 || cdStartDisk !== 0) {
    throw new Error('Invalid ZIP archive: multi-disk archives are not supported');
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Invalid ZIP archive: ZIP64 archives are not supported');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory exceeds archive bounds');
  }

  const decoder = new TextDecoder('utf-8');
  const files = new Map<string, Uint8Array>();
  let cdPos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cdPos + 46 > cdEnd || view.getUint32(cdPos, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: malformed central directory entry');
    }
    const flags = view.getUint16(cdPos + 8, true);
    if (flags & 0x0001) throw new Error('Invalid ZIP archive: encrypted entries are not supported');
    const method = view.getUint16(cdPos + 10, true);
    const expectedCrc = view.getUint32(cdPos + 16, true);
    const compSize = view.getUint32(cdPos + 20, true);
    const uncompSize = view.getUint32(cdPos + 24, true);
    const nameLen = view.getUint16(cdPos + 28, true);
    const extraLen = view.getUint16(cdPos + 30, true);
    const commentLen = view.getUint16(cdPos + 32, true);
    const localOffset = view.getUint32(cdPos + 42, true);
    const nextCdPos = cdPos + 46 + nameLen + extraLen + commentLen;
    if (nextCdPos > cdEnd) throw new Error('Invalid ZIP archive: central directory entry exceeds bounds');

    const rawName = decoder.decode(bytes.subarray(cdPos + 46, cdPos + 46 + nameLen));
    cdPos = nextCdPos;
    if (rawName.includes('\0')) throw new Error(`Invalid ZIP archive: unsafe entry name "${rawName}"`);
    const normalized = rawName.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
    if (!normalized || normalized.endsWith('/')) continue;
    if (normalized.split('/').some(seg => !seg || seg === '.' || seg === '..')) {
      throw new Error(`Invalid ZIP archive: unsafe entry path "${rawName}"`);
    }

    if (localOffset + 30 > cdOffset || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP archive: missing local file header for "${normalized}"`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Invalid ZIP archive: entry data out of bounds for "${normalized}"`);
    }
    const compressed = bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === 0) {
      data = compressed.slice();
    } else if (method === 8) {
      data = await inflateRaw(compressed);
    } else {
      throw new Error(`Invalid ZIP archive: unsupported compression method ${method} for "${normalized}"`);
    }
    if (data.byteLength !== uncompSize) {
      throw new Error(`Invalid ZIP archive: size mismatch for "${normalized}"`);
    }
    if (crc32(data) !== expectedCrc) {
      throw new Error(`Invalid ZIP archive: CRC mismatch for "${normalized}"`);
    }
    files.set(normalized, data);
  }
  return files;
}

/** Zip archive using Deflate (method 8) when CompressionStream is available and shrinks the file, falling back to store (method 0). */
export async function zipDeflate(files: Array<{ name: string; data: Uint8Array | string }>): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  const prepared: Array<{ name: Uint8Array; method: number; crc: number; compressed: Uint8Array; rawSize: number }> = [];
  for (const file of files) {
    const name = encoder.encode(file.name);
    const raw = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const crc = crc32(raw);
    let method = 0;
    let payload = raw;
    if (!ALREADY_COMPRESSED_EXT.test(file.name) && raw.byteLength > DEFLATE_MIN_BYTES) {
      const deflated = await deflateRaw(raw);
      if (deflated && deflated.byteLength < raw.byteLength) {
        method = 8;
        payload = deflated;
      }
    }
    prepared.push({ name, method, crc, compressed: payload, rawSize: raw.byteLength });
  }
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const entry of prepared) {
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, entry.method, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, entry.crc, true);
    local.setUint32(18, entry.compressed.byteLength, true);
    local.setUint32(22, entry.rawSize, true);
    local.setUint16(26, entry.name.byteLength, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), entry.name, entry.compressed);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, entry.method, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, entry.crc, true);
    dir.setUint32(20, entry.compressed.byteLength, true);
    dir.setUint32(24, entry.rawSize, true);
    dir.setUint16(28, entry.name.byteLength, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), entry.name);
    offset += 30 + entry.name.byteLength + entry.compressed.byteLength;
  }
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, prepared.length, true);
  end.setUint16(10, prepared.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((sum, part) => sum + part.byteLength, 0)));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

// ---- Reading the game ----

const ASSET_REF = /(["'`(])((?:\.{1,2}\/)*[\w\-.]+(?:\/[\w\-.]+)*\.(?:png|jpe?g|gif|webp|avif|svg|mp3|ogg|wav|m4a|json|woff2?|ttf|otf|glb|gltf)(?:\?[^"'`()\s]*)?)(["'`)])/gi;
const MODULE_DATA_PREFIX = 'data:text/javascript;base64,';

/** Parse syntax, not text: comments, strings, regexes and template text are not imports. */
function moduleReferences(source: string): Array<{ start: number; end: number; ref: string }> {
  let program: Node;
  // A file that is not JavaScript (or uses syntax acorn does not know) keeps its text; it has no imports to follow.
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return []; }
  const pending: Node[] = [program];
  const refs: Array<{ start: number; end: number; ref: string }> = [];
  while (pending.length) {
    const node = pending.pop()!;
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)) {
      const literal = (node as Node & { source?: Literal }).source;
      if (literal?.type === 'Literal' && typeof literal.value === 'string') refs.push({ start: literal.start, end: literal.end, ref: literal.value });
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return refs.sort((a, b) => b.start - a.start);
}

/** Where `import.meta.url` appears; `new URL('./x.png', import.meta.url)` also names a file next to the module. */
function importMetaUrlUses(source: string): Array<{ start: number; end: number; asset?: string }> {
  let program: Node;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return []; }
  type Loose = Node & { object?: Loose; meta?: { name?: string }; property?: { name?: string }; computed?: boolean; callee?: Loose & { name?: string }; arguments?: Loose[]; value?: unknown };
  const isMetaUrl = (node?: Loose) => node?.type === 'MemberExpression' && !node.computed && node.object?.type === 'MetaProperty'
    && node.object.meta?.name === 'import' && node.property?.name === 'url';
  const uses: Array<{ start: number; end: number; asset?: string }> = [];
  const pending: Loose[] = [program as Loose];
  while (pending.length) {
    const node = pending.pop()!;
    const [first, second] = node.arguments ?? [];
    if (node.type === 'NewExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'URL'
      && first?.type === 'Literal' && typeof first.value === 'string' && isMetaUrl(second) && node.arguments!.length === 2) {
      uses.push({ start: node.start, end: node.end, asset: first.value });
      continue;
    }
    if (isMetaUrl(node)) { uses.push({ start: node.start, end: node.end }); continue; }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Loose);
    }
  }
  return uses.sort((a, b) => b.start - a.start);
}

const JSON_MODULE_DATA_PREFIX = 'data:application/json;base64,';

function parseJsForScan(source: string): Node | null {
  try { return parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch {
    try { return parse(source, { ecmaVersion: 'latest', sourceType: 'script' }); } catch { return null; }
  }
}

function isDownloadTargetAssignment(node: Node): boolean {
  if (node.type !== 'AssignmentExpression') return false;
  const left = (node as Node & { left?: Node }).left;
  if (!left || left.type !== 'MemberExpression') return false;
  const mem = left as Node & { computed?: boolean; property?: Node };
  if (!mem.computed && mem.property?.type === 'Identifier') {
    return (mem.property as Node & { name?: string }).name === 'download';
  }
  if (mem.computed && mem.property?.type === 'Literal') {
    return (mem.property as Literal).value === 'download';
  }
  return false;
}

function isDownloadSetAttribute(node: Node): boolean {
  if (node.type !== 'CallExpression') return false;
  const call = node as Node & { callee?: Node; arguments?: Node[] };
  const callee = call.callee;
  if (!callee || callee.type !== 'MemberExpression') return false;
  const mem = callee as Node & { computed?: boolean; property?: Node };
  const isSetAttr = (!mem.computed && mem.property?.type === 'Identifier' && (mem.property as Node & { name?: string }).name === 'setAttribute')
    || (mem.computed && mem.property?.type === 'Literal' && (mem.property as Literal).value === 'setAttribute');
  if (!isSetAttr || !call.arguments || call.arguments.length < 2) return false;
  const first = call.arguments[0];
  const value = first.type === 'Literal' ? (first as Literal).value : undefined;
  return typeof value === 'string' && value.toLowerCase() === 'download';
}

/**
 * Where asset-candidate string and template text sit in JS, ignoring comments and DOM download
 * filename assignments (e.g. `link.download = 'card.png'`).
 */
function stringRanges(source: string): Array<[number, number]> | null {
  const program = parseJsForScan(source);
  if (!program) return null;
  const ranges: Array<[number, number]> = [];
  const pending: Node[] = [program];
  while (pending.length) {
    const node = pending.pop()!;
    if ((node.type === 'Literal' && typeof (node as Literal).value === 'string') || node.type === 'TemplateElement') {
      ranges.push([node.start, node.end]);
    }
    if (isDownloadTargetAssignment(node)) {
      const left = (node as Node & { left?: Node }).left;
      if (left) pending.push(left);
      continue;
    }
    if (isDownloadSetAttribute(node)) {
      const call = node as Node & { callee?: Node; arguments?: Node[] };
      if (call.callee) pending.push(call.callee);
      if (call.arguments) {
        for (let i = 0; i < call.arguments.length; i += 1) {
          if (i !== 1) pending.push(call.arguments[i]);
        }
      }
      continue;
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return ranges;
}

function encodeModule(source: string, id: string, json = false): string {
  // Distinct source URLs remain distinct modules even when their contents are identical.
  return (json ? JSON_MODULE_DATA_PREFIX : MODULE_DATA_PREFIX) + bytesToBase64(new TextEncoder().encode(source)) + `#${encodeURIComponent(id)}`;
}

function isJsonModuleUri(uri: string) { return uri.startsWith(JSON_MODULE_DATA_PREFIX); }

function decodeModule(uri: string): string {
  const prefix = isJsonModuleUri(uri) ? JSON_MODULE_DATA_PREFIX : MODULE_DATA_PREFIX;
  return new TextDecoder().decode(Uint8Array.from(atob(uri.slice(prefix.length).split('#')[0]), char => char.charCodeAt(0)));
}

/** Keep playable rewrites/checks aware of code that now lives inside data URLs. */
function mapEmbeddedModules(html: string, transform: (source: string) => string): string {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attrs: string, content: string) => {
    if (!/\bdata-game-package-modules(?:\s|=|$)/.test(attrs)) return tag;
    const map = JSON.parse(content) as { imports: Record<string, string> };
    for (const [id, uri] of Object.entries(map.imports)) if (!isJsonModuleUri(uri)) map.imports[id] = encodeModule(transform(decodeModule(uri)), id);
    return `<script${attrs}>${JSON.stringify(map)}</script>`;
  });
}

const EXCLUDED_GAME_PATH = /^(?:publish|trailer|design|wechat-minigame|openpaas-minigame|assets\/playtests|assets-raw)(?:\/|$)|^game\.json$/i;
interface LoadedOpenPaaSPort {
  files: Map<string, Uint8Array>;
  missing: string[];
  smokePassed: boolean;
}

async function loadOpenPaaSPortDirectory(gameId: string, fetchImpl: typeof fetch): Promise<LoadedOpenPaaSPort | null> {
  const listRes = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/files`, { cache: 'no-store' }).catch(() => null);
  if (!listRes?.ok) return null;
  let payload: unknown;
  try { payload = await listRes.json(); } catch { return null; }
  const listed = (payload as { files?: unknown })?.files;
  if (!Array.isArray(listed)) return null;

  const targets: Array<{ full: string; rel: string }> = [];
  for (const item of listed) {
    const full = typeof item === 'object' && item && typeof (item as { path?: unknown }).path === 'string'
      ? (item as { path: string }).path
      : '';
    const match = OPENPAAS_PORT_PREFIX_RE.exec(full);
    if (!match) continue;
    const rel = match[1].replace(/^\/+/, '');
    if (!rel || rel.split('/').includes('..')) continue;
    const lower = rel.toLowerCase();
    if (lower === 'port-report.json') {
      targets.push({ full, rel: 'port-report.json' });
      continue;
    }
    if (OPENPAAS_IGNORED_ENTRY_RE.test(rel)) continue;
    if (lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) continue;
    targets.push({ full, rel });
  }
  // Require a root `main.js` inside `openpaas-minigame/` so stale reports or leftover assets
  // cannot shadow a valid dual-runtime root `main.js`.
  if (!targets.some(item => item.rel === 'main.js')) return null;

  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const files = new Map<string, Uint8Array>();
  const missing: string[] = [];
  const CONCURRENCY = 16;
  let cursor = 0;

  const worker = async () => {
    while (cursor < targets.length) {
      const next = targets[cursor++];
      try {
        const res = await fetchImpl(`${base}${encodeGameRelPath(next.full)}`, { cache: 'no-store' });
        if (!res.ok) { missing.push(next.full); continue; }
        files.set(next.rel, new Uint8Array(await res.arrayBuffer()));
      } catch {
        missing.push(next.full);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()));

  const decoder = new TextDecoder('utf-8');
  const reportBytes = files.get('port-report.json');
  for (const rel of [...files.keys()]) {
    if (OPENPAAS_IGNORED_ENTRY_RE.test(rel)) files.delete(rel);
  }
  const smokePassed = parseOpenPaaSSmokePassed(reportBytes, files, decoder);
  return { files, missing, smokePassed };
}

const PART_FILE_RE = /^(.*)\.part(\d+)$/;
const CHUNK_MAP_RE = /\bvar\s+MAP\s*=\s*(\{[^;\n]*\})\s*;/;

function parseChunkMap(html: string): Record<string, string[]> {
  const match = CHUNK_MAP_RE.exec(html);
  if (!match) return {};
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(value) && value.every(item => typeof item === 'string')) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function clearChunkMapInHtml(html: string): string {
  return html.replace(CHUNK_MAP_RE, 'var MAP={};');
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

/** Reassembles split `.part0` / `.part1` template files back into their real file paths. */
export function reassemblePartFiles(entries: Map<string, Uint8Array>): number {
  const groups = new Map<string, Array<{ index: number; key: string; bytes: Uint8Array }>>();
  for (const [key, bytes] of entries) {
    const match = PART_FILE_RE.exec(key);
    if (!match) continue;
    const base = match[1];
    const index = Number(match[2]);
    const list = groups.get(base) ?? [];
    list.push({ index, key, bytes });
    groups.set(base, list);
  }
  let reassembled = 0;
  for (const [base, parts] of groups) {
    parts.sort((a, b) => a.index - b.index);
    entries.set(base, concatBytes(parts.map(part => part.bytes)));
    for (const part of parts) entries.delete(part.key);
    reassembled += 1;
  }
  if (reassembled > 0 && entries.has('index.html')) {
    const html = new TextDecoder('utf-8').decode(entries.get('index.html')!);
    entries.set('index.html', new TextEncoder().encode(clearChunkMapInHtml(html)));
  }
  return reassembled;
}

function encodeGameRelPath(relative: string): string {
  return relative.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

function isLocal(ref: string | null): ref is string {
  return Boolean(ref) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref!);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Reads the game's index.html and inlines the local files it references (including stitched `.partN` chunks). */
export async function loadGameHtml(gameId: string, fetchImpl: typeof fetch = fetch): Promise<LoadedGameHtml> {
  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const res = await fetchImpl(`${base}index.html`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not read the game (${res.status})`);
  const source = await res.text();
  const chunkMap = parseChunkMap(source);
  const pageUrl = new URL(`${base}index.html`, location.origin);
  const directoryUrl = new URL('.', pageUrl).href;
  const missing = new Set<string>();
  let inlined = 0;

  const isExcludedGameUrl = (targetUrl: URL): boolean => {
    if (!targetUrl.href.startsWith(directoryUrl)) return false;
    const rawRel = targetUrl.href.slice(directoryUrl.length).split('?')[0] ?? '';
    let decodedRel = rawRel;
    try { decodedRel = decodeURIComponent(rawRel); } catch { /* keep raw */ }
    const normalizedRel = decodedRel.replace(/\\/g, '/').replace(/^\/+/, '');
    return EXCLUDED_GAME_PATH.test(normalizedRel);
  };

  const readChunkedBytes = async (ref: string): Promise<{ bytes: Uint8Array; type: string } | 'excluded' | null> => {
    const normalized = ref.replace(/^\.\//, '');
    const parts = chunkMap[ref] ?? chunkMap[normalized] ?? chunkMap[`./${normalized}`];
    if (!parts?.length) return null;
    const dir = normalized.includes('/') ? normalized.slice(0, normalized.lastIndexOf('/') + 1) : '';
    const buffers: Uint8Array[] = [];
    for (const part of parts) {
      const partUrl = new URL(`${dir}${part}`, new URL(base, location.origin));
      if (!partUrl.href.startsWith(directoryUrl) || isExcludedGameUrl(partUrl)) return 'excluded';
      const partRes = await fetchImpl(partUrl.toString());
      if (!partRes.ok) return null;
      buffers.push(new Uint8Array(await partRes.arrayBuffer()));
    }
    const type = normalized.endsWith('.json')
      ? 'application/json'
      : normalized.endsWith('.svg')
        ? 'image/svg+xml'
        : normalized.endsWith('.mp3')
          ? 'audio/mpeg'
          : normalized.endsWith('.wav')
            ? 'audio/wav'
            : 'application/octet-stream';
    return { bytes: concatBytes(buffers), type };
  };

  const fileName = (url: URL) => url.href.startsWith(directoryUrl) ? url.href.slice(directoryUrl.length) : url.href;
  const reads = new Map<string, Promise<Response | null>>();
  const read = (url: URL) => {
    // Fragments do not participate in HTTP requests; queries do.
    const request = new URL(url);
    request.hash = '';
    let result = reads.get(request.href);
    if (!result) {
      result = (async () => {
        try {
          if (isExcludedGameUrl(request)) {
            missing.add(fileName(request));
            return null;
          }
          const chunked = await readChunkedBytes(fileName(request));
          if (chunked === 'excluded') {
            missing.add(fileName(request));
            return null;
          }
          let file: Response;
          if (chunked) {
            file = new Response(new Uint8Array(chunked.bytes), { headers: { 'content-type': chunked.type } });
          } else {
            const response = await fetchImpl(request.href);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            // Buffer once so modules and assets shared by multiple references can reuse the response.
            file = new Response(await response.arrayBuffer(), { headers: response.headers });
          }
          inlined += 1;
          return file;
        } catch {
          missing.add(fileName(request));
          return null;
        }
      })();
      reads.set(request.href, result);
    }
    return result;
  };
  const readText = async (ref: string) => (await read(new URL(ref, pageUrl)))?.clone().text() ?? null;
  const readDataUri = async (ref: string) => {
    const file = (await read(new URL(ref, pageUrl)))?.clone();
    if (!file) return null;
    const type = file.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    return `data:${type};base64,${bytesToBase64(new Uint8Array(await file.arrayBuffer()))}`;
  };
  const inlineAssets = async (text: string, context: 'module' | 'html' | 'text' = 'text') => {
    // Only string literals count in JavaScript; an unparseable file keeps the plain-text fallback.
    const ranges = context === 'module' ? stringRanges(text) : null;
    // Script bodies are handled before serialization, so their comments must not be scanned again.
    const scripts = context === 'html' ? [...text.matchAll(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi)].filter(script => {
      const type = /\btype\s*=\s*["']([^"']*)["']/i.exec(script[1])?.[1];
      return !type || /^(?:module|(?:text|application)\/javascript)$/i.test(type);
    }) : [];
    const matches = [...text.matchAll(ASSET_REF)].filter(match => (!ranges
      || ranges.some(([start, end]) => match.index! >= start - 1 && match.index! + match[0].length <= end + 1))
      && !(context === 'html' && /\bdownload\s*=\s*$/i.test(text.slice(Math.max(0, match.index! - 32), match.index!)))
      && !scripts.some(script => match.index! >= script.index! && match.index! < script.index! + script[0].length));
    for (const match of matches.reverse()) {
      const uri = await readDataUri(match[2]);
      if (uri) text = text.slice(0, match.index) + match[1] + uri + match[3] + text.slice(match.index! + match[0].length);
    }
    return text;
  };

  const doc = new DOMParser().parseFromString(source, 'text/html');
  // Reserve identities before walking dependencies so cycles and shared imports keep native ESM semantics.
  let prefix = '@openmotion/game-package/';
  while (source.includes(prefix)) prefix += '_';
  const modules = new Map<string, { id: string; source: string; json: boolean }>();
  // The game's own import maps decide what a specifier means before any file is read.
  const gameMaps = Array.from(doc.querySelectorAll('script[type="importmap"]')).flatMap(script => {
    try { return [JSON.parse(script.textContent || '{}') as { imports?: Record<string, string>; scopes?: Record<string, Record<string, string>> }]; } catch { return []; }
  });
  const mapKey = (key: string) => /^(?:\.{1,2}\/|\/)/.test(key) ? new URL(key, pageUrl).href : key;
  const lookup = (table: Record<string, string> | undefined, specifiers: string[]) => {
    if (!table) return null;
    let prefix: [number, string] | null = null;
    for (const [rawKey, target] of Object.entries(table)) {
      const key = mapKey(rawKey);
      for (const specifier of specifiers) {
        if (specifier === key) return target;
        if (key.endsWith('/') && specifier.startsWith(key) && (!prefix || key.length > prefix[0])) prefix = [key.length, target + specifier.slice(key.length)];
      }
    }
    return prefix?.[1] ?? null;
  };
  const resolveMapped = (ref: string, parent: URL) => {
    const specifiers = /^(?:\.{1,2}\/|\/)/.test(ref) ? [ref, new URL(ref, parent).href] : [ref];
    for (const map of gameMaps) {
      const scopes = Object.entries(map.scopes ?? {}).map(([scope, table]) => [new URL(scope, pageUrl).href, table] as const).sort((a, b) => b[0].length - a[0].length);
      for (const [scope, table] of scopes) if (parent.href.startsWith(scope)) { const target = lookup(table, specifiers); if (target != null) return target; }
      const target = lookup(map.imports, specifiers);
      if (target != null) return target;
    }
    return null;
  };
  const rewriteModule = async (text: string, parent: URL): Promise<string> => {
    for (const { start, end, ref } of moduleReferences(text)) {
      // Map first: a name such as '#logic' is only meaningful through the game's import map.
      const relative = isLocal(ref) && /^(?:\.{1,2}\/|\/)/.test(ref);
      const mapped = resolveMapped(ref, parent);
      // An unmapped bare name still resolves through the game's top-level imports at runtime.
      if (!relative && mapped == null) continue;
      // A mapped data: or remote target is already loadable as is; a local one is bundled like any module.
      const replacement = mapped != null && !isLocal(mapped) ? mapped : await addModule(new URL(mapped ?? ref, mapped != null ? pageUrl : parent));
      text = text.slice(0, start) + JSON.stringify(replacement) + text.slice(end);
    }
    // Keep import.meta.url a valid base that points where the file sat relative to the page.
    const metaUrl = `new URL(${JSON.stringify(fileName(parent))}, document.baseURI).href`;
    for (const { start, end, asset } of importMetaUrlUses(text)) {
      // A file named next to the module is read from the module's directory, not the page's.
      // Directories ('.', './levels/') only need a base; scripts are not resources to embed.
      const file = asset != null && isLocal(asset) && /[^/.]\.[a-z0-9]+(?:[?#].*)?$/i.test(asset) && !/\.m?js(?:[?#].*)?$/i.test(asset);
      const target = asset != null ? new URL(asset, parent) : null;
      const uri = file && target ? await readDataUri(target.href).then(data => data && data + target.hash) : null;
      const replacement = uri ? `new URL(${JSON.stringify(uri)})` : asset != null ? `new URL(${JSON.stringify(asset)}, ${metaUrl})` : `(${metaUrl})`;
      text = text.slice(0, start) + replacement + text.slice(end);
    }
    // Resource strings such as image.src load against the page, not the module file.
    return inlineAssets(text, 'module');
  };
  const addModule = async (url: URL): Promise<string> => {
    const existing = modules.get(url.href);
    if (existing) return existing.id;
    const module = { id: `${prefix}${modules.size + 1}`, source: '', json: /\.json$/i.test(url.pathname) };
    modules.set(url.href, module);
    const text = await readText(url.href);
    // Missing files still get an identity so failed exports remain structurally inspectable.
    module.source = text == null ? '' : module.json ? text : await rewriteModule(text, url);
    return module.id;
  };
  for (const script of Array.from(doc.querySelectorAll('script'))) {
    const src = script.getAttribute('src');
    const type = script.getAttribute('type')?.toLowerCase();
    if (type === 'module') {
      if (src && !isLocal(src)) continue;
      script.textContent = src
        ? `import ${JSON.stringify(await addModule(new URL(src, pageUrl)))};`
        : (await rewriteModule(script.textContent ?? '', pageUrl)).replace(/<\/script/gi, '<\\/script');
      script.removeAttribute('src');
      continue;
    }
    if (src && !isLocal(src)) continue;
    if (src && /(?:^|\/)mraid\.js(?:[?#].*)?$/i.test(src)) continue;
    if (!src && type && !/^(?:text|application)\/javascript$/.test(type)) continue;
    const text = src ? await readText(src) : script.textContent ?? '';
    if (text == null) continue;
    script.removeAttribute('src');
    script.textContent = (await inlineAssets(text, 'module')).replace(/<\/script/gi, '<\\/script');
  }
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    const href = link.getAttribute('href');
    if (!isLocal(href)) continue;
    const css = await readText(href);
    if (css == null) continue;
    const style = doc.createElement('style');
    style.textContent = css;
    link.replaceWith(style);
  }
  for (const element of Array.from(doc.querySelectorAll('img[src], audio[src], video[src], source[src], link[rel~="icon"][href]'))) {
    const attr = element.hasAttribute('src') ? 'src' : 'href';
    const ref = element.getAttribute(attr);
    if (!isLocal(ref)) continue;
    const uri = await readDataUri(ref);
    if (uri) element.setAttribute(attr, uri);
  }
  if (modules.size) {
    const map = doc.createElement('script');
    map.type = 'importmap';
    map.setAttribute('data-game-package-modules', '');
    map.textContent = JSON.stringify({ imports: Object.fromEntries([...modules.values()].map(module => [module.id, encodeModule(module.source, module.id, module.json)])) });
    // Import maps must precede every module entry, including entries in <head>.
    doc.head.prepend(map);
  }
  const html = await inlineAssets(`<!DOCTYPE html>\n${doc.documentElement.outerHTML}`, 'html');
  return { html, inlined, missing: [...missing] };
}

export interface LoadedGameDirectory {
  files: Map<string, Uint8Array>;
  html: string;
  fileCount: number;
  missing: string[];
}

const OFFLINE_EXPORT_HELPER_SIGNATURES: Record<string, readonly string[]> = {
  'serve.mjs': ["import http from 'node:http';", "console.log('Game server running at ' + url);"],
  'start-mac.command': ['#!/bin/bash', 'node serve.mjs --open', 'python3 -m http.server 8765'],
  'start-windows.bat': ['@echo off', 'node serve.mjs --open', 'py -m http.server 8765'],
  'play-readme.txt': ['Play this game locally\n======================\nBrowsers block ES modules', 'double-click Start-Mac.command'],
};

const STUDIO_TEXT_FILE_RE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest)$/i;
const JS_TEXT_FILE_RE = /\.(?:m?js|cjs)$/i;
const UNRESOLVED_STUDIO_URL_RE = /(?<![A-Za-z0-9._:/-])(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/(?:motion-api|api)\/(?:assets\/(?:[A-Za-z0-9_-]+|\$\{[^}]+\})\/versions\/(?:[A-Za-z0-9_-]+|\$\{[^}]+\})\/(?:file|media)(?:\?(?:\$\{[^}]+\}|[^"'`\s)\\<>])*)?|games\/(?:[^/"'`\s)\\<>]+)\/play\/(?:\$\{[^}]+\}|[^"'`\s)\\<>])+)/g;

/**
 * Parses JS (as ES module, falling back to classic script) to find string/template literal ranges
 * plus comment ranges so unresolved-URL checks catch interpolated template URLs while ignoring comments.
 */
function jsLiteralAndCommentRanges(source: string): { literals: Array<[number, number]>; comments: Array<[number, number]> } | null {
  const comments: Array<[number, number]> = [];
  const parseWith = (sourceType: 'module' | 'script') => {
    comments.length = 0;
    return parse(source, {
      ecmaVersion: 'latest',
      sourceType,
      onComment: (_isBlock, _text, start, end) => { comments.push([start, end]); },
    });
  };
  let program: Node;
  try { program = parseWith('module'); } catch {
    try { program = parseWith('script'); } catch { return null; }
  }
  const literals: Array<[number, number]> = [];
  const pending: Node[] = [program];
  while (pending.length) {
    const node = pending.pop()!;
    if ((node.type === 'Literal' && typeof (node as Literal).value === 'string') || node.type === 'TemplateLiteral') {
      literals.push([node.start, node.end]);
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return { literals, comments };
}

/**
 * Scans packaged text files for Studio-local URLs (`/motion-api/assets/.../media`,
 * `/api/assets/.../media`, `/motion-api/games/.../play/...`) that would fail after upload.
 */
export function findUnresolvedStudioUrls(entries: Iterable<{ name: string; data: Uint8Array | string }>): string[] {
  const decoder = new TextDecoder('utf-8');
  const found = new Set<string>();
  for (const entry of entries) {
    if (!STUDIO_TEXT_FILE_RE.test(entry.name)) continue;
    const text = typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data);
    UNRESOLVED_STUDIO_URL_RE.lastIndex = 0;
    const matches = [...text.matchAll(UNRESOLVED_STUDIO_URL_RE)];
    if (!matches.length) continue;
    const parsed = JS_TEXT_FILE_RE.test(entry.name) ? jsLiteralAndCommentRanges(text) : null;
    for (const match of matches) {
      const start = match.index!;
      const end = start + match[0].length;
      if (parsed) {
        const inLiteral = parsed.literals.some(([s, e]) => start >= s && end <= e);
        const inComment = parsed.comments.some(([s, e]) => start < e && end > s);
        if (!inLiteral || inComment) continue;
      }
      found.add(match[0]);
    }
  }
  return [...found];
}

interface VfsPackManifest {
  packs: Array<[name: string, bytes: number, compressed: number, tier: number]>;
  dirs: string[];
  entries: Array<[dirIdx: number, fileName: string, packIdx: number, offset: number, length: number, mimeIdx: number]>;
}

export interface VfsPackedEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Reads entries packed inside `_om_packs/p*.ompack` (generated by `/export` when a game has >40 files)
 * using `_om_packs/vfs.js`. Validates manifest structure, referenced packs, and entry slices rather than
 * silently swallowing manifest mismatches.
 */
export async function readVfsPackedEntries(
  files: ReadonlyMap<string, Uint8Array>,
  filter?: (relPath: string) => boolean,
): Promise<VfsPackedEntry[]> {
  const vfsBytes = files.get('_om_packs/vfs.js');
  if (!vfsBytes) return [];
  const decoder = new TextDecoder('utf-8');
  const vfsSource = decoder.decode(vfsBytes);
  const manifestMatch = /\bvar V=(\{[\s\S]*?\});\s*\n?\s*var P=V\.packs\b/.exec(vfsSource);
  if (!manifestMatch) {
    throw new Error('Malformed VFS manifest in _om_packs/vfs.js');
  }
  let manifest: VfsPackManifest;
  try {
    manifest = JSON.parse(manifestMatch[1]) as VfsPackManifest;
  } catch (error) {
    throw new Error(`Invalid VFS manifest JSON in _om_packs/vfs.js: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Array.isArray(manifest?.packs) || !Array.isArray(manifest?.dirs) || !Array.isArray(manifest?.entries)) {
    throw new Error('Invalid VFS manifest structure in _om_packs/vfs.js');
  }

  const wantedEntries: Array<{ name: string; packIdx: number; offset: number; length: number }> = [];
  const neededPacks = new Set<number>();
  for (const entry of manifest.entries) {
    if (!Array.isArray(entry) || entry.length < 5) {
      throw new Error('Invalid VFS manifest entry tuple in _om_packs/vfs.js');
    }
    const [dirIdx, fileName, packIdx, offset, length] = entry;
    if (
      typeof dirIdx !== 'number'
      || !Number.isInteger(dirIdx)
      || dirIdx < 0
      || dirIdx >= manifest.dirs.length
      || typeof fileName !== 'string'
      || !fileName
      || typeof packIdx !== 'number'
      || !Number.isInteger(packIdx)
      || packIdx < 0
      || packIdx >= manifest.packs.length
      || typeof offset !== 'number'
      || typeof length !== 'number'
      || offset < 0
      || length < 0
    ) {
      throw new Error(`Invalid VFS entry metadata for ${String(fileName)}`);
    }
    const dir = manifest.dirs[dirIdx];
    const relPath = dir ? `${dir}/${fileName}` : fileName;
    if (filter && !filter(relPath)) continue;
    wantedEntries.push({ name: relPath, packIdx, offset, length });
    neededPacks.add(packIdx);
  }
  if (!wantedEntries.length) return [];

  const decodedPacks = new Map<number, Uint8Array>();
  for (const packIdx of neededPacks) {
    const packMeta = manifest.packs[packIdx];
    if (!Array.isArray(packMeta) || typeof packMeta[0] !== 'string' || !packMeta[0]) {
      throw new Error(`Invalid VFS pack metadata at index ${packIdx}`);
    }
    const [packName, , compressed] = packMeta;
    const rawPack = files.get(`_om_packs/${packName}`);
    if (!rawPack) {
      throw new Error(`Missing VFS pack _om_packs/${packName}`);
    }
    decodedPacks.set(packIdx, compressed ? await decompressStream(rawPack, 'gzip') : rawPack);
  }

  const out: VfsPackedEntry[] = [];
  for (const item of wantedEntries) {
    const pack = decodedPacks.get(item.packIdx)!;
    if (item.offset + item.length > pack.byteLength) {
      throw new Error(`VFS entry "${item.name}" exceeds pack ${item.packIdx} bounds`);
    }
    out.push({ name: item.name, data: pack.subarray(item.offset, item.offset + item.length) });
  }
  return out;
}

/**
 * Inspects text files packed inside `_om_packs/p*.ompack` (generated by `/export` when a game has
 * >40 files) so unresolved Studio asset/play URLs inside packed JSON/SVG/JS assets cannot bypass preflight.
 */
async function findUnresolvedStudioUrlsInVfsPacks(files: ReadonlyMap<string, Uint8Array>): Promise<string[]> {
  try {
    const scanEntries = await readVfsPackedEntries(files, relPath => STUDIO_TEXT_FILE_RE.test(relPath));
    return findUnresolvedStudioUrls(scanEntries);
  } catch (error) {
    // Fail loudly when actual `.ompack` payloads exist alongside an unreadable VFS manifest;
    // a stub `_om_packs/vfs.js` without pack blobs has no packed entries to scan.
    const hasPackFiles = [...files.keys()].some(name => name.startsWith('_om_packs/') && name.endsWith('.ompack'));
    if (hasPackFiles) throw error;
    return [];
  }
}

/** Thrown when `/motion-api/games/:id/export` rejects a bundle over Studio's 64 MiB export cap (HTTP 413). */
export class GameExportTooLargeError extends Error {
  readonly status = 413;
  readonly limitBytes = CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB * 1024 * 1024;
  constructor(message: string) {
    super(message);
    this.name = 'GameExportTooLargeError';
  }
}

async function readErrorMessage(res: Response): Promise<string | null> {
  try {
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('json')) return null;
    const payload = await res.json() as { error?: unknown };
    return typeof payload?.error === 'string' && payload.error.trim() ? payload.error.trim() : null;
  } catch {
    return null;
  }
}

async function listGameOwnedPaths(gameId: string, fetchImpl: typeof fetch): Promise<Set<string> | null> {
  const listRes = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/files`, { cache: 'no-store' }).catch(() => null);
  if (!listRes?.ok) return null;
  try {
    const payload = await listRes.json() as { files?: unknown };
    if (!Array.isArray(payload?.files)) return null;
    const owned = new Set<string>();
    for (const item of payload.files) {
      if (typeof item === 'object' && item && typeof (item as { path?: unknown }).path === 'string') {
        const normalized = (item as { path: string }).path.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
        if (normalized) owned.add(normalized.toLowerCase());
      }
    }
    return owned;
  } catch {
    return null;
  }
}

/**
 * Loads the self-contained game export via `/motion-api/games/:id/export`, where the server
 * resolves workspace library assets (`/motion-api/assets/.../media`) into `_shared-assets/...`
 * and rewrites same-project Studio play URLs into relative paths.
 *
 * - Strips export-injected offline-play helpers (`serve.mjs`, `Start-Mac.command`,
 *   `Start-Windows.bat`, `PLAY-README.txt`) unless the game itself owns a non-generated file at
 *   that path in `/files`.
 * - Returns `null` only when `/export` is genuinely absent (`405`/`501`, non-JSON/empty `404` from
 *   legacy mocks, or `404` `"Unknown game endpoint"`), so legacy mocks can fall back to
 *   `loadGameDirectory` / `loadGameHtml`.
 * - Throws on `413` (>64 MiB, or >`PLAYGAMA_MAX_ARCHIVE_MB` for Playgama), `GAME_NOT_FOUND` / server-side
 *   `ENOENT` `404`, and all other non-OK export responses so packaging never silently falls back to raw
 *   files with broken Studio URLs.
 */
export async function loadGameExport(
  gameId: string,
  fetchImpl: typeof fetch = fetch,
  options: { target?: GamePackageTarget; bundle?: 'default' | 'classic' | 'es2017' } = {},
): Promise<LoadedGameDirectory | null> {
  const isPlaygama = options.target === 'playgama';
  const params = new URLSearchParams();
  if (isPlaygama) params.set('target', 'playgama');
  if (options.bundle === 'classic' || options.bundle === 'es2017') params.set('bundle', options.bundle);
  const qs = params.toString();
  const query = qs ? `?${qs}` : '';
  const limitMb = isPlaygama ? PLAYGAMA_MAX_ARCHIVE_MB : 64;
  const res = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/export${query}`, { cache: 'no-store' });
  if (res.status === 405 || res.status === 501) return null;
  if (res.status === 404) {
    const detail = await readErrorMessage(res);
    if (!detail || /^unknown game endpoint$/i.test(detail)) return null;
    throw new Error(detail);
  }
  if (res.status === 413) {
    const detail = await readErrorMessage(res);
    throw new GameExportTooLargeError(detail
      ? `${detail}. Compress large images, audio, or 3D models first.`
      : `Game export exceeds ${limitMb} MiB limit. Compress large images, audio, or 3D models first.`);
  }
  if (!res.ok) {
    const detail = await readErrorMessage(res);
    throw new Error(detail || `Could not export the game (${res.status})`);
  }

  const archiveBytes = new Uint8Array(await res.arrayBuffer());
  const files = await unzipArchive(archiveBytes);
  const ownedPaths = await listGameOwnedPaths(gameId, fetchImpl);
  const decoder = new TextDecoder('utf-8');

  for (const rel of [...files.keys()]) {
    if (EXCLUDED_GAME_PATH.test(rel)) {
      files.delete(rel);
      continue;
    }
    const lower = rel.toLowerCase();
    const signatures = OFFLINE_EXPORT_HELPER_SIGNATURES[lower];
    if (!signatures) continue;
    const isGeneratedHelper = () => {
      const text = decoder.decode(files.get(rel)!);
      return signatures.every(sig => text.includes(sig));
    };
    if (ownedPaths !== null) {
      if (!ownedPaths.has(lower) || isGeneratedHelper()) files.delete(rel);
    } else if (isGeneratedHelper()) {
      files.delete(rel);
    }
  }

  if (!files.has('index.html')) {
    throw new Error('Game export is missing index.html');
  }

  // Keep VFS-packed games intact: their chunk map references entries packed inside `_om_packs/`.
  const hasVfs = files.has('_om_packs/vfs.js');
  if (!hasVfs) {
    reassemblePartFiles(files);
  }
  const missing = hasVfs ? await findUnresolvedStudioUrlsInVfsPacks(files) : [];
  const html = decoder.decode(files.get('index.html')!);
  return { files, html, fileCount: files.size, missing };
}

/**
 * Loads the complete playable directory via `/motion-api/games/:id/files` + `/play/:path`,
 * reassembling `.partN` chunks so multi-file Cocos / Three.js games package completely intact.
 * Returns `null` when the file-inventory endpoint is unavailable so callers can fall back to `loadGameHtml`.
 */
export async function loadGameDirectory(gameId: string, fetchImpl: typeof fetch = fetch): Promise<LoadedGameDirectory | null> {
  const listRes = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/files`, { cache: 'no-store' }).catch(() => null);
  if (!listRes?.ok) return null;
  let payload: unknown;
  try { payload = await listRes.json(); } catch { return null; }
  const listed = (payload as { files?: unknown })?.files;
  if (!Array.isArray(listed)) return null;
  const paths = listed
    .map(item => (typeof item === 'object' && item && typeof (item as { path?: unknown }).path === 'string' ? (item as { path: string }).path : ''))
    .filter(rel => Boolean(rel) && !EXCLUDED_GAME_PATH.test(rel));
  if (!paths.includes('index.html')) return null;

  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const files = new Map<string, Uint8Array>();
  const missing: string[] = [];
  const CONCURRENCY = 16;
  let cursor = 0;

  const worker = async () => {
    while (cursor < paths.length) {
      const rel = paths[cursor++];
      try {
        const res = await fetchImpl(`${base}${encodeGameRelPath(rel)}`, { cache: 'no-store' });
        if (!res.ok) { missing.push(rel); continue; }
        files.set(rel, new Uint8Array(await res.arrayBuffer()));
      } catch {
        missing.push(rel);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length) }, () => worker()));
  if (!files.has('index.html')) return null;

  reassemblePartFiles(files);
  const html = new TextDecoder('utf-8').decode(files.get('index.html')!);
  return { files, html, fileCount: files.size, missing };
}

// ---- Playable ads ----

export interface PlayableBuildInput {
  html: string;
  network: PlayableNetwork;
  ios?: string;
  android?: string;
  orientation?: 'portrait' | 'landscape';
  /** Text of the download button added when the game has no store button of its own. */
  buttonText: string;
}

export interface PlayableRewrite {
  html: string;
  /** openStore / window.open calls routed to the network CTA. */
  rewrites: number;
  injectedButton: boolean;
}

const MRAID_REQUIRED = new Set(['mraid', 'applovin', 'liftoff']);
const GOOGLE_EXIT_API = 'https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js';
const TIKTOK_PLAYABLE_SDK = 'https://sf16-muse-va.ibytedtos.com/obj/union-fe-nc-i18n/playable/sdk/playable-sdk.js';
const AD_CONTAINER_SCRIPT_RE = /^(?:\.{1,2}\/|\/)?(?:mraid\.js|exitapi\.js|playable-sdk\.js)$/i;

const PLAYABLE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.json': 'application/json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
};

function playableMimeType(relPath: string): string {
  const clean = relPath.split(/[?#]/)[0].toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? (PLAYABLE_MIME_BY_EXT[clean.slice(dot)] ?? 'application/octet-stream') : 'application/octet-stream';
}

function normalizePosixPath(raw: string): string | null {
  const parts = raw.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
      continue;
    }
    try { out.push(decodeURIComponent(part)); } catch { out.push(part); }
  }
  return out.join('/');
}

function resolveDirRelPath(fromFile: string, ref: string): string | null {
  const clean = ref.split(/[?#]/)[0].trim();
  if (!clean || !isLocal(clean)) return null;
  if (clean.startsWith('/')) {
    return normalizePosixPath(clean.replace(/^\/+/, ''));
  }
  const slash = fromFile.lastIndexOf('/');
  const baseDir = slash >= 0 ? fromFile.slice(0, slash + 1) : '';
  return normalizePosixPath(`${baseDir}${clean}`);
}

function splitUrlSuffix(ref: string): { pathPart: string; suffix: string } {
  const match = /^([^?#]*)([?#][\s\S]*)?$/.exec(ref.trim());
  return { pathPart: match?.[1] ?? ref, suffix: match?.[2] ?? '' };
}

function readTagAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = attrs.match(re);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
}

function replaceTagAttr(attrs: string, name: string, value: string): string {
  const re = new RegExp(`(\\b${name}\\s*=\\s*)(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  const escaped = value.replace(/"/g, '&quot;');
  return re.test(attrs) ? attrs.replace(re, `$1"${escaped}"`) : `${attrs} ${name}="${escaped}"`;
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));
}

function rewriteClassicStoreCalls(source: string): { code: string; rewrites: number } {
  let rewrites = 0;
  const code = source
    .replace(/\bfunction\s+openStore\s*\(/g, () => { rewrites += 1; return 'function __omGameOpenStore('; })
    .replace(/\bwindow\.open\s*\(/g, () => { rewrites += 1; return 'window.__omCta('; });
  return { code, rewrites };
}

function rewriteModuleStoreCalls(source: string): { code: string; rewrites: number } {
  let program: Node;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return { code: source, rewrites: 0 }; }
  let rewrites = 0;
  const bodies: Node[] = [];
  const pending: Node[] = [program];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'FunctionDeclaration' && (node as Node & { id?: { name: string } }).id?.name === 'openStore') {
      bodies.push((node as Node & { body: Node }).body);
      continue;
    }
    for (const value of Object.values(node)) {
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
      }
    }
  }
  // Keep the binding, export and async modifier intact for callers in other modules.
  for (const body of bodies.sort((a, b) => b.start - a.start)) {
    rewrites += 1;
    source = source.slice(0, body.start) + '{return window.__omCta();}' + source.slice(body.end);
  }
  const code = source.replace(/\bwindow\.open\s*\(/g, () => { rewrites += 1; return 'window.__omCta('; });
  return { code, rewrites };
}

function injectHtmlHead(html: string, headTags: string[]): string {
  if (!headTags.length) return html;
  const block = headTags.join('');
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, match => `${match}${block}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, match => `${match}<head>${block}</head>`);
  }
  return `${block}${html}`;
}

/** Routes the game's store button to the network CTA and adds the files the network asks for. */
export function rewritePlayableHtml(input: PlayableBuildInput & { externalRewrites?: number }): PlayableRewrite {
  const { network } = input;
  let rewrites = input.externalRewrites ?? 0;
  const rewriteCalls = (source: string) => {
    const res = rewriteClassicStoreCalls(source);
    rewrites += res.rewrites;
    return res.code;
  };
  const rewriteModuleCalls = (source: string) => {
    const res = rewriteModuleStoreCalls(source);
    rewrites += res.rewrites;
    return res.code;
  };
  let html = mapEmbeddedModules(input.html, rewriteModuleCalls)
    .split(/(<script\b[^>]*>[\s\S]*?<\/script\s*>)/gi)
    .map(fragment => {
      const script = /^<script\b([^>]*)>([\s\S]*?)<\/script\s*>$/i.exec(fragment);
      if (!script) return rewriteCalls(fragment);
      const [, attrs, content] = script;
      if (/\btype\s*=\s*["']module["']/i.test(attrs)) return `<script${attrs}>${rewriteModuleCalls(content)}</script>`;
      if (/\btype\s*=\s*["']importmap["']/i.test(attrs)) return fragment;
      return `<script${attrs}>${rewriteCalls(content)}</script>`;
    }).join('');

  const store = JSON.stringify({ ios: input.ios ?? '', android: input.android ?? '' }).replace(/</g, '\\u003c');
  const shim = `<script>(function(){var s=${store};window.__omStoreUrl=function(){return /android/i.test(navigator.userAgent)?(s.android||s.ios):(s.ios||s.android)};window.__omCta=function(){var url=window.__omStoreUrl();try{${network.ctaCode}}catch(e){}window.__omCtaCount=(window.__omCtaCount||0)+1;};window.openStore=function(){window.__omCta();};})();</script>`;
  if (!MRAID_REQUIRED.has(network.id)) {
    html = html.replace(/<script\b[^>]*\bsrc\s*=\s*["'][^"']*mraid\.js["'][^>]*>\s*<\/script\s*>/gi, '');
  }
  const headParts: string[] = [];
  if (MRAID_REQUIRED.has(network.id) && !/<script\b[^>]*\bsrc\s*=\s*["'][^"']*mraid\.js["']/i.test(html)) {
    headParts.push('<script src="mraid.js"></script>');
  }
  if (network.id === 'google') {
    if (!/<meta\b[^>]*\bname\s*=\s*["']ad\.orientation["']/i.test(html)) {
      headParts.push(`<meta name="ad.orientation" content="${input.orientation ?? 'portrait'}">`);
    }
    if (!html.includes(GOOGLE_EXIT_API)) {
      headParts.push(`<script type="text/javascript" src="${GOOGLE_EXIT_API}"></script>`);
    }
  }
  if (network.id === 'tiktok' && !/<script\b[^>]*\bsrc\s*=\s*["'][^"']*playable-sdk\.js["']/i.test(html)) {
    headParts.push(`<script type="text/javascript" src="${TIKTOK_PLAYABLE_SDK}"></script>`);
  }
  headParts.push(shim);
  html = injectHtmlHead(html, headParts);

  const injectedButton = rewrites === 0;
  if (injectedButton) {
    const button = `<button id="om-cta" type="button" style="position:fixed;left:50%;transform:translateX(-50%);bottom:max(48px,calc(env(safe-area-inset-bottom) + 36px));z-index:2147483647;min-height:44px;padding:12px 28px;border:0;border-radius:24px;font-weight:700" onclick="window.__omCta()">${escapeHtml(input.buttonText)}</button>`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${button}</body>`) : `${html}${button}`;
  }
  return { html, rewrites, injectedButton };
}

function stripJsComments(source: string): string {
  const ranges = jsLiteralAndCommentRanges(source);
  if (!ranges || ranges.comments.length === 0) return source;
  const sorted = [...ranges.comments].sort((a, b) => a[0] - b[0]);
  let out = '';
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start < cursor) continue;
    out += source.slice(cursor, start) + ' ';
    cursor = end;
  }
  return out + source.slice(cursor);
}

const BENIGN_XML_NAMESPACE_RE = /^https?:\/\/(?:www\.)?w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml|2000\/xmlns|XML\/1998\/namespace|2001\/XMLSchema(?:-instance)?)(?:\/|$)/i;
const PLAYABLE_BINARY_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|mp3|wav|ogg|m4a|aac|flac|mp4|webm|mov|woff2?|ttf|otf|eot|glb|wasm|bin|zip|gz|br|ompack|dds|ktx2?|pvr|tga|psd)$/i;

function isLikelyTextAsset(relPath: string, bytes: Uint8Array): boolean {
  if (PLAYABLE_BINARY_EXT_RE.test(relPath)) return false;
  const sampleLen = Math.min(bytes.byteLength, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (bytes[i] === 0) return false;
  }
  return true;
}

interface PlayableDataAsset {
  name: string;
  content: string;
}

function collectPlayableDataAssetHosts(
  asset: PlayableDataAsset,
  allowed: readonly string[],
  hosts: Set<string>,
): void {
  const { name, content } = asset;
  const addChecked = (raw: string) => {
    const clean = raw.trim().replace(/[),.;'"`\]}>]+$/, '');
    if (!clean || allowed.includes(clean)) return;
    if (/^https?:\/\/(?:www\.)?w3\.org\/Graphics\/SVG\//i.test(clean)) return;
    const host = extractRemoteHost(clean, { allowWs: true, ignoreXmlNamespaces: true });
    if (host) hosts.add(host);
  };

  if (/\.(?:json|gltf|webmanifest)$/i.test(name)) {
    collectJsonExternalHosts(content, hosts);
  } else if (/\.svg$/i.test(name)) {
    const noDoctype = content.replace(/<!DOCTYPE\b[^>]*>/gi, ' ');
    collectSvgExternalHosts(noDoctype, hosts);
  } else if (/\.html?$/i.test(name)) {
    collectHtmlExternalHosts(content, hosts);
  } else {
    const cleaned = content
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<!DOCTYPE\b[^>]*>/gi, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ');
    for (const match of cleaned.matchAll(/\b(?:https?|wss?):\/\/[^\s"'`<>()\\[\]{}]+/gi)) {
      addChecked(match[0]);
    }
    for (const match of cleaned.matchAll(/(?:^|[\s"'`(=,])(\/\/(?:localhost|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(?::\d+)?(?:\/[^\s"'`<>()\\[\]{}]*)?)/gi)) {
      addChecked(match[1]);
    }
  }
}

function externalHosts(
  html: string,
  allowed: string[],
  extraTexts: string[] = [],
  extraJsFiles: string[] = [],
  extraDataAssets: Array<PlayableDataAsset | string> = [],
): string[] {
  const hosts = new Set<string>();
  const addUrl = (raw: string, ignoreXmlNamespaces = false) => {
    const clean = raw.trim().replace(/[),.;'"`\]}>]+$/, '');
    if (!clean || allowed.includes(clean)) return;
    if (ignoreXmlNamespaces && BENIGN_XML_NAMESPACE_RE.test(clean)) return;
    const host = extractRemoteHost(clean, { allowWs: true, ignoreXmlNamespaces });
    if (host) hosts.add(host);
  };
  const htmlWithoutScriptBodies = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi, '$1$3');
  for (const text of [htmlWithoutScriptBodies, ...extraTexts]) {
    for (const match of text.matchAll(/\b(?:src|href|poster)\s*=\s*["']((?:https?:)?\/\/[^"']+)["']/gi)) {
      addUrl(match[1]);
    }
    for (const match of text.matchAll(/\b(?:srcset|imagesrcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const val = match[1] ?? match[2] ?? '';
      for (const candidate of val.split(',')) {
        const token = candidate.trim().split(/\s+/)[0] ?? '';
        if (/^(?:https?:)?\/\//i.test(token)) addUrl(token);
      }
    }
    for (const match of text.matchAll(/url\(\s*["']?((?:https?:)?\/\/[^"')\s]+)["']?\s*\)/gi)) {
      addUrl(match[1]);
    }
    for (const match of text.matchAll(/\b(?:import|export)\s*(?:[^;\n]*\bfrom\s*)?["']((?:https?:)?\/\/[^"']+)["']/gi)) {
      addUrl(match[1]);
    }
    for (const match of text.matchAll(/\bimport\s*\(\s*["']((?:https?:)?\/\/[^"']+)["']\s*\)/gi)) {
      addUrl(match[1]);
    }
  }
  for (const item of extraDataAssets) {
    const asset = typeof item === 'string' ? { name: 'asset.txt', content: item } : item;
    collectPlayableDataAssetHosts(asset, allowed, hosts);
  }
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const type = (readTagAttr(match[1] ?? '', 'type') ?? '').trim().toLowerCase();
    if (type !== 'importmap') continue;
    for (const urlMatch of (match[2] ?? '').matchAll(/["'](https?:\/\/[^"']+)["']/gi)) {
      addUrl(urlMatch[1]);
    }
  }
  const urlLiteral = `(?:(?!\\$\\{)[^"'\`\\s])+`;
  const jsExternalPatterns = [
    new RegExp(`\\b(?:src|href|srcset|poster)\\s*=\\s*(?:new\\s+URL\\s*\\(\\s*)?["'\`](https?:\\/\\/${urlLiteral})`, 'gi'),
    new RegExp(`\\.setAttribute\\s*\\(\\s*["'](?:src|href|srcset|poster)["']\\s*,\\s*(?:new\\s+URL\\s*\\(\\s*)?["'\`](https?:\\/\\/${urlLiteral})`, 'gi'),
    /url\(\s*["']?(https?:\/\/[^"')\s]+)["']?\s*\)/gi,
    /\b(?:import|export)\s*(?:[^;\n]*\bfrom\s*)?["'](https?:\/\/[^"']+)["']/gi,
    new RegExp(`\\bimport\\s*\\(\\s*["'\`](https?:\\/\\/${urlLiteral})`, 'gi'),
    new RegExp(`\\bimportScripts\\s*\\(\\s*["'\`](https?:\\/\\/${urlLiteral})`, 'gi'),
    new RegExp(`\\bfetch\\s*\\(\\s*(?:new\\s+(?:Request|URL)\\s*\\(\\s*)?["'\`](https?:\\/\\/${urlLiteral})`, 'gi'),
    new RegExp(`\\bnew\\s+(?:Request|Audio|EventSource|WebSocket)\\s*\\(\\s*(?:new\\s+URL\\s*\\(\\s*)?["'\`]((?:https?|wss?):\\/\\/${urlLiteral})`, 'gi'),
    new RegExp(`\\.open\\s*\\(\\s*["'][A-Za-z]+["']\\s*,\\s*(?:new\\s+URL\\s*\\(\\s*)?["'\`](https?:\\/\\/${urlLiteral})`, 'gi'),
    new RegExp(`\\bnavigator\\.sendBeacon\\s*\\(\\s*(?:new\\s+URL\\s*\\(\\s*)?["'\`](https?:\\/\\/${urlLiteral})`, 'gi'),
  ];
  for (const rawJs of collectExecutableJsSources(html, extraJsFiles).sources) {
    const js = stripJsComments(rawJs);
    for (const pattern of jsExternalPatterns) {
      for (const match of js.matchAll(pattern)) {
        addUrl(match[1]);
      }
    }
  }
  return [...hosts];
}

interface PlayableCodeAudit {
  hasModuleOrImportMap: boolean;
  usesLocalStorage: boolean;
  usesXmlHttpRequest: boolean;
  missingMintegralHooks: string[];
}

function collectExecutableJsSources(html: string, extraJsFiles: string[] = []): { sources: string[]; hasModuleTag: boolean; hasImportMapTag: boolean } {
  const sources: string[] = [...extraJsFiles];
  let hasModuleTag = false;
  let hasImportMapTag = false;

  mapEmbeddedModules(html, source => { sources.push(source); return source; });
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = match[1] ?? '';
    const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (type === 'importmap') {
      hasImportMapTag = true;
      continue;
    }
    if (type === 'module') {
      hasModuleTag = true;
    }
    if (type && !/^(?:module|(?:text|application)\/javascript)$/i.test(type)) continue;
    if (/\bdata-game-package-modules(?:\s|=|$)/.test(attrs)) continue;
    const body = match[2] ?? '';
    if (body.trim()) sources.push(body);
  }
  return { sources, hasModuleTag, hasImportMapTag };
}

function inspectPlayableCode(html: string, extraJsFiles: string[] = []): PlayableCodeAudit {
  const { sources, hasModuleTag, hasImportMapTag } = collectExecutableJsSources(html, extraJsFiles);
  let hasModuleSyntax = false;
  let usesLocalStorage = false;
  let usesXmlHttpRequest = false;
  const calledHooks = new Set<string>();
  const targetHooks = new Set(['gameReady', 'gameEnd', 'gameRetry']);

  for (const source of sources) {
    let classicOk = true;
    try { parse(source, { ecmaVersion: 'latest', sourceType: 'script' }); } catch { classicOk = false; }
    let program: Node | null = null;
    if (classicOk) {
      program = parseJsForScan(source);
    } else {
      try {
        program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
        hasModuleSyntax = true;
      } catch {
        program = null;
      }
    }

    if (!program) {
      if (/\blocalStorage\b/.test(source)) usesLocalStorage = true;
      if (/\bXMLHttpRequest\b/.test(source)) usesXmlHttpRequest = true;
      for (const hook of targetHooks) {
        if (new RegExp(`\\b${hook}\\s*(?:\\?\\.\\s*)?\\(`).test(source)) calledHooks.add(hook);
      }
      continue;
    }

    type WalkNode = Node & {
      name?: string;
      callee?: WalkNode;
      object?: WalkNode;
      property?: WalkNode;
      computed?: boolean;
      expression?: WalkNode;
      key?: WalkNode;
      value?: unknown;
      shorthand?: boolean;
      id?: WalkNode;
      params?: WalkNode[];
    };
    const pending: Array<{ node: WalkNode; skipKey?: boolean }> = [{ node: program as WalkNode }];
    while (pending.length) {
      const { node, skipKey } = pending.pop()!;
      if (!skipKey && node.type === 'Identifier') {
        if (node.name === 'localStorage') usesLocalStorage = true;
        if (node.name === 'XMLHttpRequest') usesXmlHttpRequest = true;
      }
      if (node.type === 'CallExpression') {
        const callee = node.callee?.type === 'ChainExpression' ? node.callee.expression : node.callee;
        if (callee?.type === 'Identifier' && callee.name && targetHooks.has(callee.name)) {
          calledHooks.add(callee.name);
        } else if (
          callee?.type === 'MemberExpression'
          && !callee.computed
          && callee.property?.type === 'Identifier'
          && callee.property.name
          && targetHooks.has(callee.property.name)
        ) {
          calledHooks.add(callee.property.name);
        }
      }
      if (node.type === 'Property' && !node.computed && !node.shorthand) {
        if (node.value && typeof node.value === 'object' && typeof (node.value as WalkNode).type === 'string') {
          pending.push({ node: node.value as WalkNode });
        }
        continue;
      }
      for (const [field, value] of Object.entries(node)) {
        if (field === 'key' && node.type === 'Property' && !node.computed && !node.shorthand) continue;
        const children = Array.isArray(value) ? value : [value];
        for (const child of children) {
          if (child && typeof child === 'object' && typeof (child as WalkNode).type === 'string') {
            pending.push({ node: child as WalkNode });
          }
        }
      }
    }
  }

  return {
    hasModuleOrImportMap: hasModuleTag || hasImportMapTag || hasModuleSyntax,
    usesLocalStorage,
    usesXmlHttpRequest,
    missingMintegralHooks: ['gameReady', 'gameEnd', 'gameRetry'].filter(hook => !calledHooks.has(hook)),
  };
}

function isPureAsciiPath(text: string): boolean {
  return /^[\x20-\x7e]+$/.test(text);
}

function scanPlayableCrossOriginTags(html: string): string[] {
  const hits: string[] = [];
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script\s*>)/gi, '$1$2');
  for (const match of stripped.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']((?:https?:)?\/\/[^"']+)["'][^>]*>/gi)) {
    hits.push(match[1]);
  }
  return hits;
}

function evaluatePlayableChecks(params: {
  network: PlayableNetwork;
  bytes: number;
  limitMb: number;
  rewrite: PlayableRewrite;
  input: { ios?: string; android?: string };
  inlined: number;
  missing: string[];
  html: string;
  extraTexts?: string[];
  extraJsFiles?: string[];
  extraDataAssets?: Array<PlayableDataAsset | string>;
  zipEntryNames?: string[];
}): GamePackageCheck[] {
  const {
    network,
    bytes,
    limitMb,
    rewrite,
    input,
    inlined,
    missing,
    html,
    extraTexts = [],
    extraJsFiles = [],
    extraDataAssets = [],
    zipEntryNames = [],
  } = params;
  const limitBytes = limitMb * 1024 * 1024;
  const hasMraidScript = /<script\b[^>]*\bsrc\s*=\s*["'][^"']*mraid\.js["']/i.test(html);
  const audit = inspectPlayableCode(html, extraJsFiles);
  const checks: GamePackageCheck[] = [
    {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(bytes), limit: limitMb },
      ...(bytes > limitBytes
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: limitMb },
        }
        : {}),
      tone: bytes <= limitBytes ? 'ok' : 'fail',
    },
    rewrite.injectedButton
      ? { label: 'Store button', value: 'The game had no store button; added one that calls {cta}', vars: { cta: network.cta }, tone: 'ok' }
      : { label: 'Store button', value: 'Routed {count} store call(s) to {cta}', vars: { count: rewrite.rewrites, cta: network.cta }, tone: 'ok' },
    { label: 'Store links', value: 'iOS: {ios} · Android: {android}', vars: { ios: input.ios || '—', android: input.android || '—' }, tone: input.ios && input.android ? 'ok' : 'warn' },
    missing.length
      ? {
        label: 'Local files',
        value: '{count} file(s) could not be read: {files}',
        vars: { count: missing.length, files: missing.join(', ') },
        fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
        tone: 'fail',
      }
      : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: inlined }, tone: 'ok' },
    audit.hasModuleOrImportMap
      ? {
        label: 'ES modules',
        value: 'Module scripts or import maps are not allowed in playable ads',
        fix: 'Bundle all ES modules and import maps into classic scripts without external module imports.',
        tone: 'fail',
      }
      : { label: 'ES modules', value: 'Classic script bundle', tone: 'ok' },
  ];

  const allowedExternal = network.id === 'google'
    ? [GOOGLE_EXIT_API]
    : network.id === 'tiktok'
      ? [TIKTOK_PLAYABLE_SDK]
      : [];
  const external = externalHosts(html, allowedExternal, extraTexts, extraJsFiles, extraDataAssets);
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.',
      tone: 'fail',
    }
    : {
      label: 'External resources',
      value: network.id === 'google'
        ? 'None besides exitapi.js'
        : network.id === 'tiktok'
          ? 'None besides playable-sdk.js'
          : 'None',
      tone: 'ok',
    });

  if (MRAID_REQUIRED.has(network.id)) {
    checks.push({
      label: 'mraid.js',
      value: hasMraidScript ? 'Added as the first script' : 'Missing',
      ...(!hasMraidScript ? { fix: 'Ensure index.html has a valid <head> tag and rebuild so mraid.js can be injected.' } : {}),
      tone: hasMraidScript ? 'ok' : 'fail',
    });
  } else {
    checks.push({
      label: 'mraid.js',
      value: hasMraidScript ? 'Present, but this network does not allow it' : 'Not included',
      ...(hasMraidScript ? { fix: 'Remove references to mraid.js from the game HTML so {network} accepts the package.', fixVars: { network: network.name } } : {}),
      tone: hasMraidScript ? 'fail' : 'ok',
    });
  }
  if (network.id === 'google') checks.push({ label: 'Google tags', value: 'Added ad.orientation and exitapi.js', tone: 'ok' });
  if (network.id === 'tiktok') {
    const hasTikTokSdk = html.includes(TIKTOK_PLAYABLE_SDK) || /<script\b[^>]*\bsrc\s*=\s*["'][^"']*playable-sdk\.js["']/i.test(html);
    checks.push({ label: 'config.json', value: 'Included in the zip', tone: 'ok' });
    checks.push({
      label: 'TikTok SDK',
      value: hasTikTokSdk ? 'Added playable-sdk.js' : 'Missing playable-sdk.js',
      ...(!hasTikTokSdk ? { fix: 'Include the official TikTok playable-sdk.js script tag in index.html.' } : {}),
      tone: hasTikTokSdk ? 'ok' : 'fail',
    });
  }
  if (network.id === 'douyin_playable') {
    checks.push({ label: 'config.json', value: 'Included in the zip', tone: 'ok' });
  }
  if (network.id === 'tencent_playable') {
    const nonAscii = zipEntryNames.filter(name => !isPureAsciiPath(name));
    checks.push({
      label: 'Pure-ASCII filenames',
      value: nonAscii.length === 0 ? 'All zip entry paths are pure ASCII' : 'Non-ASCII paths: {files}',
      ...(nonAscii.length ? { vars: { files: nonAscii.slice(0, 3).join(', ') }, fix: 'Rename non-ASCII file paths to pure ASCII letters, digits, hyphens, or underscores.' } : {}),
      tone: nonAscii.length === 0 ? 'ok' : 'fail',
    });
    const crossOriginTags = scanPlayableCrossOriginTags(html);
    checks.push({
      label: 'Cross-origin tags',
      value: crossOriginTags.length === 0 ? 'Zero cross-origin script or link tags' : 'Found cross-origin tags: {tags}',
      ...(crossOriginTags.length ? { vars: { tags: crossOriginTags.slice(0, 3).join(', ') }, fix: 'Remove external <script> and <link> tags so Tencent Ads accepts the package.' } : {}),
      tone: crossOriginTags.length === 0 ? 'ok' : 'fail',
    });
  }
  if (network.id === 'mintegral') {
    checks.push(audit.missingMintegralHooks.length
      ? {
        label: 'Mintegral hooks',
        value: 'Not called by the game: {hooks}',
        vars: { hooks: audit.missingMintegralHooks.join(', ') },
        fix: 'Call window.gameReady?.(), window.gameEnd?.(), and window.gameRetry?.() at ready, end-card, and replay.',
        tone: 'warn',
        notice: true,
      }
      : { label: 'Mintegral hooks', value: 'gameReady, gameEnd and gameRetry are called', tone: 'ok' });
  }
  if (network.id === 'moloco') {
    checks.push({
      label: 'XMLHttpRequest',
      value: audit.usesXmlHttpRequest ? 'Found; Moloco does not allow it' : 'Not used',
      ...(audit.usesXmlHttpRequest ? { fix: 'Remove XMLHttpRequest calls from the game code so Moloco accepts the package.' } : {}),
      tone: audit.usesXmlHttpRequest ? 'fail' : 'ok',
    });
  }
  checks.push(audit.usesLocalStorage
    ? {
      label: 'localStorage',
      value: 'Used in game code; ad WebViews may block storage',
      fix: 'Wrap storage in try/catch with an in-memory fallback or remove localStorage.',
      tone: 'warn',
      notice: true,
    }
    : { label: 'localStorage', value: 'Not used', tone: 'ok' });
  if (network.extra) checks.push({ label: 'Extra assets', value: '{asset} (upload it in the ad console)', vars: { asset: network.extra }, tone: 'warn' });
  return checks;
}

export function buildPlayable(loaded: LoadedGameHtml, input: Omit<PlayableBuildInput, 'html' | 'network'> & { networkName: string; slug: string }): GamePackageResult {
  const network = playableNetwork(input.networkName);
  if (!network) throw new Error('Unknown ad network');
  const rewrite = rewritePlayableHtml({ ...input, html: loaded.html, network });
  const html = rewrite.html;
  const zipped = network.id === 'google' || network.id === 'tiktok' || network.id === 'douyin_playable' || network.id === 'tencent_playable';
  const files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: html }];
  if (network.id === 'tiktok' || network.id === 'douyin_playable') {
    files.push({ name: 'config.json', data: JSON.stringify({ playable_orientation: input.orientation === 'landscape' ? 2 : 1, playable_languages: ['zh', 'en'] }) });
  }
  const data = zipped ? zipStore(files) : new TextEncoder().encode(html);
  const limitBytes = network.limitMb * 1024 * 1024;
  const checks = evaluatePlayableChecks({
    network,
    bytes: data.length,
    limitMb: network.limitMb,
    rewrite,
    input,
    inlined: loaded.inlined,
    missing: loaded.missing,
    html,
    zipEntryNames: files.map(f => f.name),
  });
  const fileName = `${input.slug}-${network.id}.${zipped ? 'zip' : 'html'}`;
  return { fileName, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: zipped ? 'application/zip' : 'text/html' }) };
}

// ---- Platform zips ----

const XIAOHONGSHU_COMPRESS_LIMIT_MB = 8;
const XIAOHONGSHU_RECOMMENDED_MB = 2;
const XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB = 30;
const XIAOHONGSHU_MAX_FILES = 500;
const XIAOHONGSHU_MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;
const XIAOHONGSHU_MAX_TOTAL_TEXT_BYTES = 5 * 1024 * 1024;
const XIAOHONGSHU_ALLOWED_EXT_RE = /\.(?:html|css|js|png|jpe?g|gif|webp|svg|woff2?|json)$/i;
const XIAOHONGSHU_TEXT_BUDGET_RE = /\.(?:html|css|js|json)$/i;

function stripHtmlCommentsAndContainers(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '');
}

function countHtmlInlineHandlers(html: string): number {
  const cleaned = stripHtmlCommentsAndContainers(html);
  let count = 0;
  for (const tag of cleaned.matchAll(/<[a-zA-Z][^\s/>]*\s+((?:"[^"]*"|'[^']*'|[^>])*)\/?>/g)) {
    const attrs = tag[1] ?? '';
    for (const attr of attrs.matchAll(/([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const name = attr[1];
      const value = attr[2] ?? attr[3] ?? attr[4] ?? '';
      if (/^on[a-z]/i.test(name)) count += 1;
      else if (/^(?:href|action|formaction|xlink:href)$/i.test(name) && /^\s*javascript:/i.test(value)) count += 1;
    }
  }
  return count;
}

function htmlScriptMatchesOutsideComments(html: string) {
  const commentRanges = [...html.matchAll(/<!--[\s\S]*?-->/g)].map(m => [m.index!, m.index! + m[0].length] as const);
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].filter(m => {
    const start = m.index ?? 0;
    return !commentRanges.some(([s, e]) => start >= s && start < e);
  });
}

/** Moves inline scripts into files, as Xiaohongshu Mini Tools require. */
export function splitInlineScripts(
  html: string,
  takenNames: ReadonlySet<string> = new Set(),
): { html: string; scripts: Array<{ name: string; data: string }>; inlineHandlers: number } {
  if (typeof DOMParser === 'undefined') {
    const scripts: Array<{ name: string; data: string }> = [];
    const used = new Set(takenNames);
    let seq = 1;
    let out = '';
    let cursor = 0;
    for (const match of htmlScriptMatchesOutsideComments(html)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      const attrs = match[1] ?? '';
      if (readTagAttr(attrs, 'src') !== null) continue;
      const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
      if (type && !/^(?:text\/javascript|module|application\/javascript)$/i.test(type)) continue;
      let name = `script-${seq++}.js`;
      while (used.has(name)) name = `script-${seq++}.js`;
      used.add(name);
      scripts.push({ name, data: match[2] ?? '' });
      out += html.slice(cursor, start) + `<script${attrs} src="${name}"></script>`;
      cursor = end;
    }
    out += html.slice(cursor);
    return { html: out, scripts, inlineHandlers: countHtmlInlineHandlers(out) };
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const scripts: Array<{ name: string; data: string }> = [];
  const used = new Set(takenNames);
  let seq = 1;
  for (const script of Array.from(doc.querySelectorAll('script:not([src])'))) {
    const type = script.getAttribute('type');
    if (type && !/^(?:text\/javascript|module|application\/javascript)$/i.test(type)) continue;
    let name = `script-${seq++}.js`;
    while (used.has(name)) name = `script-${seq++}.js`;
    used.add(name);
    scripts.push({ name, data: script.textContent ?? '' });
    script.textContent = '';
    script.setAttribute('src', name);
  }
  const inlineHandlers = Array.from(doc.querySelectorAll('*')).reduce(
    (sum, element) => sum + element.getAttributeNames().filter(name => /^on/i.test(name)).length,
    0,
  );
  return { html: `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`, scripts, inlineHandlers };
}

const PLATFORM_LIMIT_MB: Partial<Record<GamePackageTarget, number>> = { douyin: 8, xiaohongshu: 8, playgama: PLAYGAMA_MAX_ARCHIVE_MB };

interface PlaygamaZipMeta {
  bridgeSdkOk: boolean;
  configValid: boolean;
  nonAsciiPaths: string[];
  externalHosts: string[];
  hasAdHooks: boolean;
}

function preparePlaygamaZipEntries(
  rawHtml: string,
  extraFiles: ReadonlyMap<string, Uint8Array | string>,
  metadata?: { gameId?: string; placements?: readonly GameAdPlacement[] } | Record<string, unknown>,
): { html: string; entries: Array<{ name: string; data: Uint8Array | string }>; meta: PlaygamaZipMeta } {
  const html = injectPlaygamaBridgeHtml(stripPlaygamaExternalSocialMeta(rawHtml));
  const entries: Array<{ name: string; data: Uint8Array | string }> = [{ name: 'index.html', data: html }];
  const decoder = new TextDecoder('utf-8');
  const adSources: string[] = [html];
  const textEntries: Array<{ name: string; content: string }> = [{ name: 'index.html', content: html }];
  let hasConfig = false;
  let configValid = true;
  let hasAdapter = false;
  let embeddedGameMeta: unknown;

  for (const [rel, raw] of extraFiles) {
    if (rel === 'index.html') continue;
    entries.push({ name: rel, data: raw });
    if (rel === PLAYGAMA_BRIDGE_CONFIG_FILE) {
      hasConfig = true;
      const cfgText = typeof raw === 'string' ? raw : decoder.decode(raw);
      configValid = isValidJsonObject(cfgText);
    } else if (rel === PLAYGAMA_ADAPTER_SCRIPT_FILE) {
      hasAdapter = true;
    } else if (rel === 'game.json') {
      try {
        embeddedGameMeta = JSON.parse(typeof raw === 'string' ? raw : decoder.decode(raw));
      } catch {
        embeddedGameMeta = undefined;
      }
    } else if (/\.(?:html?|css|m?js|cjs)$/i.test(rel)) {
      const decoded = typeof raw === 'string' ? raw : decoder.decode(raw);
      adSources.push(decoded);
      textEntries.push({ name: rel, content: decoded });
    }
  }

  if (!hasConfig) {
    const minimumDelayBetweenInterstitial = resolvePlaygamaInterstitialDelay(metadata)
      ?? resolvePlaygamaInterstitialDelay(embeddedGameMeta);
    entries.push({
      name: PLAYGAMA_BRIDGE_CONFIG_FILE,
      data: buildPlaygamaBridgeConfig({ minimumDelayBetweenInterstitial }),
    });
  }
  if (!hasAdapter) {
    const scopeId = metadata && typeof (metadata as { gameId?: unknown }).gameId === 'string'
      ? (metadata as { gameId: string }).gameId
      : embeddedGameMeta && typeof (embeddedGameMeta as { id?: unknown }).id === 'string'
        ? (embeddedGameMeta as { id: string }).id
        : undefined;
    entries.push({
      name: PLAYGAMA_ADAPTER_SCRIPT_FILE,
      data: buildPlaygamaOpenGameBridgeScript({
        gameId: scopeId,
        placements: metadata && (
          Array.isArray((metadata as { placements?: unknown }).placements)
          || Boolean((metadata as { ads?: unknown }).ads)
          || Boolean((metadata as { sdk?: unknown }).sdk)
        )
          ? metadata
          : embeddedGameMeta,
      }),
    });
    hasAdapter = true;
  }

  return {
    html,
    entries,
    meta: {
      bridgeSdkOk: hasOrderedPlaygamaBridgeScripts(html) && hasAdapter,
      configValid,
      nonAsciiPaths: findNonAsciiPlaygamaPaths(entries.map(e => e.name)),
      externalHosts: findPlaygamaExternalHosts(textEntries),
      hasAdHooks: hasPlaygamaAdHooks(adSources),
    },
  };
}

const XHS_PROTOCOL_RELATIVE_RE = /^\/\/((?:[a-z0-9-]+(?:\.[a-z0-9-]+)+|(?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-f:.]+\]|localhost)(?::\d+)?)(?:[/?#]|$)/i;

function isXmlNamespaceUri(url: string): boolean {
  const lower = url.trim().toLowerCase().replace(/\/+$/, '');
  return lower === 'http://www.w3.org/2000/svg'
    || lower === 'https://www.w3.org/2000/svg'
    || lower === 'http://www.w3.org/1999/xlink'
    || lower === 'https://www.w3.org/1999/xlink'
    || lower === 'http://www.w3.org/xml/1998/namespace'
    || lower === 'https://www.w3.org/xml/1998/namespace'
    || lower === 'http://www.w3.org/2000/xmlns'
    || lower === 'https://www.w3.org/2000/xmlns'
    || lower === 'http://www.w3.org/1999/xhtml'
    || lower === 'https://www.w3.org/1999/xhtml'
    || lower === 'http://www.w3.org/1998/math/mathml'
    || lower === 'https://www.w3.org/1998/math/mathml'
    || lower.startsWith('http://www.w3.org/1999/02/22-rdf-syntax-ns')
    || lower.startsWith('http://www.w3.org/2000/01/rdf-schema')
    || lower.startsWith('http://purl.org/dc/')
    || lower.startsWith('http://ns.adobe.com/')
    || lower.startsWith('http://creativecommons.org/ns')
    || lower.startsWith('http://www.inkscape.org/namespaces/')
    || lower.startsWith('http://sodipodi.sourceforge.net/dtd/')
    || lower.startsWith('http://www.bohemiancoding.com/sketch/ns');
}

function extractRemoteHost(
  rawUrl: string,
  options: {
    allowWs?: boolean;
    ignoreXmlNamespaces?: boolean;
    allowBareSchemePrefix?: boolean;
    allowTemplateInterpolation?: boolean;
  } = {},
): string | null {
  const clean = rawUrl.trim();
  if (!clean) return null;
  const schemeRe = options.allowWs ? /^(?:https?|wss?):\/\//i : /^https?:\/\//i;
  let normalized: string | null = null;
  if (schemeRe.test(clean)) {
    if (options.allowBareSchemePrefix && /^(?:https?|wss?):\/\/$/i.test(clean)) {
      return clean.toLowerCase();
    }
    normalized = clean;
  } else if (clean.startsWith('//')) {
    if (options.allowBareSchemePrefix && clean === '//') {
      return '//';
    }
    if (XHS_PROTOCOL_RELATIVE_RE.test(clean)) {
      normalized = `https:${clean}`;
    }
  }
  if (!normalized) return null;
  if (options.ignoreXmlNamespaces && isXmlNamespaceUri(normalized)) return null;
  try {
    const parsed = new URL(normalized);
    return parsed.host || null;
  } catch {
    if (options.allowTemplateInterpolation && normalized.includes('${')) {
      const m = /^(?:https?|wss?):\/\/([^/?#\s"'`]+)/i.exec(normalized);
      return m?.[1] || null;
    }
    return null;
  }
}

function collectCssExternalHosts(
  css: string,
  hosts: Set<string>,
  options: { ignoreXmlNamespaces?: boolean } = {},
): void {
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  for (const match of cleaned.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? '';
    const host = extractRemoteHost(raw, options);
    if (host) hosts.add(host);
  }
  for (const match of cleaned.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) {
    const raw = match[1] ?? match[2] ?? '';
    const host = extractRemoteHost(raw, options);
    if (host) hosts.add(host);
  }
}

function collectJsonExternalHosts(jsonText: string, hosts: Set<string>): void {
  const visit = (value: unknown) => {
    if (typeof value === 'string') {
      const host = extractRemoteHost(value, { allowWs: true, ignoreXmlNamespaces: true });
      if (host) hosts.add(host);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value && typeof value === 'object') {
      for (const item of Object.values(value as Record<string, unknown>)) visit(item);
    }
  };
  try {
    visit(JSON.parse(jsonText));
  } catch {
    for (const match of jsonText.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
      const raw = (match[1] ?? '').replace(/\\\//g, '/');
      const host = extractRemoteHost(raw, { allowWs: true, ignoreXmlNamespaces: true });
      if (host) hosts.add(host);
    }
  }
}

function inspectXiaohongshuJs(source: string): {
  es2017ScriptOk: boolean;
  hasModuleSyntax: boolean;
  usesDynamicEval: boolean;
  networkHosts: string[];
} {
  let hasModuleSyntax = false;
  let usesDynamicEval = false;
  let program: Node | null = null;
  let es2017ScriptOk = true;

  try {
    program = parse(source, { ecmaVersion: 2017, sourceType: 'script' });
  } catch {
    es2017ScriptOk = false;
    try {
      program = parse(source, { ecmaVersion: 2017, sourceType: 'module' });
      hasModuleSyntax = true;
    } catch {
      try {
        program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
      } catch {
        try {
          program = parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
        } catch {
          program = null;
        }
      }
    }
  }

  const networkHosts = new Set<string>();

  if (program) {
    type AstNode = Node & {
      callee?: AstNode;
      object?: AstNode;
      property?: AstNode;
      computed?: boolean;
      arguments?: AstNode[];
      source?: AstNode;
      value?: unknown;
      name?: string;
      meta?: { name?: string };
      operator?: string;
      left?: AstNode;
      right?: AstNode;
      consequent?: AstNode;
      alternate?: AstNode;
      expressions?: AstNode[];
      quasis?: Array<AstNode & { value?: { cooked?: string | null; raw?: string } }>;
    };

    const memberPropName = (node?: AstNode): string | null => {
      if (!node || node.type !== 'MemberExpression') return null;
      if (!node.computed && node.property?.type === 'Identifier') return node.property.name ?? null;
      if (node.computed && node.property?.type === 'Literal' && typeof node.property.value === 'string') return node.property.value;
      return null;
    };

    const isGlobalReceiver = (node?: AstNode): boolean =>
      node?.type === 'Identifier' && (node.name === 'window' || node.name === 'globalThis' || node.name === 'self');

    const collectExprHosts = (
      expr: AstNode | undefined,
      allowWs: boolean,
      allowConcatPrefix = false,
    ): void => {
      if (!expr) return;
      if (expr.type === 'Literal' && typeof expr.value === 'string') {
        const host = extractRemoteHost(expr.value, { allowWs, allowBareSchemePrefix: allowConcatPrefix });
        if (host) networkHosts.add(host);
        return;
      }
      if (expr.type === 'TemplateLiteral') {
        const quasis = expr.quasis ?? [];
        const hasExpr = (expr.expressions?.length ?? 0) > 0;
        const first = quasis[0]?.value?.cooked ?? quasis[0]?.value?.raw ?? '';
        const direct = extractRemoteHost(first, { allowWs, allowBareSchemePrefix: hasExpr || allowConcatPrefix });
        if (direct) {
          networkHosts.add(direct);
          return;
        }
        if (hasExpr && first.trim()) {
          const trimmed = first.trim();
          if (trimmed.startsWith('//') && /^\/\/[a-z0-9._-]+$/i.test(trimmed)) {
            const joined = quasis.map(q => q.value?.cooked ?? q.value?.raw ?? '').join('${expr}');
            const host = extractRemoteHost(`https:${joined}`, { allowWs, allowTemplateInterpolation: true });
            if (host) networkHosts.add(host);
          } else if ((allowWs ? /^(?:https?|wss?):\/\//i : /^https?:\/\//i).test(trimmed)) {
            const joined = quasis.map(q => q.value?.cooked ?? q.value?.raw ?? '').join('${expr}');
            const host = extractRemoteHost(joined, { allowWs, allowTemplateInterpolation: true });
            if (host) networkHosts.add(host);
          }
        }
        return;
      }
      if (expr.type === 'BinaryExpression' && expr.operator === '+') {
        collectExprHosts(expr.left, allowWs, true);
        return;
      }
      if (expr.type === 'ConditionalExpression') {
        collectExprHosts(expr.consequent, allowWs, allowConcatPrefix);
        collectExprHosts(expr.alternate, allowWs, allowConcatPrefix);
        return;
      }
      if (expr.type === 'LogicalExpression') {
        collectExprHosts(expr.left, allowWs, allowConcatPrefix);
        collectExprHosts(expr.right, allowWs, allowConcatPrefix);
        return;
      }
      if (expr.type === 'SequenceExpression' && expr.expressions?.length) {
        collectExprHosts(expr.expressions[expr.expressions.length - 1], allowWs, allowConcatPrefix);
      }
    };

    const pending: AstNode[] = [program as AstNode];
    while (pending.length) {
      const node = pending.pop()!;
      if (
        node.type === 'ImportDeclaration'
        || node.type === 'ExportNamedDeclaration'
        || node.type === 'ExportDefaultDeclaration'
        || node.type === 'ExportAllDeclaration'
        || node.type === 'ImportExpression'
        || (node.type === 'MetaProperty' && node.meta?.name === 'import')
      ) {
        hasModuleSyntax = true;
        if (node.source) collectExprHosts(node.source, false);
      }
      if (
        (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && (node.callee.name === 'eval' || node.callee.name === 'Function'))
        || (node.type === 'NewExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'Function')
      ) {
        usesDynamicEval = true;
      }
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const args = node.arguments ?? [];
        const callee = node.callee;
        if (callee?.type === 'Identifier') {
          const fn = callee.name;
          if (node.type === 'CallExpression' && (fn === 'fetch' || fn === 'sendBeacon')) {
            collectExprHosts(args[0], false);
          } else if (fn === 'WebSocket') {
            collectExprHosts(args[0], true);
          } else if (fn === 'EventSource' || fn === 'Request') {
            collectExprHosts(args[0], false);
          } else if (node.type === 'NewExpression' && fn === 'URL') {
            collectExprHosts(args[0], true);
            collectExprHosts(args[1], true);
          } else if (node.type === 'CallExpression' && fn === 'importScripts') {
            for (const arg of args) collectExprHosts(arg, false);
          }
        } else if (callee?.type === 'MemberExpression') {
          const prop = memberPropName(callee);
          if (node.type === 'CallExpression' && prop === 'open' && args.length >= 2) {
            collectExprHosts(args[1], false);
          } else if (node.type === 'CallExpression' && prop === 'sendBeacon') {
            collectExprHosts(args[0], false);
          } else if (isGlobalReceiver(callee.object)) {
            if (node.type === 'CallExpression' && prop === 'fetch') {
              collectExprHosts(args[0], false);
            } else if (prop === 'WebSocket') {
              collectExprHosts(args[0], true);
            } else if (prop === 'EventSource' || prop === 'Request') {
              collectExprHosts(args[0], false);
            } else if (node.type === 'NewExpression' && prop === 'URL') {
              collectExprHosts(args[0], true);
              collectExprHosts(args[1], true);
            }
          }
        }
      }
      if (node.type === 'Literal' && typeof node.value === 'string' && /\burl\s*\(/i.test(node.value)) {
        collectCssExternalHosts(node.value, networkHosts, { ignoreXmlNamespaces: true });
      } else if (node.type === 'TemplateElement') {
        const txt = (node.value as { cooked?: string | null; raw?: string } | undefined)?.cooked
          ?? (node.value as { raw?: string } | undefined)?.raw
          ?? '';
        if (/\burl\s*\(/i.test(txt)) {
          collectCssExternalHosts(txt, networkHosts, { ignoreXmlNamespaces: true });
        }
      }
      for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
          if (child && typeof child === 'object' && typeof (child as AstNode).type === 'string') {
            pending.push(child as AstNode);
          }
        }
      }
    }
  } else {
    // Fallback scanner when JS fails to parse: strip comments outside strings/templates.
    const stripped = source.replace(
      /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
      match => (match.startsWith('/') ? ' ' : match),
    );
    for (const m of stripped.matchAll(/\b(?:fetch|WebSocket|EventSource|sendBeacon|URL|Request)\s*\(\s*(["'`])([^"'`]+)\1/gi)) {
      const host = extractRemoteHost(m[2] ?? '', { allowWs: true });
      if (host) networkHosts.add(host);
    }
    for (const m of stripped.matchAll(/\.open\s*\(\s*["'`][^"'`]+["'`]\s*,\s*(["'`])([^"'`]+)\1/gi)) {
      const host = extractRemoteHost(m[2] ?? '', { allowWs: false });
      if (host) networkHosts.add(host);
    }
    for (const m of stripped.matchAll(/\b(?:import|export)\s*(?:[^;\n]*\bfrom\s*)?(["'])([^"']+)\1|\bimport\s*\(\s*(["'`])([^"'`]+)\3/gi)) {
      const host = extractRemoteHost(m[2] ?? m[4] ?? '', { allowWs: false });
      if (host) networkHosts.add(host);
    }
  }

  return {
    es2017ScriptOk: es2017ScriptOk || (hasModuleSyntax && (() => {
      try { parse(source, { ecmaVersion: 2017, sourceType: 'module' }); return true; } catch { return false; }
    })()),
    hasModuleSyntax,
    usesDynamicEval,
    networkHosts: [...networkHosts],
  };
}

function collectSvgExternalHosts(svgText: string, hosts: Set<string>): void {
  const noComments = svgText.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const pi of noComments.matchAll(/<\?xml-stylesheet\b([\s\S]*?)\?>/gi)) {
    const href = readTagAttr(pi[1] ?? '', 'href');
    const host = href ? extractRemoteHost(href, { ignoreXmlNamespaces: true }) : null;
    if (host) hosts.add(host);
  }
  for (const styleMatch of noComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const css = (styleMatch[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    collectCssExternalHosts(css, hosts, { ignoreXmlNamespaces: true });
  }
  for (const scriptMatch of noComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = scriptMatch[1] ?? '';
    const body = (scriptMatch[2] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    if (
      readTagAttr(attrs, 'src') === null
      && readTagAttr(attrs, 'href') === null
      && readTagAttr(attrs, 'xlink:href') === null
      && body.trim()
    ) {
      for (const host of inspectXiaohongshuJs(body).networkHosts) hosts.add(host);
    }
  }
  const markupOnly = noComments
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>')
    .replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, '<style$1></style>');
  for (const tag of markupOnly.matchAll(/<[a-zA-Z][^\s/>]*\s+((?:"[^"]*"|'[^']*'|[^>])*)\/?>/g)) {
    const attrs = tag[1] ?? '';
    for (const attr of attrs.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g)) {
      const name = attr[1].toLowerCase();
      const value = (attr[2] ?? attr[3] ?? attr[4] ?? '').trim();
      if (!value || name === 'xmlns' || name.startsWith('xmlns:')) continue;
      if (name === 'href' || name === 'xlink:href' || name === 'src' || name === 'data' || name === 'poster') {
        const host = extractRemoteHost(value, { ignoreXmlNamespaces: true });
        if (host) hosts.add(host);
      } else if (name === 'style' || /\burl\s*\(/i.test(value)) {
        collectCssExternalHosts(value, hosts, { ignoreXmlNamespaces: true });
      }
    }
  }
}

function collectHtmlExternalHosts(html: string, hosts: Set<string>): void {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const styleMatch of noComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    collectCssExternalHosts(styleMatch[1] ?? '', hosts);
  }
  for (const scriptMatch of noComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = scriptMatch[1] ?? '';
    const body = scriptMatch[2] ?? '';
    if (readTagAttr(attrs, 'src') !== null || !body.trim()) continue;
    const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (!type || /^(?:text\/javascript|module|application\/javascript)$/i.test(type)) {
      for (const host of inspectXiaohongshuJs(body).networkHosts) hosts.add(host);
    } else if (type === 'application/json' || type === 'importmap') {
      collectJsonExternalHosts(body, hosts);
    }
  }
  const markupOnly = noComments
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>')
    .replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, '<style$1></style>');
  for (const tag of markupOnly.matchAll(/<([a-zA-Z][^\s/>]*)\s+((?:"[^"]*"|'[^']*'|[^>])*)\/?>/g)) {
    const tagName = tag[1].toLowerCase();
    const attrs = tag[2] ?? '';
    for (const attr of attrs.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g)) {
      const name = attr[1].toLowerCase();
      const value = (attr[2] ?? attr[3] ?? attr[4] ?? '').trim();
      if (!value || name === 'xmlns' || name.startsWith('xmlns:')) continue;
      if (
        name === 'src'
        || name === 'href'
        || name === 'xlink:href'
        || name === 'poster'
        || name === 'data'
        || name === 'action'
        || name === 'formaction'
      ) {
        const host = extractRemoteHost(value, { ignoreXmlNamespaces: name === 'xlink:href' || tagName === 'svg' });
        if (host) hosts.add(host);
      } else if (name === 'srcset' || name === 'imagesrcset') {
        for (const item of value.split(',')) {
          const candidate = item.trim().split(/\s+/)[0] ?? '';
          const host = extractRemoteHost(candidate);
          if (host) hosts.add(host);
        }
      } else if (name === 'style') {
        collectCssExternalHosts(value, hosts);
      } else if (tagName === 'meta' && name === 'content') {
        const directHost = extractRemoteHost(value);
        if (directHost) {
          hosts.add(directHost);
        } else {
          const refreshUrl = /(?:^|;)\s*url\s*=\s*([^\s;]+)/i.exec(value)?.[1];
          const refreshHost = refreshUrl ? extractRemoteHost(refreshUrl) : null;
          if (refreshHost) hosts.add(refreshHost);
        }
      } else if (/\burl\s*\(/i.test(value)) {
        collectCssExternalHosts(value, hosts, { ignoreXmlNamespaces: true });
      }
    }
  }
}

function xiaohongshuExternalHosts(sources: {
  htmlTexts: readonly string[];
  cssTexts: readonly string[];
  svgTexts: readonly string[];
  jsonTexts: readonly string[];
  jsNetworkHosts: readonly string[];
}): string[] {
  const hosts = new Set<string>();
  for (const html of sources.htmlTexts) collectHtmlExternalHosts(html, hosts);
  for (const css of sources.cssTexts) collectCssExternalHosts(css, hosts);
  for (const svg of sources.svgTexts) collectSvgExternalHosts(svg, hosts);
  for (const json of sources.jsonTexts) collectJsonExternalHosts(json, hosts);
  for (const host of sources.jsNetworkHosts) hosts.add(host);
  return [...hosts];
}

function collectMissingRefsForXiaohongshu(entries: ReadonlyArray<{ name: string; data: Uint8Array | string }>): string[] {
  const decoder = new TextDecoder('utf-8');
  const fileSet = new Set(entries.map(e => e.name));
  const missing = new Set<string>();
  const checkRel = (fromFile: string, ref: string | null) => {
    if (!ref || !isLocal(ref)) return;
    const { pathPart } = splitUrlSuffix(ref);
    const rel = resolveDirRelPath(fromFile, pathPart);
    if (!rel || !fileSet.has(rel)) missing.add(rel ?? pathPart);
  };
  for (const entry of entries) {
    const text = typeof entry.data === 'string' ? entry.data : null;
    if (/\.html?$/i.test(entry.name)) {
      const rawHtml = text ?? decoder.decode(entry.data as Uint8Array);
      const htmlNoComments = rawHtml.replace(/<!--[\s\S]*?-->/g, ' ');
      const htmlForTags = htmlNoComments
        .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>')
        .replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, '<style$1></style>');
      for (const m of htmlForTags.matchAll(/<(?:img|audio|video|source|track|script)\b([^>]*)>/gi)) {
        checkRel(entry.name, readTagAttr(m[1] ?? '', 'src'));
      }
      for (const m of htmlForTags.matchAll(/<link\b([^>]*)>/gi)) {
        const attrs = m[1] ?? '';
        const relAttr = (readTagAttr(attrs, 'rel') ?? '').toLowerCase();
        if (relAttr.includes('stylesheet') || relAttr.includes('icon')) {
          checkRel(entry.name, readTagAttr(attrs, 'href'));
        }
      }
      for (const m of htmlNoComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
        const css = (m[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ');
        for (const u of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
          checkRel(entry.name, u[1] ?? u[2] ?? u[3] ?? null);
        }
      }
    } else if (/\.css$/i.test(entry.name)) {
      const css = (text ?? decoder.decode(entry.data as Uint8Array)).replace(/\/\*[\s\S]*?\*\//g, ' ');
      for (const u of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
        checkRel(entry.name, u[1] ?? u[2] ?? u[3] ?? null);
      }
    }
  }
  return [...missing];
}

function evaluateXiaohongshuChecks(
  entries: ReadonlyArray<{ name: string; data: Uint8Array | string }>,
  compressedBytes: number,
  missing: string[],
  splitScriptCount: number,
  inlinedCount: number,
): { checks: GamePackageCheck[]; limitBytes: number } {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');
  const compressLimitBytes = XIAOHONGSHU_COMPRESS_LIMIT_MB * 1024 * 1024;
  const uncompressedLimitBytes = XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB * 1024 * 1024;
  let uncompressedBytes = 0;
  let totalTextBytes = 0;
  let finalHtml = '';
  const htmlTexts: string[] = [];
  const cssTexts: string[] = [];
  const svgTexts: string[] = [];
  const jsonTexts: string[] = [];
  const jsEntries: Array<{ name: string; code: string }> = [];
  const oversizedTextFiles: string[] = [];
  const unsupportedFiles: string[] = [];
  let htmlEntryCount = 0;

  for (const entry of entries) {
    const byteLen = typeof entry.data === 'string' ? encoder.encode(entry.data).byteLength : entry.data.byteLength;
    uncompressedBytes += byteLen;
    if (/\.html?$/i.test(entry.name)) htmlEntryCount += 1;
    if (XIAOHONGSHU_TEXT_BUDGET_RE.test(entry.name)) {
      totalTextBytes += byteLen;
      if (byteLen > XIAOHONGSHU_MAX_TEXT_FILE_BYTES) oversizedTextFiles.push(entry.name);
    }
    if (!XIAOHONGSHU_ALLOWED_EXT_RE.test(entry.name)) {
      unsupportedFiles.push(entry.name);
    }
    if (/\.html?$/i.test(entry.name)) {
      const htmlText = typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data);
      if (entry.name === 'index.html') finalHtml = htmlText;
      htmlTexts.push(htmlText);
    } else if (/\.(?:m?js|cjs)$/i.test(entry.name)) {
      const code = typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data);
      jsEntries.push({ name: entry.name, code });
    } else if (/\.css$/i.test(entry.name)) {
      cssTexts.push(typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data));
    } else if (/\.svg$/i.test(entry.name)) {
      svgTexts.push(typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data));
    } else if (/\.json$/i.test(entry.name)) {
      jsonTexts.push(typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data));
    }
  }

  const checks: GamePackageCheck[] = [
    {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(compressedBytes), limit: XIAOHONGSHU_COMPRESS_LIMIT_MB },
      ...(compressedBytes > compressLimitBytes
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: XIAOHONGSHU_COMPRESS_LIMIT_MB },
        }
        : {}),
      tone: compressedBytes <= compressLimitBytes ? 'ok' : 'fail',
    },
  ];

  if (compressedBytes > XIAOHONGSHU_RECOMMENDED_MB * 1024 * 1024 && compressedBytes <= compressLimitBytes) {
    checks.push({
      label: 'Cold start size',
      value: '{size} exceeds the 2 MB recommended size for fast startup',
      vars: { size: formatBytes(compressedBytes) },
      fix: 'Downscale oversized images or re-encode audio to keep the ZIP under 2 MB when possible.',
      tone: 'warn',
      notice: true,
    });
  }

  checks.push({
    label: 'Uncompressed size',
    value: uncompressedBytes > uncompressedLimitBytes
      ? '{size} exceeds the {limit} MB uncompressed limit'
      : '{size} of {limit} MB',
    vars: { size: formatBytes(uncompressedBytes), limit: XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB },
    ...(uncompressedBytes > uncompressedLimitBytes
      ? {
        fix: 'Compress or remove oversized assets so uncompressed files stay under {limit} MB.',
        fixVars: { limit: XIAOHONGSHU_UNCOMPRESSED_LIMIT_MB },
      }
      : {}),
    tone: uncompressedBytes <= uncompressedLimitBytes ? 'ok' : 'fail',
  });

  if (oversizedTextFiles.length > 0 || totalTextBytes > XIAOHONGSHU_MAX_TOTAL_TEXT_BYTES) {
    checks.push({
      label: 'Text budget',
      value: oversizedTextFiles.length > 0
        ? '{files} exceeds the 2 MB per-file text budget'
        : 'Combined text files ({size}) exceed the 5 MB limit',
      vars: oversizedTextFiles.length > 0
        ? { files: oversizedTextFiles.slice(0, 3).join(', ') }
        : { size: formatBytes(totalTextBytes) },
      fix: 'Keep each HTML/CSS/JS/JSON file under 2 MB and total text files under 5 MB; keep images as separate files instead of Base64 in JS.',
      tone: 'fail',
    });
  }

  const unsafePaths = entries
    .filter(e => e.name.includes('\\') || e.name.startsWith('/') || e.name.split('/').includes('..'))
    .map(e => e.name);
  const hasSingleRootIndex = entries.some(e => e.name === 'index.html') && htmlEntryCount === 1;
  checks.push(hasSingleRootIndex && !unsafePaths.length
    ? { label: 'Entry', value: 'index.html at the root of the zip', tone: 'ok' }
    : {
      label: 'Entry',
      value: !hasSingleRootIndex
        ? 'index.html must sit at the root of the zip'
        : 'Unsupported ZIP entry paths: {files}',
      ...(unsafePaths.length ? { vars: { files: unsafePaths.slice(0, 3).join(', ') } } : {}),
      fix: 'Keep exactly one index.html directly at the zip root with forward-slash relative paths only.',
      tone: 'fail',
    });

  const hasVfsPacks = entries.some(e => /^_om_packs\//i.test(e.name) || /\.ompack$/i.test(e.name));
  if (hasVfsPacks) {
    checks.push({
      label: 'Unsupported files',
      value: 'VFS .ompack packs and vfs.js are not supported on Xiaohongshu',
      fix: 'Export with ?bundle=es2017 (VFS disabled) and keep total files at 500 or fewer.',
      tone: 'fail',
    });
  } else if (unsupportedFiles.length > 0) {
    checks.push({
      label: 'Unsupported files',
      value: 'Builder Hub rejects unsupported file type(s): {files}',
      vars: { files: unsupportedFiles.slice(0, 3).join(', ') },
      fix: 'Use only .html, .css, .js, images (.png/.jpg/.webp/.gif/.svg), .woff/.woff2, and .json; convert audio to Web Audio synthesis or Base64 JS modules under 1 MB each.',
      tone: 'fail',
    });
  }

  if (entries.length > XIAOHONGSHU_MAX_FILES) {
    checks.push({
      label: 'File count',
      value: '{count} files exceed the {limit} file limit',
      vars: { count: entries.length, limit: XIAOHONGSHU_MAX_FILES },
      fix: 'Merge small JSON or asset files so the package has 500 files or fewer.',
      tone: 'fail',
    });
  }

  let remainingInlineScripts = 0;
  let hasModuleTag = false;
  let hasImportMapTag = false;
  for (const match of htmlScriptMatchesOutsideComments(finalHtml)) {
    const attrs = match[1] ?? '';
    const src = readTagAttr(attrs, 'src');
    const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (type === 'importmap') {
      hasImportMapTag = true;
      continue;
    }
    if (type === 'module') hasModuleTag = true;
    if (src === null && (!type || /^(?:text\/javascript|module|application\/javascript)$/i.test(type))) {
      remainingInlineScripts += 1;
    }
  }
  const hasModulePreload = /<link\b[^>]*rel\s*=\s*(?:"[^"]*\bmodulepreload\b[^"]*"|'[^']*\bmodulepreload\b[^']*'|modulepreload)/i.test(
    stripHtmlCommentsAndContainers(finalHtml),
  );
  const inlineHandlers = countHtmlInlineHandlers(finalHtml);

  checks.push(remainingInlineScripts > 0
    ? {
      label: 'Inline scripts',
      value: '{count} inline script(s) left; Builder Hub rejects inline scripts',
      vars: { count: remainingInlineScripts },
      fix: 'Move every inline <script> block into an external .js file referenced by src.',
      tone: 'fail',
    }
    : { label: 'Inline scripts', value: 'Moved {count} script(s) into files', vars: { count: splitScriptCount }, tone: 'ok' });

  if (inlineHandlers > 0) {
    checks.push({
      label: 'Inline event handlers',
      value: '{count} onclick-style attribute(s) left; Builder Hub may reject them',
      vars: { count: inlineHandlers },
      fix: 'Replace inline on* attributes (like onclick) with addEventListener in an external .js file.',
      tone: 'fail',
    });
  }

  const badEs2017: string[] = [];
  const dynamicEvalFiles: string[] = [];
  const jsNetworkHosts: string[] = [];
  let hasModuleSyntax = false;
  for (const js of jsEntries) {
    const audit = inspectXiaohongshuJs(js.code);
    if (!audit.es2017ScriptOk) badEs2017.push(js.name);
    if (audit.hasModuleSyntax) hasModuleSyntax = true;
    if (audit.usesDynamicEval) dynamicEvalFiles.push(js.name);
    jsNetworkHosts.push(...audit.networkHosts);
  }

  const hasEsModules = hasModuleTag || hasImportMapTag || hasModulePreload || hasModuleSyntax;
  checks.push(hasEsModules
    ? {
      label: 'ES modules',
      value: 'Module scripts or import maps are not allowed in Xiaohongshu Mini Tools',
      fix: 'Bundle ES modules and import maps into classic ES2017 scripts without type="module" or importmap.',
      tone: 'fail',
    }
    : { label: 'ES modules', value: 'Classic script bundle', tone: 'ok' });

  checks.push(badEs2017.length > 0
    ? {
      label: 'ES2017',
      value: '{count} script(s) use syntax newer than ES2017: {files}',
      vars: { count: badEs2017.length, files: badEs2017.slice(0, 3).join(', ') },
      fix: 'Export through /export?bundle=es2017 or rewrite syntax like ?., ??, catch {}, and object spread to ES2017.',
      tone: 'fail',
    }
    : { label: 'ES2017', value: 'Verified {count} ES2017 script(s)', vars: { count: jsEntries.length }, tone: 'ok' });

  if (dynamicEvalFiles.length > 0) {
    checks.push({
      label: 'Dynamic code',
      value: 'eval or new Function found in {files}',
      vars: { files: dynamicEvalFiles.slice(0, 3).join(', ') },
      fix: 'Replace eval() and new Function() with static functions or JSON data.',
      tone: 'fail',
    });
  }

  checks.push(missing.length
    ? {
      label: 'Local files',
      value: '{count} file(s) could not be read: {files}',
      vars: { count: missing.length, files: missing.slice(0, 3).join(', ') },
      fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
      tone: 'fail',
    }
    : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: inlinedCount }, tone: 'ok' });

  const external = xiaohongshuExternalHosts({
    htmlTexts,
    cssTexts,
    svgTexts,
    jsonTexts,
    jsNetworkHosts,
  });
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.',
      tone: 'fail',
    }
    : { label: 'External resources', value: 'None', tone: 'ok' });

  return { checks, limitBytes: compressLimitBytes };
}

function platformZipChecks(
  target: Exclude<GamePackageTarget, 'playable' | 'taptap-store'>,
  bytes: number,
  html: string,
  fileCount: number,
  missing: string[],
  splitInfo?: { scripts: number; inlineHandlers: number },
  options: PlatformPackageOptions & { folder?: string; playgama?: PlaygamaZipMeta } = {},
): { checks: GamePackageCheck[]; limitBytes?: number } {
  const checks: GamePackageCheck[] = [];
  const limitMb = PLATFORM_LIMIT_MB[target];
  checks.push(limitMb
    ? {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(bytes), limit: limitMb },
      ...(bytes > limitMb * 1024 * 1024
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: limitMb },
        }
        : {}),
      tone: bytes <= limitMb * 1024 * 1024 ? 'ok' : 'fail',
    }
    : { label: 'Package size', value: '{size}', vars: { size: formatBytes(bytes) }, tone: 'ok' });
  if (target === 'taptap') {
    checks.push({ label: 'Entry', value: '{folder}/index.html: one game folder at the root of the zip', vars: { folder: options.folder ?? '' }, tone: 'ok' });
    checks.push(options.orientation
      ? { label: 'Screen orientation', value: options.orientation === 'portrait' ? 'Portrait: choose portrait when uploading' : 'Landscape: choose landscape when uploading', tone: 'ok', notice: true }
      : { label: 'Screen orientation', value: 'Unknown: choose the one the game is built for when uploading', tone: 'warn', notice: true });
  } else if (target === 'playgama') {
    const pg = options.playgama;
    checks.push(pg && !pg.configValid
      ? {
        label: 'Entry',
        value: 'playgama-bridge-config.json is invalid JSON',
        fix: 'Fix playgama-bridge-config.json so it is a valid JSON object, then rebuild.',
        tone: 'fail',
      }
      : { label: 'Entry', value: 'index.html and playgama-bridge-config.json at the root of the zip', tone: 'ok' });
    checks.push(pg?.bridgeSdkOk
      ? { label: 'Playgama Bridge SDK', value: 'Injected Bridge SDK v2 and OpenGame adapter in <head>', tone: 'ok' }
      : {
        label: 'Playgama Bridge SDK',
        value: 'Missing Playgama Bridge SDK script',
        fix: 'Ensure index.html has a valid <head> tag and rebuild so Bridge SDK can be injected.',
        tone: 'fail',
      });
    checks.push(pg && pg.nonAsciiPaths.length > 0
      ? {
        label: 'File names',
        value: '{count} file(s) use non-ASCII names: {files}',
        vars: { count: pg.nonAsciiPaths.length, files: pg.nonAsciiPaths.slice(0, 3).join(', ') },
        fix: 'Rename non-ASCII file paths to Latin/ASCII characters, then rebuild.',
        tone: 'fail',
      }
      : { label: 'File names', value: 'All file names use ASCII characters', tone: 'ok' });
  } else if (target === 'openpaas' && (options.openpaasRuntime3Status === 'ready-port' || options.openpaasRuntime3Status === 'ready-root')) {
    checks.push({ label: 'Entry', value: 'main.js at the root of the zip (Runtime 3)', tone: 'ok' });
  } else if (target === 'openpaas' && options.openpaasFromPortDir) {
    if (options.openpaasRuntime3Status !== 'missing-entry') {
      checks.push({ label: 'Entry', value: 'main.js at the root of the zip (Runtime 3)', tone: 'ok' });
    }
  } else {
    checks.push({ label: 'Entry', value: 'index.html at the root of the zip', tone: 'ok' });
  }
  if (splitInfo) {
    checks.push({ label: 'Inline scripts', value: 'Moved {count} script(s) into files', vars: { count: splitInfo.scripts }, tone: 'ok' });
    if (splitInfo.inlineHandlers) {
      checks.push({ label: 'Inline event handlers', value: '{count} onclick-style attribute(s) left; Builder Hub may reject them', vars: { count: splitInfo.inlineHandlers }, tone: 'warn' });
    }
    checks.push({ label: 'ES2017', value: 'Not converted; Builder Hub checks it on upload', tone: 'warn' });
  }
  if (target === 'openpaas') {
    const bridgeIncluded = Boolean(options.openpaasBridgeIncluded);
    checks.push(bridgeIncluded
      ? { label: 'OpenPaaS Ads bridge', value: 'openpaas-ads-bridge.js and publish/ads-config.json included', tone: 'ok' }
      : { label: 'OpenPaaS Ads bridge', value: 'Missing openpaas-ads-bridge.js or publish/ads-config.json', tone: 'fail' });
    checks.push(openPaaSRuntime3Check(options.openpaasRuntime3Status ?? 'missing-entry'));
    const configuredCount = options.openpaasConfiguredCount ?? 0;
    checks.push(configuredCount > 0
      ? { label: 'OpenPaaS ad units', value: '{count} ad unit ID(s) bound', vars: { count: configuredCount }, tone: 'ok', notice: true }
      : { label: 'OpenPaaS ad units', value: 'No adUnitId set yet: ad calls stay disabled until configured', tone: 'warn', notice: true });
  }
  checks.push(missing.length
    ? {
      label: 'Local files',
      value: '{count} file(s) could not be read: {files}',
      vars: { count: missing.length, files: missing.slice(0, 3).join(', ') },
      fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
      tone: 'fail',
    }
    : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: fileCount }, tone: 'ok' });
  const external = target === 'playgama'
    ? (options.playgama?.externalHosts ?? [])
    : target === 'openpaas' && options.openpaasFromPortDir
      ? (options.openpaasExternalHosts ?? [])
      : [...new Set([...externalHosts(html, []), ...(options.openpaasExternalHosts ?? [])])];
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      ...(target === 'itch' || target === 'taptap' ? {} : { fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.' }),
      tone: target === 'itch' || target === 'taptap' ? 'warn' : 'fail',
    }
    : { label: 'External resources', value: target === 'playgama' ? 'None besides Playgama Bridge SDK' : 'None', tone: 'ok' });
  if (target === 'playgama') {
    checks.push(options.playgama?.hasAdHooks
      ? { label: 'In-game ads', value: 'Interstitial or rewarded ad calls detected', tone: 'ok' }
      : { label: 'In-game ads', value: 'No ad calls detected yet; add OpenDesignGameSDK.ads.showInterstitial() at pauses before submitting', tone: 'warn', notice: true });
  }
  return { checks, limitBytes: limitMb ? limitMb * 1024 * 1024 : undefined };
}

export function buildPlatformZip(
  loaded: LoadedGameHtml,
  target: Exclude<GamePackageTarget, 'playable' | 'taptap' | 'taptap-store' | 'openpaas'>,
  slug: string,
  options?: { placements?: readonly GameAdPlacement[] },
): GamePackageResult {
  let html = loaded.html;
  let files: Array<{ name: string; data: Uint8Array | string }> = [{ name: 'index.html', data: loaded.html }];
  let splitCount = 0;
  let playgama: PlaygamaZipMeta | undefined;
  if (target === 'xiaohongshu') {
    const split = splitInlineScripts(loaded.html);
    html = split.html;
    files = [{ name: 'index.html', data: split.html }, ...split.scripts];
    splitCount = split.scripts.length;
  } else if (target === 'playgama') {
    const prepared = preparePlaygamaZipEntries(loaded.html, new Map(), {
      ...options,
      gameId: slug,
    });
    html = prepared.html;
    files = prepared.entries;
    playgama = prepared.meta;
  }
  const data = zipStore(files);
  const { checks, limitBytes } = target === 'xiaohongshu'
    ? evaluateXiaohongshuChecks(files, data.length, loaded.missing, splitCount, loaded.inlined)
    : platformZipChecks(target, data.length, html, loaded.inlined, loaded.missing, undefined, { playgama });
  return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

/**
 * Builds a complete, Deflate-compressed platform zip from `/motion-api/games/:id/export`
 * (bundling `_shared-assets/...` and rewriting local Studio URLs), falling back to raw directory
 * or single-HTML inlining only when `/export` is unavailable (`404`/`405`/`501`).
 */
export interface PlatformPackageOptions {
  orientation?: 'portrait' | 'landscape';
  placements?: readonly GameAdPlacement[];
  openpaasUnits?: OpenPaaSExportUnits;
  openpaasConfiguredCount?: number;
  openpaasBridgeIncluded?: boolean;
  openpaasRuntime3Status?: OpenPaaSRuntime3Status;
  openpaasFromPortDir?: boolean;
  openpaasExternalHosts?: string[];
}

async function loadGameAdsPlacements(gameId: string, fetchImpl: typeof fetch): Promise<readonly GameAdPlacement[]> {
  try {
    const res = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}`, { cache: 'no-store' });
    if (!res.ok) return [];
    interface GameMetaPayload {
      ads?: { placements?: GameAdPlacement[] };
      sdk?: { ads?: { placements?: GameAdPlacement[] } };
    }
    const data = await res.json() as GameMetaPayload & { game?: GameMetaPayload };
    const placements = data?.sdk?.ads?.placements
      ?? data?.ads?.placements
      ?? data?.game?.sdk?.ads?.placements
      ?? data?.game?.ads?.placements;
    return Array.isArray(placements) ? placements : [];
  } catch {
    return [];
  }
}

/** Folder name inside the TapTap zip: ASCII, as the upload preflight lists it. */
export function taptapFolderName(slug: string): string {
  return slug.replace(/[^a-z0-9-]/gi, '-').replace(/^-+|-+$/g, '') || 'game';
}

/**
 * TapTap H5 (`taptap-cli upload-h5-package`, https://developer.taptap.cn/v3/cli/command-reference/): the zip root holds
 * exactly one game folder with index.html directly inside it; index.html at the root fails parsing with
 * INVALID_ROOT_DIRECTORY. TapTap publishes no H5 size limit (checked 2026-11-30); its upload preflight reports problems.
 */
function inTaptapFolder(entries: Array<{ name: string; data: Uint8Array | string }>, folder: string) {
  return [{ name: `${folder}/`, data: new Uint8Array() }, ...entries.map(entry => ({ name: `${folder}/${entry.name}`, data: entry.data }))];
}

export async function buildPlatformPackage(
  gameId: string,
  target: Exclude<GamePackageTarget, 'playable' | 'taptap-store'>,
  slug: string,
  fetchImpl: typeof fetch = fetch,
  options: PlatformPackageOptions = {},
): Promise<GamePackageResult> {
  if (target === 'crazygames') {
    let exported: LoadedGameDirectory | null;
    try {
      exported = await loadGameExport(gameId, fetchImpl);
    } catch (error) {
      if (error instanceof GameExportTooLargeError) {
        throw new GameExportTooLargeError(
          `Game export exceeds Studio’s ${CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB} MiB export cap (CrazyGames Full Launch allows up to ${CRAZYGAMES_TOTAL_LIMIT_MB} MB total with <= ${CRAZYGAMES_INITIAL_LIMIT_MB} MB initial download). Compress large images, audio, or 3D models to export from Studio, or package the project directory externally.`,
        );
      }
      throw error;
    }
    const loaded = exported ?? (await loadGameDirectory(gameId, fetchImpl)) ?? (await loadGameHtml(gameId, fetchImpl));
    return buildCrazyGamesPackageFromLoaded(slug, loaded);
  }
  const folder = target === 'taptap' ? taptapFolderName(slug) : undefined;
  let openpaasBundle: { bridgeJs: string; configJson: string; configuredCount: number } | undefined;
  if (target === 'openpaas') {
    const placements = await loadGameAdsPlacements(gameId, fetchImpl);
    const config = buildOpenPaaSAdsConfig({ placements, ...(options.openpaasUnits ?? {}) });
    openpaasBundle = {
      bridgeJs: buildOpenPaaSBridgeScript({ placements, ...(options.openpaasUnits ?? {}) }),
      configJson: `${JSON.stringify(config, null, 2)}\n`,
      configuredCount: countConfiguredOpenPaaSUnits(config),
    };
  }
  const checkOptions = {
    ...options,
    folder,
    openpaasConfiguredCount: openpaasBundle?.configuredCount,
    openpaasBridgeIncluded: Boolean(openpaasBundle),
  };
  if (openpaasBundle) {
    const portDir = await loadOpenPaaSPortDirectory(gameId, fetchImpl);
    if (portDir) {
      const entries: Array<{ name: string; data: Uint8Array | string }> = [
        { name: OPENPAAS_BRIDGE_SCRIPT_FILE, data: openpaasBundle.bridgeJs },
        { name: OPENPAAS_ADS_CONFIG_FILE, data: openpaasBundle.configJson },
      ];
      for (const [rel, bytes] of portDir.files) {
        const lower = rel.toLowerCase();
        if (lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) continue;
        entries.push({ name: rel, data: bytes });
      }
      const { status, missingRequires, externalHosts: portExternalHosts } = classifyOpenPaaSRuntime3Port(portDir.files, portDir.smokePassed);
      const entryNames = new Set(entries.map(item => item.name));
      const verifiedPortOptions = {
        ...checkOptions,
        openpaasFromPortDir: true,
        openpaasRuntime3Status: status,
        openpaasExternalHosts: portExternalHosts,
        openpaasBridgeIncluded: entryNames.has(OPENPAAS_BRIDGE_SCRIPT_FILE)
          && entryNames.has(OPENPAAS_ADS_CONFIG_FILE),
      };
      const missing = [...new Set([...portDir.missing, ...missingRequires, ...findUnresolvedStudioUrls(entries)])];
      const data = await zipDeflate(entries);
      const { checks, limitBytes } = platformZipChecks(target, data.length, '', entries.length, missing, undefined, verifiedPortOptions);
      return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
    }
  }
  const exportOptions = target === 'xiaohongshu' ? { target, bundle: 'es2017' as const } : { target };
  const directory = (await loadGameExport(gameId, fetchImpl, exportOptions)) ?? (await loadGameDirectory(gameId, fetchImpl));
  if (directory) {
    let entries: Array<{ name: string; data: Uint8Array | string }> = [];
    let html = directory.html;
    let splitCount = 0;
    let playgama: PlaygamaZipMeta | undefined;
    if (target === 'xiaohongshu') {
      const taken = new Set(directory.files.keys());
      const hasInline = htmlScriptMatchesOutsideComments(html).some(m => {
        const attrs = m[1] ?? '';
        if (readTagAttr(attrs, 'src') !== null) return false;
        const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
        return !type || /^(?:text\/javascript|module|application\/javascript)$/i.test(type);
      });
      if (hasInline) {
        const split = splitInlineScripts(html, taken);
        html = split.html;
        entries.push({ name: 'index.html', data: html });
        for (const script of split.scripts) entries.push({ name: script.name, data: script.data });
        splitCount = split.scripts.length;
      } else {
        entries.push({ name: 'index.html', data: html });
        splitCount = [...directory.files.keys()].filter(name => /^script-\d+\.js$/i.test(name)).length;
      }
      for (const [rel, bytes] of directory.files) {
        if (rel === 'index.html') continue;
        entries.push({ name: rel, data: bytes });
      }
    } else if (target === 'playgama') {
      const needsPlaygamaMeta = !directory.files.has(PLAYGAMA_BRIDGE_CONFIG_FILE)
        || !directory.files.has(PLAYGAMA_ADAPTER_SCRIPT_FILE);
      const placements = options.placements ?? (
        needsPlaygamaMeta ? await loadGameAdsPlacements(gameId, fetchImpl) : undefined
      );
      const prepared = preparePlaygamaZipEntries(
        html,
        directory.files,
        {
          gameId,
          ...(placements && placements.length > 0 ? { placements } : {}),
        },
      );
      html = prepared.html;
      entries = prepared.entries;
      playgama = prepared.meta;
    } else if (openpaasBundle) {
      // Restore loose CommonJS dependencies that the browser VFS pack optimizer moved into `_om_packs/`
      // so a dual-runtime root `main.js` can still `require('./levels.json')` directly on Runtime 3.
      if (directory.files.has('_om_packs/vfs.js') && directory.files.has('main.js') && !isModuleScriptForPath(html, './main.js')) {
        const initialGraph = inspectOpenPaaSPortGraph(directory.files);
        if (initialGraph && initialGraph.missingRequirePairs.length > 0) {
          const rawDir = await loadGameDirectory(gameId, fetchImpl);
          if (rawDir) restoreOpenPaaSVfsRequires(directory.files, rawDir.files, initialGraph);
        }
      }
      html = injectOpenPaaSBridgeHtml(html);
      entries.push({ name: 'index.html', data: html });
      entries.push({ name: OPENPAAS_BRIDGE_SCRIPT_FILE, data: openpaasBundle.bridgeJs });
      entries.push({ name: OPENPAAS_ADS_CONFIG_FILE, data: openpaasBundle.configJson });
      for (const [rel, bytes] of directory.files) {
        const lower = rel.toLowerCase();
        if (lower === 'index.html' || lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) continue;
        entries.push({ name: rel, data: bytes });
      }
    } else {
      entries.push({ name: 'index.html', data: html });
      for (const [rel, bytes] of directory.files) {
        if (rel === 'index.html') continue;
        entries.push({ name: rel, data: bytes });
      }
    }
    let openpaasRuntime3Status: OpenPaaSRuntime3Status | undefined;
    let openpaasRootLoadsBridge = false;
    let openpaasRootMissingRequires: string[] = [];
    let openpaasRootExternalHosts: string[] = [];
    if (target === 'openpaas') {
      const rootMain = directory.files.get('main.js');
      if (rootMain && !isModuleScriptForPath(html, './main.js')) {
        const graph = inspectOpenPaaSPortGraph(directory.files);
        if (
          graph
          && graph.mainCheck.validSyntax
          && !graph.hasModuleSyntaxError
          && !graph.mainCheck.hasEsmSyntax
          && !graph.hasModuleEsmSyntax
          && graph.loadsBridgeBeforeCanvas
          && graph.usesSudApi
        ) {
          openpaasRootMissingRequires = graph.missingRequires;
          openpaasRootExternalHosts = graph.externalHosts;
          openpaasRuntime3Status = graph.missingRequires.length === 0 ? 'ready-root' : 'smoke-unverified';
          openpaasRootLoadsBridge = true;
        } else {
          openpaasRuntime3Status = 'missing-entry';
        }
      } else {
        openpaasRuntime3Status = 'missing-entry';
      }
    }
    const entryNames = new Set(entries.map(item => item.name));
    const verifiedCheckOptions = {
      ...checkOptions,
      playgama,
      openpaasRuntime3Status,
      openpaasExternalHosts: target === 'openpaas' ? openpaasRootExternalHosts : undefined,
      openpaasBridgeIncluded: target === 'openpaas'
        && entryNames.has(OPENPAAS_BRIDGE_SCRIPT_FILE)
        && entryNames.has(OPENPAAS_ADS_CONFIG_FILE)
        && hasExecutableBridgeScript(html, `./${OPENPAAS_BRIDGE_SCRIPT_FILE}`)
        && (openpaasRuntime3Status !== 'ready-root' || openpaasRootLoadsBridge),
    };
    const missing = [
      ...new Set([
        ...directory.missing,
        ...openpaasRootMissingRequires,
        ...findUnresolvedStudioUrls(entries),
        ...(target === 'xiaohongshu' ? collectMissingRefsForXiaohongshu(entries) : []),
      ]),
    ];
    const data = await zipDeflate(folder ? inTaptapFolder(entries, folder) : entries);
    const { checks, limitBytes } = target === 'xiaohongshu'
      ? evaluateXiaohongshuChecks(entries, data.length, missing, splitCount, directory.fileCount)
      : platformZipChecks(target, data.length, html, directory.fileCount, missing, undefined, verifiedCheckOptions);
    return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
  }

  const loaded = await loadGameHtml(gameId, fetchImpl);
  let html = loaded.html;
  let files: Array<{ name: string; data: Uint8Array | string }> = [{ name: 'index.html', data: loaded.html }];
  let splitCount = 0;
  let playgama: PlaygamaZipMeta | undefined;
  if (target === 'xiaohongshu') {
    const split = splitInlineScripts(loaded.html);
    html = split.html;
    files = [{ name: 'index.html', data: split.html }, ...split.scripts];
    splitCount = split.scripts.length;
  } else if (target === 'playgama') {
    const placements = options.placements ?? await loadGameAdsPlacements(gameId, fetchImpl);
    const prepared = preparePlaygamaZipEntries(
      loaded.html,
      new Map(),
      {
        gameId,
        ...(placements.length > 0 ? { placements } : {}),
      },
    );
    html = prepared.html;
    files = prepared.entries;
    playgama = prepared.meta;
  } else if (openpaasBundle) {
    html = injectOpenPaaSBridgeHtml(html);
    files = [
      { name: 'index.html', data: html },
      { name: OPENPAAS_BRIDGE_SCRIPT_FILE, data: openpaasBundle.bridgeJs },
      { name: OPENPAAS_ADS_CONFIG_FILE, data: openpaasBundle.configJson },
    ];
  }
  const fileNames = new Set(files.map(item => item.name));
  const verifiedFallbackOptions = {
    ...checkOptions,
    playgama,
    openpaasRuntime3Status: target === 'openpaas' ? ('missing-entry' as OpenPaaSRuntime3Status) : undefined,
    openpaasBridgeIncluded: target === 'openpaas'
      && fileNames.has(OPENPAAS_BRIDGE_SCRIPT_FILE)
      && fileNames.has(OPENPAAS_ADS_CONFIG_FILE)
      && hasExecutableBridgeScript(html, `./${OPENPAAS_BRIDGE_SCRIPT_FILE}`),
  };
  const missing = [...new Set([...loaded.missing, ...findUnresolvedStudioUrls(files)])];
  const data = await zipDeflate(folder ? inTaptapFolder(files, folder) : files);
  const { checks, limitBytes } = target === 'xiaohongshu'
    ? evaluateXiaohongshuChecks(files, data.length, missing, splitCount, loaded.inlined)
    : platformZipChecks(target, data.length, html, loaded.inlined, missing, undefined, verifiedFallbackOptions);
  return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

const COVER_ARTIFACT_RE = /^assets\/cover\.(?:png|webp|jpe?g)$/i;
const STUDIO_TEXT_ENTRY_RE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest)$/i;

function toPlayableDataUri(relPath: string, bytes: Uint8Array, suffix = ''): string {
  const hashOnly = suffix.includes('#') ? suffix.slice(suffix.indexOf('#')) : '';
  return `data:${playableMimeType(relPath)};base64,${bytesToBase64(bytes)}${hashOnly}`;
}

function buildPlayableAssetMapShim(assetMap: Record<string, string>, options: { patchXhr?: boolean } = {}): string {
  const serialized = JSON.stringify(assetMap).replace(/</g, '\\u003c');
  const lines = [
    '(function(){',
    `var M=window.__OM_ASSETS__=${serialized};`,
    'function B(){var b=(typeof document!=="undefined"&&document.baseURI)||(typeof location!=="undefined"&&location.href)||"";if(!/^(?:https?|file):/i.test(b))return null;try{return new URL("./",b);}catch(e){return null;}}',
    'function K(u){',
    'var r=typeof u==="string"?u:(u&&typeof u==="object"?(typeof u.href==="string"?u.href:(typeof u.url==="string"?u.url:"")):"");',
    'if(!r||/^(?:data:|blob:|mailto:|javascript:|about:|#)/i.test(r))return null;',
    'var s="";',
    'if(/^(?:[a-z][a-z0-9+.-]*:|\\/\\/)/i.test(r)){',
    'if(!/^(?:https?:|file:|\\/\\/)/i.test(r))return null;',
    'var bp=B();if(!bp)return null;',
    'try{var pu=new URL(r,bp);',
    'if(pu.protocol!==bp.protocol)return null;',
    'if(pu.protocol!=="file:"?pu.origin!==bp.origin:pu.host!==bp.host)return null;',
    'if(pu.pathname.indexOf(bp.pathname)!==0)return null;',
    's=pu.pathname.slice(bp.pathname.length);}catch(e){return null;}',
    '}else if(r.charAt(0)==="/"){',
    'var bp2=B(),p0=r.split(/[?#]/)[0];',
    'if(bp2&&bp2.pathname!=="/"&&p0.indexOf(bp2.pathname)===0){s=p0.slice(bp2.pathname.length);}else{s=p0.replace(/^\\/+/,"");}',
    '}else{s=r.split(/[?#]/)[0].replace(/^\\.\\//,"").replace(/^\\/+/,"");}',
    'var p=s.split("/"),o=[];for(var i=0;i<p.length;i++){if(!p[i]||p[i]===".")continue;if(p[i]===".."){if(o.length)o.pop();}else{try{o.push(decodeURIComponent(p[i]));}catch(e){o.push(p[i]);}}}',
    'var k=o.join("/");return Object.prototype.hasOwnProperty.call(M,k)?M[k]:null;}',
    'function RS(v){if(typeof v!=="string"||!v.trim())return v;',
    'var out=[],i=0,n=v.length;while(i<n){while(i<n&&(v[i]===","||/\\s/.test(v[i])))i++;if(i>=n)break;',
    'var us=i;if(/^data:/i.test(v.slice(i))){while(i<n&&v[i]!==",")i++;if(i<n&&v[i]===",")i++;while(i<n&&v[i]!==","&&!/\\s/.test(v[i]))i++;var u0=v.slice(us,i);var ds=i;while(i<n&&v[i]!==",")i++;out.push(u0+v.slice(ds,i));continue;}',
    'while(i<n&&v[i]!==","&&!/\\s/.test(v[i]))i++;var rawU=v.slice(us,i);var ds2=i;while(i<n&&v[i]!==",")i++;var desc=v.slice(ds2,i).trim();var mapped=K(rawU);out.push((mapped||rawU)+(desc?" "+desc:""));}',
    'return out.join(", ");}',
    'function W(P,withSrcset){if(!P||!P.prototype)return;var d=Object.getOwnPropertyDescriptor(P.prototype,"src"),ds=withSrcset?Object.getOwnPropertyDescriptor(P.prototype,"srcset"):null,sa=P.prototype.setAttribute;',
    'if(d&&d.set){Object.defineProperty(P.prototype,"src",{configurable:true,enumerable:true,get:d.get,set:function(v){var r=K(v);return d.set.call(this,r||v);}});}',
    'if(ds&&ds.set){Object.defineProperty(P.prototype,"srcset",{configurable:true,enumerable:true,get:ds.get,set:function(v){return ds.set.call(this,RS(v));}});}',
    'if(sa){P.prototype.setAttribute=function(n,v){var ln=String(n).toLowerCase();if(ln==="src"||ln==="poster"){var r=K(v);if(r)return sa.call(this,n,r);}else if(withSrcset&&ln==="srcset"){return sa.call(this,n,RS(String(v)));}return sa.call(this,n,v);};}}',
    'W(typeof HTMLImageElement!=="undefined"&&HTMLImageElement,true);',
    'W(typeof HTMLMediaElement!=="undefined"&&HTMLMediaElement,false);',
    'W(typeof HTMLSourceElement!=="undefined"&&HTMLSourceElement,true);',
    'var OA=typeof Audio==="function"?Audio:(typeof window.Audio==="function"?window.Audio:null);',
    'if(OA){W(OA,false);var NA=function Audio(u){if(arguments.length){var r=K(u);return new OA(r||u);}return new OA();};NA.prototype=OA.prototype;try{window.Audio=NA;}catch(e){}try{if(typeof globalThis!=="undefined")globalThis.Audio=NA;}catch(e){}}',
    'var OI=typeof Image==="function"?Image:(typeof window.Image==="function"?window.Image:null);',
    'if(OI){W(OI,true);var NI=function Image(w,h){var el=arguments.length===0?new OI():(arguments.length===1?new OI(w):new OI(w,h));return el;};NI.prototype=OI.prototype;try{window.Image=NI;}catch(e){}try{if(typeof globalThis!=="undefined")globalThis.Image=NI;}catch(e){}}',
    'if(typeof window.fetch==="function"){var OF=window.fetch.bind(window);window.fetch=function(input,init){',
    'var d=K(input);if(!d)return OF(input,init);',
    'var c=d.indexOf(","),meta=d.slice(5,c),b64=d.slice(c+1),mime=meta.split(";")[0]||"application/octet-stream";',
    'var bin=atob(b64),arr=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);',
    'return Promise.resolve(new Response(arr,{status:200,headers:{"Content-Type":mime}}));};}',
  ];
  if (options.patchXhr !== false) {
    lines.push(
      'var X=typeof XMLHttpRequest==="function"?XMLHttpRequest:(typeof window.XMLHttpRequest==="function"?window.XMLHttpRequest:null);',
      'if(X&&X.prototype&&typeof X.prototype.open==="function"){var OX=X.prototype.open;X.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);var r=K(u);if(r)a[1]=r;return OX.apply(this,a);};}',
    );
  }
  lines.push('})();');
  return lines.join('');
}

function splitSrcsetCandidates(srcset: string): Array<{ url: string; descriptor: string }> {
  const out: Array<{ url: string; descriptor: string }> = [];
  let i = 0;
  const n = srcset.length;
  while (i < n) {
    while (i < n && (srcset[i] === ',' || /\s/.test(srcset[i]))) i += 1;
    if (i >= n) break;
    const urlStart = i;
    if (/^data:/i.test(srcset.slice(i))) {
      while (i < n && srcset[i] !== ',') i += 1;
      if (i < n && srcset[i] === ',') i += 1;
      while (i < n && srcset[i] !== ',' && !/\s/.test(srcset[i])) i += 1;
      const url = srcset.slice(urlStart, i);
      const descStart = i;
      while (i < n && srcset[i] !== ',') i += 1;
      out.push({ url, descriptor: srcset.slice(descStart, i).trim() });
      continue;
    }
    while (i < n && srcset[i] !== ',' && !/\s/.test(srcset[i])) i += 1;
    const url = srcset.slice(urlStart, i);
    const descStart = i;
    while (i < n && srcset[i] !== ',') i += 1;
    out.push({ url, descriptor: srcset.slice(descStart, i).trim() });
  }
  return out;
}

function rewriteHtmlSrcset(
  srcset: string,
  fromFile: string,
  files: ReadonlyMap<string, Uint8Array>,
  bundled: Set<string>,
  missing: Set<string>,
): { value: string; changed: boolean } {
  const candidates = splitSrcsetCandidates(srcset);
  if (!candidates.length) return { value: srcset, changed: false };
  let changed = false;
  const parts = candidates.map(({ url, descriptor }) => {
    if (!url || !isLocal(url)) return descriptor ? `${url} ${descriptor}` : url;
    const { pathPart, suffix } = splitUrlSuffix(url);
    const rel = resolveDirRelPath(fromFile, pathPart);
    const bytes = rel ? files.get(rel) : undefined;
    if (!rel || !bytes) {
      missing.add(rel ?? pathPart);
      return descriptor ? `${url} ${descriptor}` : url;
    }
    bundled.add(rel);
    changed = true;
    const uri = toPlayableDataUri(rel, bytes, suffix);
    return descriptor ? `${uri} ${descriptor}` : uri;
  });
  return { value: parts.join(', '), changed };
}

function hasSubdirBasenameMatch(files: ReadonlyMap<string, Uint8Array>, bareName: string): boolean {
  if (!bareName || bareName.includes('/')) return false;
  const suffix = `/${bareName}`;
  for (const key of files.keys()) {
    if (key.endsWith(suffix)) return true;
  }
  return false;
}

function collectDirectoryTextEntries(files: ReadonlyMap<string, Uint8Array>): Array<{ name: string; data: Uint8Array }> {
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  for (const [name, data] of files) {
    if (STUDIO_TEXT_ENTRY_RE.test(name)) entries.push({ name, data });
  }
  return entries;
}

function hasDynamicPathForFile(jsSources: readonly string[], relPath: string): boolean {
  const slash = relPath.lastIndexOf('/');
  const dirPrefix = slash >= 0 ? relPath.slice(0, slash + 1) : '';
  const dot = relPath.lastIndexOf('.');
  const ext = dot >= 0 ? relPath.slice(dot) : '';
  for (const src of jsSources) {
    const hasConcatOrTemplate = src.includes('+') || src.includes('${');
    if (!hasConcatOrTemplate) continue;
    if (dirPrefix && src.includes(dirPrefix)) return true;
    if (!dirPrefix && ext && src.includes(ext)) return true;
  }
  return false;
}

function inlineCssAssetUrls(
  css: string,
  fromCssPath: string,
  files: ReadonlyMap<string, Uint8Array>,
  bundled: Set<string>,
  missing: Set<string>,
): string {
  return css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi, (full, d: string, s: string, u: string) => {
    const raw = (d ?? s ?? u ?? '').trim();
    if (!raw || !isLocal(raw)) return full;
    const { pathPart, suffix } = splitUrlSuffix(raw);
    const rel = resolveDirRelPath(fromCssPath, pathPart);
    const bytes = rel ? files.get(rel) : undefined;
    if (!rel || !bytes) {
      missing.add(rel ?? pathPart);
      return full;
    }
    bundled.add(rel);
    return `url("${toPlayableDataUri(rel, bytes, suffix)}")`;
  });
}

function inlineJsLiteralAssetRefs(
  js: string,
  files: ReadonlyMap<string, Uint8Array>,
  bundled: Set<string>,
  missing: Set<string>,
): string {
  const ranges = stringRanges(js);
  const matches = [...js.matchAll(ASSET_REF)].filter(match =>
    !ranges || ranges.some(([start, end]) => match.index! >= start - 1 && match.index! + match[0].length <= end + 1),
  );
  let out = js;
  for (const match of matches.reverse()) {
    const raw = match[2];
    if (!isLocal(raw) || AD_CONTAINER_SCRIPT_RE.test(raw)) continue;
    const { pathPart, suffix } = splitUrlSuffix(raw);
    const rel = resolveDirRelPath('index.html', pathPart);
    const bytes = rel ? files.get(rel) : undefined;
    if (!rel || !bytes) {
      if (!(rel && hasSubdirBasenameMatch(files, pathPart))) {
        missing.add(rel ?? pathPart);
      }
      continue;
    }
    bundled.add(rel);
    const uri = toPlayableDataUri(rel, bytes, suffix);
    out = out.slice(0, match.index) + match[1] + uri + match[3] + out.slice(match.index! + match[0].length);
  }
  return out;
}

/**
 * Collapses a materialized `/export?bundle=classic` directory into one standalone HTML package
 * with inlined CSS, classic scripts, static literals, and a zero-XHR `window.__OM_ASSETS__` map
 * for dynamically constructed local paths (e.g. `./assets/${i}.webp`) and `_shared-assets/*`.
 */
function inlineDirectoryToSingleHtml(
  directory: LoadedGameDirectory,
  options: { patchXhr?: boolean } = {},
): LoadedGameHtml {
  const decoder = new TextDecoder('utf-8');
  const files = directory.files;
  const reachableCode = collectReachableCodeFiles(directory);
  const bundled = new Set<string>();
  const consumedCodeFiles = new Set<string>();
  const activeTextFiles = new Map<string, Uint8Array>();
  const allTextChunks: string[] = [directory.html];
  for (const [name, bytes] of files) {
    if (name !== 'index.html' && CODE_ENTRY_RE.test(name) && !reachableCode.has(name)) continue;
    activeTextFiles.set(name, bytes);
    if (name !== 'index.html' && STUDIO_TEXT_ENTRY_RE.test(name)) {
      allTextChunks.push(decoder.decode(bytes));
    }
  }
  const missing = new Set<string>([
    ...directory.missing,
    ...findUnresolvedStudioUrls(collectDirectoryTextEntries(activeTextFiles)),
  ]);
  const jsSources: string[] = [];
  const allTextCorpus = allTextChunks.join('\n');

  let html = directory.html;

  // 1. Inline local stylesheet <link> tags (rebasing url(...) relative to each stylesheet path).
  html = html.replace(/<link\b([^>]*)>/gi, (full, attrs: string) => {
    const relAttr = (readTagAttr(attrs, 'rel') ?? '').trim().toLowerCase().split(/\s+/);
    const href = readTagAttr(attrs, 'href');
    if (relAttr.includes('stylesheet') && !relAttr.includes('alternate') && !/\bdisabled\b/i.test(attrs) && href && isLocal(href)) {
      const { pathPart } = splitUrlSuffix(href);
      const cssRel = resolveDirRelPath('index.html', pathPart);
      const bytes = cssRel ? files.get(cssRel) : undefined;
      if (!cssRel || !bytes) {
        missing.add(cssRel ?? pathPart);
        return full;
      }
      consumedCodeFiles.add(cssRel);
      bundled.add(cssRel);
      const css = inlineCssAssetUrls(decoder.decode(bytes), cssRel, files, bundled, missing);
      return `<style>${css}</style>`;
    }
    if (relAttr.includes('icon') && href && isLocal(href)) {
      const { pathPart, suffix } = splitUrlSuffix(href);
      const iconRel = resolveDirRelPath('index.html', pathPart);
      const bytes = iconRel ? files.get(iconRel) : undefined;
      if (!iconRel || !bytes) {
        missing.add(iconRel ?? pathPart);
        return full;
      }
      bundled.add(iconRel);
      return `<link${replaceTagAttr(attrs, 'href', toPlayableDataUri(iconRel, bytes, suffix))}>`;
    }
    return full;
  });

  // 2. Inline <style> blocks and style="..." attributes outside <script> tags.
  const scriptSpansForCss: Array<[number, number]> = [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi)]
    .map(m => [m.index!, m.index! + m[0].length] as [number, number]);
  const insideScriptForCss = (offset: number) => scriptSpansForCss.some(([s, e]) => offset >= s && offset < e);
  html = html.replace(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, (full, attrs: string, css: string, offset: number) => {
    if (insideScriptForCss(offset)) return full;
    return `<style${attrs}>${inlineCssAssetUrls(css, 'index.html', files, bundled, missing)}</style>`;
  });
  const scriptSpansAfterStyle: Array<[number, number]> = [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi)]
    .map(m => [m.index!, m.index! + m[0].length] as [number, number]);
  html = html.replace(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (full, dbl: string | undefined, sgl: string | undefined, offset: number) => {
    if (scriptSpansAfterStyle.some(([s, e]) => offset >= s && offset < e)) return full;
    const quote = dbl !== undefined ? '"' : "'";
    const raw = dbl ?? sgl ?? '';
    const next = inlineCssAssetUrls(raw, 'index.html', files, bundled, missing);
    return `style=${quote}${next.replace(/"/g, '&quot;')}${quote}`;
  });

  // 3. Inline classic <script src="..."> and asset references in inline scripts.
  //    Preserve synchronous <head> classic scripts in place so body inline scripts observe globals
  //    defined in <head>; only relocate explicitly `defer`/`async` scripts (including classic-bundled modules) before </body>.
  const deferredToBodyEnd: string[] = [];
  const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  if (scriptMatches.length) {
    let nextHtml = '';
    let cursor = 0;
    for (const match of scriptMatches) {
      const start = match.index!;
      const end = start + match[0].length;
      nextHtml += html.slice(cursor, start);
      cursor = end;
      const attrs = match[1] ?? '';
      const content = match[2] ?? '';
      const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
      const src = readTagAttr(attrs, 'src');

      if (type === 'importmap' || type === 'module') {
        if (src && isLocal(src)) {
          const { pathPart } = splitUrlSuffix(src);
          const modRel = resolveDirRelPath('index.html', pathPart);
          if (!modRel || !files.has(modRel)) missing.add(modRel ?? pathPart);
          else jsSources.push(decoder.decode(files.get(modRel)!));
        } else if (content.trim()) {
          jsSources.push(content);
        }
        nextHtml += match[0];
        continue;
      }

      if (type && !/^(?:text|application)\/javascript$/i.test(type)) {
        nextHtml += match[0];
        continue;
      }

      if (src) {
        if (!isLocal(src) || AD_CONTAINER_SCRIPT_RE.test(src.trim())) {
          nextHtml += match[0];
          continue;
        }
        const { pathPart } = splitUrlSuffix(src);
        const jsRel = resolveDirRelPath('index.html', pathPart);
        const bytes = jsRel ? files.get(jsRel) : undefined;
        if (!jsRel || !bytes) {
          missing.add(jsRel ?? pathPart);
          nextHtml += match[0];
          continue;
        }
        consumedCodeFiles.add(jsRel);
        bundled.add(jsRel);
        const inlinedJs = inlineJsLiteralAssetRefs(decoder.decode(bytes), files, bundled, missing);
        jsSources.push(inlinedJs);
        const cleanAttrs = attrs
          .replace(/\s*\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
          .replace(/\s*\b(?:defer|async)\b/gi, '');
        const tag = `<script${cleanAttrs}>${inlinedJs.replace(/<\/script/gi, '<\\/script')}</script>`;
        if (/\b(?:defer|async)\b/i.test(attrs)) {
          deferredToBodyEnd.push(tag);
        } else {
          nextHtml += tag;
        }
        continue;
      }

      const inlinedInline = inlineJsLiteralAssetRefs(content, files, bundled, missing);
      jsSources.push(inlinedInline);
      nextHtml += `<script${attrs}>${inlinedInline.replace(/<\/script/gi, '<\\/script')}</script>`;
    }
    nextHtml += html.slice(cursor);
    html = nextHtml;
    if (deferredToBodyEnd.length) {
      const block = deferredToBodyEnd.join('\n');
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, m => `${block}\n${m}`) : `${html}\n${block}`;
    }
  }

  // 4. Inline local media element src, srcset, and poster attributes (<img>, <audio>, <video>, <source>, <track>).
  html = html.replace(/<(img|audio|video|source|track)\b([^>]*)>/gi, (full, tagName: string, attrs: string) => {
    let nextAttrs = attrs;
    let changed = false;
    const src = readTagAttr(nextAttrs, 'src');
    if (src && isLocal(src)) {
      const { pathPart, suffix } = splitUrlSuffix(src);
      const rel = resolveDirRelPath('index.html', pathPart);
      const bytes = rel ? files.get(rel) : undefined;
      if (!rel || !bytes) {
        missing.add(rel ?? pathPart);
      } else {
        bundled.add(rel);
        nextAttrs = replaceTagAttr(nextAttrs, 'src', toPlayableDataUri(rel, bytes, suffix));
        changed = true;
      }
    }
    const srcset = readTagAttr(nextAttrs, 'srcset');
    if (srcset) {
      const rewritten = rewriteHtmlSrcset(srcset, 'index.html', files, bundled, missing);
      if (rewritten.changed) {
        nextAttrs = replaceTagAttr(nextAttrs, 'srcset', rewritten.value);
        changed = true;
      }
    }
    const poster = readTagAttr(nextAttrs, 'poster');
    if (poster && isLocal(poster)) {
      const { pathPart, suffix } = splitUrlSuffix(poster);
      const rel = resolveDirRelPath('index.html', pathPart);
      const bytes = rel ? files.get(rel) : undefined;
      if (!rel || !bytes) {
        missing.add(rel ?? pathPart);
      } else {
        bundled.add(rel);
        nextAttrs = replaceTagAttr(nextAttrs, 'poster', toPlayableDataUri(rel, bytes, suffix));
        changed = true;
      }
    }
    return changed ? `<${tagName}${nextAttrs}>` : full;
  });

  // 5. Inline remaining literal ASSET_REF references in HTML outside scripts/styles/download attributes.
  const excludedSpans: Array<[number, number]> = [
    ...[...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi)].map(m => [m.index!, m.index! + m[0].length] as [number, number]),
    ...[...html.matchAll(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi)].map(m => [m.index!, m.index! + m[0].length] as [number, number]),
  ];
  const htmlAssetMatches = [...html.matchAll(ASSET_REF)].filter(match =>
    !excludedSpans.some(([s, e]) => match.index! >= s && match.index! < e)
    && !/\bdownload\s*=\s*$/i.test(html.slice(Math.max(0, match.index! - 32), match.index!)),
  );
  for (const match of htmlAssetMatches.reverse()) {
    const raw = match[2];
    if (!isLocal(raw) || AD_CONTAINER_SCRIPT_RE.test(raw)) continue;
    const { pathPart, suffix } = splitUrlSuffix(raw);
    const rel = resolveDirRelPath('index.html', pathPart);
    const bytes = rel ? files.get(rel) : undefined;
    if (!rel || !bytes) {
      if (!(rel && hasSubdirBasenameMatch(files, pathPart))) {
        missing.add(rel ?? pathPart);
      }
      continue;
    }
    bundled.add(rel);
    html = html.slice(0, match.index) + match[1] + toPlayableDataUri(rel, bytes, suffix) + match[3] + html.slice(match.index! + match[0].length);
  }

  // 6. Map any remaining or dynamically-addressed directory assets into window.__OM_ASSETS__.
  const assetMap: Record<string, string> = {};
  for (const [relPath, bytes] of [...files.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (relPath === 'index.html' || consumedCodeFiles.has(relPath)) continue;
    if (CODE_ENTRY_RE.test(relPath) && !reachableCode.has(relPath)) continue;
    if (COVER_ARTIFACT_RE.test(relPath) && !allTextCorpus.includes(relPath)) continue;
    if (!bundled.has(relPath) || hasDynamicPathForFile(jsSources, relPath)) {
      assetMap[relPath] = toPlayableDataUri(relPath, bytes);
      bundled.add(relPath);
    }
  }
  if (Object.keys(assetMap).length > 0) {
    const assetScript = `<script>${buildPlayableAssetMapShim(assetMap, options).replace(/<\/script/gi, '<\\/script')}</script>`;
    // Prepend in <head> so even synchronous <head> classic scripts see window.__OM_ASSETS__ immediately.
    html = injectHtmlHead(html, [assetScript]);
  }

  return { html, inlined: bundled.size, missing: [...missing] };
}

const CODE_ENTRY_RE = /\.(?:html?|htm|css|m?js|cjs)$/i;

function collectReachableCodeFiles(directory: LoadedGameDirectory): Set<string> {
  const decoder = new TextDecoder('utf-8');
  const files = directory.files;
  const reachable = new Set<string>(['index.html']);
  const queue: string[] = ['index.html'];
  const jsSources: string[] = [];

  const enqueueRef = (fromFile: string, rawRef: string | null) => {
    if (!rawRef || !isLocal(rawRef) || AD_CONTAINER_SCRIPT_RE.test(rawRef.trim())) return;
    const { pathPart } = splitUrlSuffix(rawRef);
    for (const base of [fromFile, 'index.html']) {
      const rel = resolveDirRelPath(base, pathPart);
      if (rel && files.has(rel) && !reachable.has(rel)) {
        reachable.add(rel);
        if (CODE_ENTRY_RE.test(rel)) queue.push(rel);
        break;
      }
    }
  };

  while (queue.length) {
    const cur = queue.shift()!;
    const rawText = cur === 'index.html'
      ? directory.html
      : decoder.decode(files.get(cur) ?? new Uint8Array());
    if (/\.(?:html?|htm)$/i.test(cur)) {
      for (const m of rawText.matchAll(/<(?:img|audio|video|source|track|script|iframe|embed)\b([^>]*)>/gi)) {
        enqueueRef(cur, readTagAttr(m[1] ?? '', 'src'));
      }
      for (const m of rawText.matchAll(/<link\b([^>]*)>/gi)) {
        const attrs = m[1] ?? '';
        const relAttr = (readTagAttr(attrs, 'rel') ?? '').toLowerCase();
        if (relAttr.includes('stylesheet') || relAttr.includes('icon')) {
          enqueueRef(cur, readTagAttr(attrs, 'href'));
        }
      }
      for (const m of rawText.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
        for (const u of (m[1] ?? '').matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
          enqueueRef(cur, u[1] ?? u[2] ?? u[3] ?? null);
        }
      }
      for (const m of rawText.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        const attrs = m[1] ?? '';
        const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
        if (type && !/^(?:module|importmap|(?:text|application)\/javascript)$/i.test(type)) continue;
        const js = m[2] ?? '';
        if (type !== 'importmap') jsSources.push(js);
        for (const lit of js.matchAll(/(?:"([^"\n]+)"|'([^'\n]+)')/g)) {
          enqueueRef(cur, lit[1] ?? lit[2] ?? null);
        }
      }
    } else if (/\.css$/i.test(cur)) {
      for (const u of rawText.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
        enqueueRef(cur, u[1] ?? u[2] ?? u[3] ?? null);
      }
      for (const imp of rawText.matchAll(/@import\s+(?:"([^"\n]+)"|'([^'\n]+)')/gi)) {
        enqueueRef(cur, imp[1] ?? imp[2] ?? null);
      }
    } else if (/\.(?:m?js|cjs)$/i.test(cur)) {
      jsSources.push(rawText);
      const ranges = stringRanges(rawText);
      for (const lit of rawText.matchAll(/(?:"([^"\n]+)"|'([^'\n]+)')/g)) {
        if (!ranges || ranges.some(([s, e]) => lit.index! >= s && lit.index! + lit[0].length <= e)) {
          enqueueRef(cur, lit[1] ?? lit[2] ?? null);
        }
      }
    }
  }

  return reachable;
}

function collectMissingRefsFromDirectory(directory: LoadedGameDirectory, reachableCode: ReadonlySet<string>): string[] {
  const decoder = new TextDecoder('utf-8');
  const files = directory.files;
  const activeTextFiles = new Map<string, Uint8Array>();
  for (const [name, data] of files) {
    if (name !== 'index.html' && CODE_ENTRY_RE.test(name) && !reachableCode.has(name)) continue;
    activeTextFiles.set(name, data);
  }
  const missing = new Set<string>([
    ...directory.missing,
    ...findUnresolvedStudioUrls(collectDirectoryTextEntries(activeTextFiles)),
  ]);

  const checkRel = (fromFile: string, ref: string | null) => {
    if (!ref || !isLocal(ref) || AD_CONTAINER_SCRIPT_RE.test(ref.trim())) return;
    const { pathPart } = splitUrlSuffix(ref);
    const rel = resolveDirRelPath(fromFile, pathPart);
    if (!rel || !files.has(rel)) missing.add(rel ?? pathPart);
  };

  for (const [relPath, bytes] of files) {
    if (relPath !== 'index.html' && CODE_ENTRY_RE.test(relPath) && !reachableCode.has(relPath)) continue;
    if (/\.(?:html?|htm)$/i.test(relPath)) {
      const html = decoder.decode(bytes);
      const htmlNoComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
      const htmlWithoutScripts = htmlNoComments.replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, '<script$1></script>');
      const htmlForTags = htmlWithoutScripts.replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, '<style$1></style>');
      for (const m of htmlForTags.matchAll(/<(?:img|audio|video|source|track|script)\b([^>]*)>/gi)) {
        const attrs = m[1] ?? '';
        checkRel(relPath, readTagAttr(attrs, 'src'));
        checkRel(relPath, readTagAttr(attrs, 'poster'));
        const srcset = readTagAttr(attrs, 'srcset');
        if (srcset) {
          for (const candidate of splitSrcsetCandidates(srcset)) checkRel(relPath, candidate.url);
        }
      }
      for (const m of htmlForTags.matchAll(/<link\b([^>]*)>/gi)) {
        const attrs = m[1] ?? '';
        const relAttr = (readTagAttr(attrs, 'rel') ?? '').toLowerCase();
        if (relAttr.includes('stylesheet') || relAttr.includes('icon')) checkRel(relPath, readTagAttr(attrs, 'href'));
      }
      for (const m of htmlWithoutScripts.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
        for (const u of (m[1] ?? '').matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
          checkRel(relPath, u[1] ?? u[2] ?? u[3] ?? null);
        }
      }
      for (const m of htmlNoComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        const attrs = m[1] ?? '';
        const type = (readTagAttr(attrs, 'type') ?? '').trim().toLowerCase();
        if (type && !/^(?:module|(?:text|application)\/javascript)$/i.test(type)) continue;
        const js = m[2] ?? '';
        const ranges = stringRanges(js);
        for (const am of js.matchAll(ASSET_REF)) {
          if (!ranges || ranges.some(([s, e]) => am.index! >= s - 1 && am.index! + am[0].length <= e + 1)) {
            const { pathPart } = splitUrlSuffix(am[2]);
            if (!hasSubdirBasenameMatch(files, pathPart)) checkRel('index.html', am[2]);
          }
        }
      }
    } else if (/\.css$/i.test(relPath)) {
      const css = decoder.decode(bytes);
      for (const u of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
        checkRel(relPath, u[1] ?? u[2] ?? u[3] ?? null);
      }
    } else if (/\.(?:m?js|cjs)$/i.test(relPath)) {
      const js = decoder.decode(bytes);
      const ranges = stringRanges(js);
      for (const am of js.matchAll(ASSET_REF)) {
        if (!ranges || ranges.some(([s, e]) => am.index! >= s - 1 && am.index! + am[0].length <= e + 1)) {
          const { pathPart } = splitUrlSuffix(am[2]);
          if (!hasSubdirBasenameMatch(files, pathPart)) checkRel('index.html', am[2]);
        }
      }
    }
  }
  return [...missing];
}

function makeAsciiZipPathMap(paths: Iterable<string>): Map<string, string> {
  const map = new Map<string, string>();
  const used = new Set<string>();
  let seq = 1;
  for (const relPath of paths) {
    if (isPureAsciiPath(relPath)) {
      map.set(relPath, relPath);
      used.add(relPath);
      continue;
    }
    const dot = relPath.lastIndexOf('.');
    const ext = dot >= 0 ? relPath.slice(dot).replace(/[^a-zA-Z0-9.]/g, '') : '.bin';
    let candidate = `assets/file_${seq++}${ext || '.bin'}`;
    while (used.has(candidate)) candidate = `assets/file_${seq++}${ext || '.bin'}`;
    used.add(candidate);
    map.set(relPath, candidate);
  }
  return map;
}

function rewriteAsciiPathRefs(text: string, asciiMap: ReadonlyMap<string, string>): string {
  let out = text;
  for (const [orig, mapped] of asciiMap) {
    if (orig === mapped) continue;
    for (const variant of [orig, encodeURI(orig)]) {
      if (!out.includes(variant)) continue;
      out = out
        .split(`./${variant}`).join(`./${mapped}`)
        .split(`/${variant}`).join(`/${mapped}`)
        .split(variant).join(mapped);
    }
  }
  return out;
}

async function buildPlayableZipFromDirectory(
  directory: LoadedGameDirectory,
  input: Omit<PlayableBuildInput, 'html' | 'network'> & { networkName: string; slug: string },
  network: PlayableNetwork,
  limitMb: number,
): Promise<GamePackageResult> {
  const decoder = new TextDecoder('utf-8');
  const reachableCode = collectReachableCodeFiles(directory);
  const missing = collectMissingRefsFromDirectory(directory, reachableCode);
  const reachableTextCorpus = [
    directory.html,
    ...[...reachableCode]
      .filter(rel => rel !== 'index.html' && directory.files.has(rel))
      .map(rel => decoder.decode(directory.files.get(rel)!)),
  ].join('\n');
  const asciiMap = network.id === 'tencent_playable' ? makeAsciiZipPathMap(directory.files.keys()) : null;
  const entries: Array<{ name: string; data: Uint8Array | string }> = [];
  const extraJsFiles: string[] = [];
  const extraTexts: string[] = [];
  const extraDataAssets: PlayableDataAsset[] = [];
  let externalRewrites = 0;

  for (const [relPath, bytes] of directory.files) {
    if (relPath === 'index.html') continue;
    if (CODE_ENTRY_RE.test(relPath) && !reachableCode.has(relPath)) continue;
    if (COVER_ARTIFACT_RE.test(relPath) && !reachableTextCorpus.includes(relPath)) continue;
    const outName = asciiMap?.get(relPath) ?? relPath;
    if (/\.(?:m?js|cjs)$/i.test(relPath)) {
      const raw0 = decoder.decode(bytes);
      const raw = asciiMap ? rewriteAsciiPathRefs(raw0, asciiMap) : raw0;
      const isModule = /\b(?:import|export)\b/.test(raw) && (() => {
        try { parse(raw, { ecmaVersion: 'latest', sourceType: 'script' }); return false; } catch { return true; }
      })();
      const rewritten = isModule ? rewriteModuleStoreCalls(raw) : rewriteClassicStoreCalls(raw);
      externalRewrites += rewritten.rewrites;
      extraJsFiles.push(rewritten.code);
      entries.push({ name: outName, data: rewritten.code });
    } else if (/\.css$/i.test(relPath)) {
      const css0 = decoder.decode(bytes);
      const css = asciiMap ? rewriteAsciiPathRefs(css0, asciiMap) : css0;
      extraTexts.push(css);
      entries.push({ name: outName, data: css });
    } else if (isLikelyTextAsset(relPath, bytes)) {
      const text0 = decoder.decode(bytes);
      const text = asciiMap ? rewriteAsciiPathRefs(text0, asciiMap) : text0;
      extraDataAssets.push({ name: outName, content: text });
      entries.push({ name: outName, data: asciiMap ? text : bytes });
    } else {
      entries.push({ name: outName, data: bytes });
    }
  }

  let baseHtml = asciiMap ? rewriteAsciiPathRefs(directory.html, asciiMap) : directory.html;
  if (network.id === 'tencent_playable') {
    baseHtml = baseHtml.replace(/(<(?:script|link)\b[^>]*?)\s+\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '$1');
  }
  const rewrite = rewritePlayableHtml({ ...input, html: baseHtml, network, externalRewrites });
  entries.unshift({ name: 'index.html', data: rewrite.html });
  if (network.id === 'tiktok' || network.id === 'douyin_playable') {
    entries.push({
      name: 'config.json',
      data: JSON.stringify({
        playable_orientation: input.orientation === 'landscape' ? 2 : 1,
        playable_languages: ['zh', 'en'],
      }),
    });
  }

  const data = await zipDeflate(entries);
  const limitBytes = limitMb * 1024 * 1024;
  const checks = evaluatePlayableChecks({
    network,
    bytes: data.length,
    limitMb,
    rewrite,
    input,
    inlined: directory.files.size,
    missing,
    html: rewrite.html,
    extraTexts,
    extraJsFiles,
    extraDataAssets,
    zipEntryNames: entries.map(e => e.name),
  });
  return {
    fileName: `${input.slug}-${network.id}.zip`,
    bytes: data.length,
    limitBytes,
    checks,
    blob: new Blob([data], { type: 'application/zip' }),
  };
}

/**
 * Builds a compliant playable ad package for the target network from `/motion-api/games/:id/export?bundle=classic`
 * (resolving AI `_shared-assets/`, classic-bundling ESM/importmap via `esbuild`, mapping dynamic local assets,
 * and switching Meta > 2 MB packages automatically to ZIP up to 5 MB).
 */
export async function buildPlayablePackage(
  gameId: string,
  input: Omit<PlayableBuildInput, 'html' | 'network'> & { networkName: string; slug: string },
  fetchImpl: typeof fetch = fetch,
): Promise<GamePackageResult> {
  const network = playableNetwork(input.networkName);
  if (!network) throw new Error('Unknown ad network');

  const directory = (await loadGameExport(gameId, fetchImpl, { bundle: 'classic' }))
    ?? (await loadGameDirectory(gameId, fetchImpl));

  if (directory) {
    const alwaysZipped = network.id === 'google'
      || network.id === 'tiktok'
      || network.id === 'douyin_playable'
      || network.id === 'tencent_playable';
    if (alwaysZipped) {
      return buildPlayableZipFromDirectory(directory, input, network, network.limitMb);
    }

    const loadedSingle = inlineDirectoryToSingleHtml(directory, { patchXhr: network.id !== 'moloco' });
    const singleResult = buildPlayable(loadedSingle, input);
    if (network.id === 'meta' && singleResult.bytes > network.limitMb * 1024 * 1024) {
      return buildPlayableZipFromDirectory(directory, input, network, network.zipLimitMb ?? 5);
    }
    return singleResult;
  }

  const loaded = await loadGameHtml(gameId, fetchImpl);
  const singleResult = buildPlayable(loaded, input);
  const metaNeedsZip = network.id === 'meta' && singleResult.bytes > network.limitMb * 1024 * 1024;
  const zipped = network.id === 'google'
    || network.id === 'tiktok'
    || network.id === 'douyin_playable'
    || network.id === 'tencent_playable'
    || metaNeedsZip;
  if (!zipped) return singleResult;

  const rewrite = rewritePlayableHtml({ ...input, html: loaded.html, network });
  const files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: rewrite.html }];
  if (network.id === 'tiktok' || network.id === 'douyin_playable') {
    files.push({
      name: 'config.json',
      data: JSON.stringify({ playable_orientation: input.orientation === 'landscape' ? 2 : 1, playable_languages: ['zh', 'en'] }),
    });
  }
  const data = await zipDeflate(files);
  const activeLimitMb = metaNeedsZip ? (network.zipLimitMb ?? 5) : network.limitMb;
  const limitBytes = activeLimitMb * 1024 * 1024;
  const checks = singleResult.checks.map(check => (
    check.label === 'Package size'
      ? {
        ...check,
        vars: { size: formatBytes(data.length), limit: activeLimitMb },
        ...(data.length > limitBytes
          ? {
            fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
            fixVars: { limit: activeLimitMb },
          }
          : { fix: undefined, fixVars: undefined }),
        tone: (data.length <= limitBytes ? 'ok' : 'fail') as GamePackageCheck['tone'],
      }
      : check
  ));
  return {
    fileName: `${input.slug}-${network.id}.zip`,
    bytes: data.length,
    limitBytes,
    checks,
    blob: new Blob([data], { type: 'application/zip' }),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function gameSlug(title: string, gameId: string): string {
  const ascii = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return ascii || `game-${gameId.slice(0, 8)}`;
}

/** Saves the package with the browser's download. */
export function downloadPackage(result: Pick<GamePackageResult, 'blob' | 'fileName'>) {
  const url = URL.createObjectURL(result.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
