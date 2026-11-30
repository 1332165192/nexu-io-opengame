// Materialize the selected Prism release for the local Game Studio and its MCP tools.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readProjectZip } from './project-zip.ts';
import { boundedMediaBody, mediaDigest } from './repository-media.ts';
import { isListedGameTemplate } from './game-contract.ts';

const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
async function download(url: string, limit: number) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  return boundedMediaBody(response, limit);
}
type Card = {
  id: string; name: string; summary: string; controls: string; isVisible?: boolean;
  source?: string; coverImageUrl?: string; creationPrompt?: string;
};
export async function syncPrismGameTemplates(environment: string, root: string) {
  assert(environment === 'dev' || environment === 'prod', 'Invalid OPENGAME_PRISM_ENV');
  const origin = environment === 'prod' ? 'https://r.open-design.ai' : 'https://r.powerformer.net';
  const body = await download(origin + '/resources/' + resourceId + '/channels/default/main.json', 16 * 1024 * 1024);
  const pub = JSON.parse(body.toString()) as {
    resourceId: string; environment: string; channel: string; publicationId: string;
    content: Record<string, { pageId: string; games: Card[] }>;
  };
  assert(pub.resourceId === resourceId && pub.environment === environment && pub.channel === 'default');
  assert(/^[a-f0-9-]{36}$/.test(pub.publicationId));
  const locales = new Map<string, Map<string, Card>>();
  for (const [locale, page] of Object.entries(pub.content)) {
    assert(page.pageId === 'templates.game' && Array.isArray(page.games));
    const cards = new Map<string, Card>();
    for (const card of page.games) {
      assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.id) && !cards.has(card.id));
      for (const text of [card.name, card.summary, card.controls]) assert(typeof text === 'string' && text.trim());
      cards.set(card.id, card);
    }
    locales.set(locale, cards);
  }
  const english = locales.get('en');
  assert(english, 'Published game resource has no English catalog');
  const releases = path.join(root, environment);
  const archiveCache = path.join(root, 'objects');
  await mkdir(releases, { recursive: true });
  await mkdir(archiveCache, { recursive: true });
  const destination = path.join(releases, pub.publicationId);
  const templates = path.join(destination, 'games');
  try {
    assert((await stat(templates)).isDirectory(), 'Invalid cached Prism release');
    return { environment, publicationId: pub.publicationId, templates, cacheHits: 0, internalDownloads: 0 };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const stage = await mkdtemp(path.join(releases, '.sync-'));
  let cacheHits = 0, internalDownloads = 0;
  try {
    await mkdir(path.join(stage,'games'));
    for (const [id, card] of english) {
      if (card.isVisible === false || !isListedGameTemplate(id)) continue;
      const hashes = new Set<string>();
      for (const cards of locales.values()) {
        const row = cards.get(id);
        if (!row) continue;
        const source = /^https:\/\/r-internal\.powerformer\.net\/files\/([a-f0-9]{64})$/.exec(row.source ?? '');
        if (source) hashes.add(source[1]);
        // Older cards link a repository in source and pin the archive in their creation prompt.
        for (const match of (row.creationPrompt ?? '').matchAll(/https:\/\/r\.open-design\.ai\/files\/([a-f0-9]{64})\b/g)) hashes.add(match[1]);
      }
      assert(hashes.size === 1, 'Expected one published source archive for ' + id);
      const [hash] = hashes;
      const file = path.join(archiveCache, hash + '.zip');
      let bytes: Buffer;
      try { bytes = await readFile(file); cacheHits++; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        bytes = await download('https://r-internal.powerformer.net/files/' + hash, 50 * 1024 * 1024);
        assert.equal(mediaDigest(bytes), hash, 'Internal archive integrity: ' + id);
        const temp = path.join(stage, hash + '.zip');
        await writeFile(temp, bytes); await rename(temp, file); internalDownloads++;
      }
      assert.equal(mediaDigest(bytes), hash, 'Cached archive integrity: ' + id);
      const files = readProjectZip(bytes);
      const game = JSON.parse(files.get('game.json')?.toString() ?? 'null');
      assert(game?.id === id && files.has('index.html'), 'Invalid template: ' + id);
      const dir = path.join(stage,'games',id);
      const i18n = Object.fromEntries([...locales].flatMap(([locale, cards]) => {
        const row = cards.get(id);
        return row && row.isVisible !== false ? [[locale,{ title: row.name, description: row.summary, controls: row.controls }]] : [];
      }));
      files.set('game.json', Buffer.from(JSON.stringify({ ...game, title: card.name, description: card.summary, controls: card.controls, i18n })));
      if (card.coverImageUrl) {
        const coverHash = /^https:\/\/r\.open-design\.ai\/files\/([a-f0-9]{64})$/.exec(card.coverImageUrl)?.[1];
        assert(coverHash && typeof game.cover === 'string' && files.has(game.cover), 'Invalid cover: ' + id);
        if (mediaDigest(files.get(game.cover)!) !== coverHash) {
          const cover = await download(card.coverImageUrl, 20 * 1024 * 1024);
          assert.equal(mediaDigest(cover), coverHash); files.set(game.cover, cover);
        }
      }
      for (const [name, data] of files) {
        const target = path.join(dir, name);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target,data);
      }
    }
    try { await rename(stage,destination); }
    catch (error) { if (!['EEXIST','ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; }
    return { environment, publicationId: pub.publicationId, templates, cacheHits, internalDownloads };
  } finally { await rm(stage, { recursive: true, force: true }); }
}
