import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { listShelfFiles, verifyShelfRevision, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { cloudDataDir } from '../../shared/cloud-data-dir.ts';
import { zip } from '../../scripts/zip.mjs';
import { CloudError } from '../contracts/errors.ts';
import { normalizeGamePlayAssetPath, resolveSafeDiskFile } from './game-play-service.ts';

export type GameFileLocation = { id: string; workspaceId: string; ownerUserId: string; shelfProjectId?: string | null };
type GameFile = { path: string; bytes: number };
const LIMIT = 64 * 1024 * 1024;
const diskRevision = /^[a-f0-9]{64}$/;
const missing = () => new CloudError('NOT_FOUND', 'Game file or revision was not found.');
function checkSize(bytes: number) {
  if (bytes > LIMIT) throw new CloudError('QUOTA_EXCEEDED', 'Game ZIP exports are limited to 64 MiB.', { status: 413, applied: false });
}

function requireGameEntry(files: GameFile[]) {
  if (!files.some(file => file.path === 'index.html')) {
    throw new CloudError('INVALID_ARGUMENT', 'Add index.html to the game before sharing it.');
  }
}

function visible(name: string) {
  try { return normalizeGamePlayAssetPath(name) === name; }
  catch (error) { if (error instanceof CloudError) return false; throw error; }
}

async function diskFiles(root: string, directory = ''): Promise<GameFile[]> {
  const files: GameFile[] = [];
  async function visit(prefix: string) {
    const dir = path.join(root, prefix);
    if (!(await lstat(dir)).isDirectory()) throw missing();
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = path.posix.join(prefix, entry.name);
      if (!visible(name)) continue;
      if (entry.isDirectory()) await visit(name);
      if (entry.isFile()) files.push({ path: name, bytes: (await lstat(path.join(root, name))).size });
    }
  }
  try { await visit(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { if (directory) return []; throw missing(); } throw error; }
  return files.sort((a, b) => a.path < b.path ? -1 : 1);
}

export class GameBundleFiles {
  readonly dataDir: string;
  readonly shelf: ShelfClient | null;
  constructor(dataDir: string, shelf: ShelfClient | null) {
    this.dataDir = dataDir;
    this.shelf = shelf;
  }

  private root(game: GameFileLocation, revision?: string) {
    const owner = { workspaceId: game.workspaceId, userId: game.ownerUserId };
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(game.id)) throw missing();
    if (!revision) return path.join(cloudDataDir(this.dataDir, owner), 'games', game.id);
    if (!diskRevision.test(revision)) throw missing();
    return path.join(cloudDataDir(path.join(this.dataDir, 'share-snapshots'), owner), game.id, revision);
  }

  async list(game: GameFileLocation, revision?: string, directory?: 'wechat-minigame'): Promise<GameFile[]> {
    if (game.shelfProjectId && this.shelf) {
      const files = await listShelfFiles(this.shelf, game.shelfProjectId, undefined, revision, directory);
      return files.filter(file => visible(file.path)).map(file => ({ path: file.path, bytes: file.size }));
    }
    return diskFiles(this.root(game, revision), directory);
  }

  async read(game: GameFileLocation, name: string, revision?: string, maxBytes?: number) {
    const asset = normalizeGamePlayAssetPath(name);
    if (game.shelfProjectId && this.shelf) {
      const file = await this.shelf.read({ projectId: game.shelfProjectId, path: asset, revision });
      if (file.status !== 'ok') throw missing();
      verifyShelfRevision(revision, file.revision);
      return Buffer.from(file.body);
    }
    const safe = await resolveSafeDiskFile(this.root(game, revision), asset);
    if (!safe) throw missing();
    if (maxBytes === undefined) return readFile(safe);
    // A draft can grow after inventory. Read at most one byte beyond the remaining ZIP budget.
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of createReadStream(safe, { end: maxBytes })) {
      size += chunk.length;
      checkSize(LIMIT - maxBytes + size);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }

  /** Hash the exact bytes copied into a staging directory, then atomically expose it by digest. */
  async inspect(game: GameFileLocation, freeze: boolean) {
    let revision: string;
    let files: GameFile[];
    if (this.shelf && game.shelfProjectId) {
      revision = (await this.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
      files = await this.list(game, revision);
      if (freeze) requireGameEntry(files);
    } else {
      files = await this.list(game);
      if (freeze) requireGameEntry(files);
      const parent = path.dirname(this.root(game, '0'.repeat(64)));
      if (freeze) await mkdir(parent, { recursive: true });
      const staging = freeze ? await mkdtemp(path.join(parent, '.snapshot-')) : null;
      const hash = createHash('sha256');
      try {
        for (const file of files) {
          const source = await resolveSafeDiskFile(this.root(game), file.path);
          if (!source) throw missing();
          const digest = createHash('sha256');
          file.bytes = 0;
          const hashBytes = (chunk: Buffer | string) => {
            digest.update(chunk);
            file.bytes += Buffer.byteLength(chunk);
          };
          if (staging) {
            const target = path.join(staging, file.path);
            await mkdir(path.dirname(target), { recursive: true });
            const reader = createReadStream(source);
            reader.on('data', hashBytes);
            await pipeline(reader, createWriteStream(target, { flags: 'wx' }));
          } else {
            for await (const chunk of createReadStream(source)) hashBytes(chunk);
          }
          hash.update(JSON.stringify([file.path, digest.digest('hex')]));
        }
        revision = hash.digest('hex');
        if (staging) {
          try { await rename(staging, this.root(game, revision)); }
          catch (error) {
            if (!['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          }
        }
      } finally {
        if (staging) await rm(staging, { recursive: true, force: true });
      }
    }
    return { revision, fileCount: files.length, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0) };
  }

  async entries(game: GameFileLocation, revision?: string) {
    if (!revision && this.shelf && game.shelfProjectId) {
      revision = (await this.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
    }
    const files = await this.list(game, revision);
    if (files.length > 65535) throw new CloudError('QUOTA_EXCEEDED', 'Too many files for a ZIP export.', { status: 413 });
    // Stored ZIP entries use two name fields and 76 bytes of headers, plus one archive footer.
    let bytes = files.reduce((sum, file) => sum + 76 + 2 * Buffer.byteLength(file.path), 22);
    checkSize(bytes + files.reduce((sum, file) => sum + file.bytes, 0));
    requireGameEntry(files);
    const entries = [];
    for (const file of files) {
      const data = await this.read(game, file.path, revision, LIMIT - bytes);
      bytes += data.length;
      checkSize(bytes);
      entries.push({ name: file.path, data });
    }
    return entries;
  }

  async export(game: GameFileLocation, revision?: string) {
    return zip(await this.entries(game, revision));
  }
}
