// Materialize the selected Prism release for the local Game Studio and its MCP tools.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isListedGameTemplate, type GameCatalogIssue } from './game-contract.ts';
import { GAME_TAG_ID_PATTERN, gameGenreTag } from './game-tags.ts';
import { maxGameBundleBytes } from './hosted-game-templates.ts';
import { matchesPrismPublication, optionalPrismInternalOrigin, prismCatalogUrl, prismInternalOrigin, prismPublicOrigin } from './prism-publication.ts';
import { withProcessLock } from './process-lock.ts';
import { readProjectZip } from './project-zip.ts';
import { detectRasterImageMime } from './raster-image-mime.ts';
import { boundedMediaBody, mediaDigest } from './repository-media.ts';
import { catalogLocale } from './template-locale.ts';
import { RuntimeEnv } from './runtime-env.ts';

const publicationIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const isGamePublicationId = (value: unknown): value is string => typeof value === 'string' && publicationIdPattern.test(value);
const retirementGraceMs = 60 * 60 * 1000;
const catalogTimeoutMs = 15_000;
const archiveTimeoutMs = 60_000;
const pinRetryMs = 5000;
const copyLock = (releases: string, publicationId: string) => path.join(releases, `.${publicationId}.copy.lock`);
const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
type Card = {
  id: string; name: string; summary: string; controls: string; isVisible?: boolean;
  source?: string; coverImageUrl?: string; creationPrompt?: string;
  genreId?: string; tagIds?: string[]; badges?: string[];
};
type Publication = {
  resourceId: string; environment: string; channel: string; publicationId: string;
  defaultLocale: string; content: Record<string, { pageId: string; games: Card[] }>;
};
async function download(url: string, limit: number, timeoutMs = archiveTimeoutMs) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  return boundedMediaBody(response, limit);
}

function allowedPublicFileOrigins(environment: string): Set<string> {
  const origins = new Set<string>([prismPublicOrigin('prod')]);
  if (environment === 'dev') origins.add(prismPublicOrigin('dev'));
  return origins;
}

function parseFileDigest(rawUrl: string, allowedOrigins: Set<string>): string | undefined {
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return undefined; }
  if (!allowedOrigins.has(parsed.origin) || parsed.username || parsed.password || parsed.search || parsed.hash) return undefined;
  const digest = /^\/files\/([a-f0-9]{64})$/.exec(parsed.pathname)?.[1];
  return digest && rawUrl === `${parsed.origin}/files/${digest}` ? digest : undefined;
}

// Catalogs can introduce IDs before this client has translated their labels.
function publishedIds(ids: unknown[]): string[] {
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && GAME_TAG_ID_PATTERN.test(id)))];
}

function publishedTaxonomy(card: Card) {
  return {
    ...(typeof card.genreId === 'string' && gameGenreTag(card.genreId) ? { genreId: card.genreId } : {}),
    ...(Array.isArray(card.tagIds) ? { tagIds: publishedIds(card.tagIds) } : {}),
    ...(Array.isArray(card.badges) ? { badges: publishedIds(card.badges) } : {}),
  };
}

function legacyFileMatches(text: string, environment: string): Array<{ url: string; digest: string }> {
  const allowed = allowedPublicFileOrigins(environment);
  const matches: Array<{ url: string; digest: string }> = [];
  for (const match of text.matchAll(/https:\/\/[^\s"'<>)]+\/files\/([a-f0-9]{64})\b/g)) {
    const digest = parseFileDigest(match[0], allowed);
    if (digest) matches.push({ url: match[0], digest });
  }
  return matches;
}

function parsePublication(body: Buffer, environment: string) {
  const pub: Publication = JSON.parse(body.toString());
  assert(matchesPrismPublication(pub, environment, resourceId) && publicationIdPattern.test(pub.publicationId), 'Invalid game publication');
  const locale = catalogLocale(Object.keys(pub.content), 'en', pub.defaultLocale);
  assert(pub.content[locale], 'Missing game catalog locale');
  for (const page of Object.values(pub.content)) {
    assert(page.pageId === 'templates.game' && Array.isArray(page.games), 'Invalid game catalog page');
  }
  return { pub, locale };
}

async function materializeCover(files: Map<string, Buffer>, reference: unknown, publishedUrl: string | undefined, environment: string, internalOrigin?: string) {
  if (!reference && !publishedUrl) return reference;
  assert(typeof reference === 'string', 'Invalid game cover');
  const embedded = files.get(reference);
  if (!publishedUrl) {
    assert(embedded, 'Missing published game cover');
    return reference;
  }

  const origins = allowedPublicFileOrigins(environment);
  // Only legacy archives with their own cover file can pin an internal replacement.
  if (embedded && internalOrigin) origins.add(internalOrigin);
  const digest = parseFileDigest(publishedUrl, origins);
  assert(digest, 'Invalid game cover');
  if (embedded && mediaDigest(embedded) === digest) return reference;
  if (!embedded) assert.equal(parseFileDigest(reference, origins), digest, 'Invalid game cover reference');

  const cover = await download(publishedUrl, 20 * 1024 * 1024);
  assert.equal(mediaDigest(cover), digest, 'Game cover integrity');
  let name = reference;
  if (!embedded) {
    const mime = detectRasterImageMime(cover);
    assert(mime, 'Invalid game cover format');
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[mime];
    name = `cover-${digest}.${extension}`;
    assert(![...files.keys()].some(key => key.toLowerCase() === name), 'Game cover filename conflict');
  }
  files.set(name, cover);
  return name;
}

async function materialize(card: Card, translations: Map<string, Card>, archiveCache: string, stage: string, environment: string) {
  const hashes = new Set<string>();
  const legacyUrls = new Map<string, string>();
  const i18n: Record<string, { title: string; description: string; controls: string }> = Object.create(null);
  const origin = optionalPrismInternalOrigin();
  let hasSourceUrl = false;
  for (const [locale, row] of translations) {
    if (row.isVisible !== false) {
      for (const text of [row.name, row.summary, row.controls]) assert(typeof text === 'string' && text.trim(), 'Missing game card text');
      i18n[locale] = { title: row.name, description: row.summary, controls: row.controls };
    }
    if (row.source) hasSourceUrl = true;
    if (origin) {
      const prefix = origin + '/files/';
      if (row.source?.startsWith(prefix)) {
        const digest = row.source.slice(prefix.length);
        assert(/^[a-f0-9]{64}$/.test(digest), 'Invalid source archive digest');
        hashes.add(digest);
      }
    }
    // Older publications pin their source archive in the creation prompt.
    for (const { url, digest } of legacyFileMatches(row.creationPrompt ?? '', environment)) {
      legacyUrls.set(digest, url);
    }
  }
  if (!origin && !legacyUrls.size && hasSourceUrl) {
    prismInternalOrigin();
  }
  const pins = hashes.size ? hashes : legacyUrls;
  assert.equal(pins.size, 1, 'Expected one published source archive');
  const [hash] = pins.keys();
  const file = path.join(archiveCache, hash + '.zip');
  let bytes: Buffer | undefined = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  const cacheHit = Boolean(bytes && mediaDigest(bytes) === hash);
  if (!bytes || !cacheHit) {
    const archiveUrl = origin ? `${origin}/files/${hash}` : legacyUrls.get(hash)!;
    bytes = await download(archiveUrl, maxGameBundleBytes, archiveTimeoutMs);
    assert.equal(mediaDigest(bytes), hash, 'Internal archive integrity: ' + card.id);
    const temp = path.join(stage, 'object.zip');
    await writeFile(temp, bytes);
    await rename(temp, file);
  }
  const files = readProjectZip(bytes);
  const game = { ...JSON.parse(files.get('game.json')?.toString() ?? 'null'), ...publishedTaxonomy(card) };
  assert(game?.id === card.id && files.has('index.html'), 'Invalid game archive');
  game.cover = await materializeCover(files, game.cover, card.coverImageUrl, environment, origin);
  files.set('game.json', Buffer.from(JSON.stringify({ ...game, title: card.name, description: card.summary, controls: card.controls, i18n })));
  for (const [name, data] of files) {
    const target = path.join(stage, 'card', name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  return cacheHit;
}

async function retireCachedGames(root: string, current: Publication) {
  const releases = path.join(root, current.environment);
  const now = new Date();
  await utimes(path.join(releases, current.publicationId), now, now);
  const cutoff = now.getTime() - retirementGraceMs;
  for (const entry of await readdir(releases, { withFileTypes: true })) {
    if (!entry.isDirectory() || !publicationIdPattern.test(entry.name) || entry.name === current.publicationId) continue;
    const dir = path.join(releases, entry.name);
    if ((await stat(dir)).mtimeMs < cutoff) {
      await withProcessLock(copyLock(releases, entry.name), () => rm(dir, { recursive: true, force: true }));
    }
  }

  // Objects are shared between environments. An unreadable snapshot must prevent object eviction.
  const other = current.environment === 'dev' ? 'prod' : 'dev';
  const otherSnapshot = await readFile(path.join(root, other, 'publication.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  const publications = [current];
  if (otherSnapshot) publications.push(parsePublication(otherSnapshot, other).pub);
  const retained = new Set<string>();
  for (const pub of publications) {
    for (const page of Object.values(pub.content)) {
      for (const row of page.games) {
        if (!row || row.isVisible === false || !isListedGameTemplate(row.id)) continue;
        const digest = /\/files\/([a-f0-9]{64})$/.exec(row.source ?? '')?.[1];
        if (digest) retained.add(digest);
        for (const match of legacyFileMatches(String(row.creationPrompt ?? ''), pub.environment)) retained.add(match.digest);
      }
    }
  }
  const objects = path.join(root, 'objects');
  for (const entry of await readdir(objects, { withFileTypes: true })) {
    const digest = /^([a-f0-9]{64})\.zip$/.exec(entry.name)?.[1];
    if (entry.isFile() && digest && !retained.has(digest)) await rm(path.join(objects, entry.name));
  }
}

type SyncResult = { environment: string; publicationId: string; templates: string; gameIds: Set<string>; cacheHits: number; internalDownloads: number; issues: GameCatalogIssue[] };
export function syncPrismGameTemplates(environment: string, root: string, previous?: SyncResult): Promise<SyncResult> {
  return withProcessLock(path.join(root, '.sync.lock'), () => syncPublication(environment, root, previous), 10 * 60_000);
}

export type PrismGameRelease = Awaited<ReturnType<typeof syncPrismGameTemplates>>;
type ReleaseCache = { current?: PrismGameRelease; pending?: Promise<PrismGameRelease>; error?: unknown; checkAfter: number; pinCheckAfter: number; failures: number };
const releaseCaches = new Map<string, ReleaseCache>();

function nextCatalogCheck(failures: number) {
  return Date.now() + (failures ? Math.min(300_000, 15_000 * 2 ** Math.min(failures - 1, 5)) : 300_000);
}

function readRelease(environment: string, root: string, missingPin?: string): Promise<PrismGameRelease> {
  const key = path.join(root, environment);
  const cache: ReleaseCache = releaseCaches.get(key) ?? { checkAfter: 0, pinCheckAfter: 0, failures: 0 };
  releaseCaches.set(key, cache);
  const now = Date.now();
  // A peer may already be showing the next release. Coalesce and rate-limit probes across all supplied UUIDs.
  const probe = missingPin && cache.current && now >= cache.pinCheckAfter;
  if (!cache.pending && (now >= cache.checkAfter || probe)) {
    const previous = cache.current?.publicationId === missingPin ? undefined : cache.current;
    cache.pending = syncPrismGameTemplates(environment, root, previous).then(release => {
      cache.current = release;
      cache.error = undefined;
      cache.failures = release.issues.length ? cache.failures + 1 : 0;
      cache.checkAfter = nextCatalogCheck(cache.failures);
      return release;
    }).catch(error => {
      cache.error = error;
      cache.checkAfter = nextCatalogCheck(++cache.failures);
      throw error;
    }).finally(() => {
      if (missingPin) cache.pinCheckAfter = Date.now() + pinRetryMs;
      cache.pending = undefined;
    });
    if (cache.current) void cache.pending.catch(() => {});
  }
  if (missingPin && cache.pending) return cache.pending;
  return cache.current ? Promise.resolve(cache.current) : cache.pending ?? Promise.reject(cache.error);
}

export function getPrismGameRelease(environment: string, root: string): Promise<PrismGameRelease> {
  return readRelease(environment, root);
}

/** A peer can withdraw a template before this worker refreshes its cached release. */
export async function activePrismGameIds(release: PrismGameRelease, root: string): Promise<Set<string>> {
  const index = path.join(await realpath(root), release.environment, 'active-games.json');
  assert(await realpath(index) === index, 'Invalid active game index path');
  const active: unknown = JSON.parse(await readFile(index, 'utf8'));
  assert(Array.isArray(active), 'Invalid active game index');
  return new Set(active.filter((id): id is string => typeof id === 'string' && release.gameIds.has(id)));
}

/** Resolve only a materialized card present in both the selected and currently active catalogs. */
export async function withPinnedPrismGame<T>(environment: string, root: string, id: string, publicationId: string, read: (dir: string) => Promise<T>, holdForCopy = false): Promise<T | undefined> {
  if (!isGamePublicationId(publicationId) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !isListedGameTemplate(id)) return;
  assert(environment === 'dev' || environment === 'prod', `Invalid ${RuntimeEnv.nameOf('prismEnv')}`);
  const committed = await lstat(path.join(root, environment, publicationId, 'listed-games.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (committed) {
    // The committed indexes can serve a restarted worker while its first network check is pending.
    void getPrismGameRelease(environment, root).catch(() => {});
  } else await readRelease(environment, root, publicationId);
  if ((await lstat(root)).isSymbolicLink()) return;
  const releases = path.join(await realpath(root), environment);
  if (await realpath(releases) !== releases) return;
  const release = path.join(releases, publicationId);
  const dir = path.join(release, 'games', id);
  const readListed = async () => {
    try {
      if (await realpath(dir) !== dir) return;
      // Another worker may have observed a withdrawal since this worker fetched its catalog.
      for (const index of [path.join(release, 'listed-games.json'), path.join(releases, 'active-games.json')]) {
        if (await realpath(index) !== index) return;
        const ids: unknown = JSON.parse(await readFile(index, 'utf8'));
        if (!Array.isArray(ids) || !ids.includes(id)) return;
      }
      return await read(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  };
  return holdForCopy ? withProcessLock(copyLock(releases, publicationId), readListed) : readListed();
}

async function syncPublication(environment: string, root: string, previous?: SyncResult) {
  assert(environment === 'dev' || environment === 'prod', `Invalid ${RuntimeEnv.nameOf('prismEnv')}`);
  const releases = path.join(root, environment);
  const snapshot = path.join(releases, 'publication.json');
  let publication: ReturnType<typeof parsePublication>;
  let cached: ReturnType<typeof parsePublication> | undefined;
  try {
    const channel = new URL('.', prismCatalogUrl(environment, resourceId));
    const manifest = JSON.parse((await download(new URL('manifest.json', channel).href, 128 * 1024, catalogTimeoutMs)).toString());
    assert(matchesPrismPublication(manifest, environment, resourceId) && publicationIdPattern.test(manifest.publicationId), 'Invalid game manifest');
    if (previous && previous.publicationId === manifest.publicationId && !previous.issues.length) return previous;
    const saved = await readFile(snapshot).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    cached = saved && parsePublication(saved, environment);
    if (cached && cached.pub.publicationId === manifest.publicationId) {
      publication = cached;
    } else {
      const versionUrl = new URL(manifest.mainUrl, channel);
      assert(versionUrl.origin === channel.origin && versionUrl.pathname.startsWith(channel.pathname + 'versions/')
        && /^versions\/[A-Za-z0-9._%+-]+\/main\.json$/.test(versionUrl.pathname.slice(channel.pathname.length))
        && !versionUrl.search && !versionUrl.hash && !versionUrl.username && !versionUrl.password, 'Invalid game publication URL');
      publication = parsePublication(await download(versionUrl.href, 16 * 1024 * 1024, catalogTimeoutMs), environment);
      assert.equal(publication.pub.publicationId, manifest.publicationId);
    }
  } catch (error) {
    const saved = await readFile(snapshot).catch(() => undefined);
    if (!saved) throw error;
    const release = await materializePublication(root, parsePublication(saved, environment), false);
    release.issues.unshift({ id: 'templates', message: String(error) });
    return release;
  }
  // A broken replacement can retain the last good release only while every previously listed card is still published.
  const listedIds = (entry: typeof publication) => entry.pub.content[entry.locale].games
    .filter(card => card && card.isVisible !== false && typeof card.id === 'string' && isListedGameTemplate(card.id)).map(card => card.id);
  const selected = new Set(listedIds(publication));
  const hasWithdrawal = cached && cached.pub.publicationId !== publication.pub.publicationId
    && listedIds(cached).some(id => !selected.has(id));
  const release = await materializePublication(root, publication, true, hasWithdrawal);
  if (hasWithdrawal || release.gameIds.size || !release.issues.length || !cached || cached.pub.publicationId === release.publicationId) return release;

  // Read the committed index. Another worker may have activated a newer release than our in-memory one.
  const publicationId = cached.pub.publicationId;
  const dir = path.join(releases, publicationId);
  try {
    const ids: unknown = JSON.parse(await readFile(path.join(dir, 'listed-games.json'), 'utf8'));
    assert(Array.isArray(ids) && ids.every(id => typeof id === 'string'), 'Invalid cached game index');
    return { ...release, publicationId, templates: path.join(dir, 'games'), gameIds: new Set<string>(ids) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // Older caches predate the per-publication and active game indexes.
    const active = await materializePublication(root, cached, false);
    active.issues.push(...release.issues);
    return active;
  }
}

async function materializePublication(root: string, publication: ReturnType<typeof parsePublication>, online: boolean, hasWithdrawal = false): Promise<SyncResult> {
  const { pub, locale } = publication;
  const environment = pub.environment;
  const releases = path.join(root, environment);
  const issues: GameCatalogIssue[] = [];
  const translations = new Map<string, Map<string, Card>>();
  const duplicates = new Set<string>();
  for (const [language, page] of Object.entries(pub.content)) {
    for (const card of page.games) {
      if (typeof card?.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.id)) {
        issues.push({ id: 'templates', message: 'Invalid game ID in ' + language });
        continue;
      }
      const rows = translations.get(card.id) ?? new Map<string, Card>();
      if (rows.has(language)) duplicates.add(card.id);
      rows.set(language, card);
      translations.set(card.id, rows);
    }
  }
  const templates = path.join(releases, pub.publicationId, 'games');
  const archiveCache = path.join(root, 'objects');
  await mkdir(templates, { recursive: true });
  await mkdir(archiveCache, { recursive: true });
  const existing = new Set((await readdir(templates, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name));
  const stage = await mkdtemp(path.join(releases, '.sync-'));
  let cacheHits = 0, internalDownloads = 0;
  const gameIds = new Set<string>();
  const remaining = translations.entries();
  const errorsById = new Map<string, GameCatalogIssue>();
  const prepareCards = async (worker: string) => {
    const work = path.join(stage, worker);
    await mkdir(work);
    for (const [id, rows] of remaining) {
      const card = rows.get(locale);
      if (!card || card.isVisible === false || !isListedGameTemplate(id)) continue;
      const staged = path.join(work, 'card');
      try {
        assert(!duplicates.has(id), 'Duplicate game card');
        if (existing.has(id)) {
          // Warm releases may have been materialized before publication taxonomy was supported.
          const taxonomy = publishedTaxonomy(card);
          if (Object.keys(taxonomy).length) {
            const file = path.join(templates, id, 'game.json');
            const game = JSON.parse(await readFile(file, 'utf8'));
            if (Object.entries(taxonomy).some(([key, value]) => !isDeepStrictEqual(game[key], value))) {
              const temp = path.join(work, 'game.json');
              await writeFile(temp, JSON.stringify({ ...game, ...taxonomy }));
              await rename(temp, file);
            }
          }
          gameIds.add(id);
          continue;
        }
        const hit = await materialize(card, rows, archiveCache, work, environment);
        if (hit) cacheHits++;
        else internalDownloads++;
        await rename(staged, path.join(templates, id)).catch(error => {
          if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        });
        gameIds.add(id);
      } catch (error) {
        errorsById.set(id, { id, message: (error as Error).message });
      } finally {
        await rm(staged, { recursive: true, force: true });
      }
    }
  };
  try {
    // Bound simultaneous archives; each worker owns its temporary files.
    const workers = await Promise.allSettled([prepareCards('first'), prepareCards('second')]);
    for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
    const orderedIds = [...translations.keys()].filter(id => gameIds.has(id));
    for (const id of translations.keys()) {
      const issue = errorsById.get(id);
      if (issue) issues.push(issue);
    }
    const release = { environment, publicationId: pub.publicationId, templates, gameIds: new Set(orderedIds), cacheHits, internalDownloads, issues };
    if (!gameIds.size && issues.length && !hasWithdrawal) return release;
    const index = path.join(stage, 'listed-games.json');
    for (const file of [path.join(releases, pub.publicationId, 'listed-games.json'), path.join(releases, 'active-games.json')]) {
      await writeFile(index, JSON.stringify(orderedIds));
      await rename(index, file);
    }
    if (online) {
      const temp = path.join(stage, 'publication.json');
      await writeFile(temp, JSON.stringify(pub));
      await rename(temp, path.join(releases, 'publication.json'));
      try { await retireCachedGames(root, pub); }
      catch (error) { issues.push({ id: 'templates', message: 'Prism cache cleanup: ' + (error as Error).message }); }
    }
    return release;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
