/**
 * Library asset files in Shelf (OPEND-6234).
 *
 * In the cloud every library file lives in Shelf, where the Agent works too. Generated and uploaded files are
 * committed to one library project per workspace at `<assetId>/<versionId>/<filename>`; files found in a game stay
 * in the game's project and files uploaded in a conversation stay in the attachments project. PostgreSQL keeps only
 * the index: each version records the project, path, revision and etag of its file, and reads are pinned to that
 * revision so a game changing the file later never changes a library version.
 *
 * Versions written before the move have no Shelf location; their bytes are still read from the S3 blob store until
 * the migration script has moved them.
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { loadShelfSdk } from '../../gateway/cloud/shelf/client.ts';
import { CloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { workspaces } from '../db/schema/auth.ts';
import { workspaceBlobKey } from '../infra/storage.ts';
import { and, eq, isNull } from 'drizzle-orm';

/** Shelf reads are made in pieces of this size, so a large video never sits whole in memory. */
export const LIBRARY_READ_CHUNK_BYTES = 8 * 1024 * 1024;

/** Where a version's file is in Shelf. `size` is the recorded byte length. */
export type LibraryFileLocation = { projectId: string; path: string; revision: string; etag?: string; size: number };

/** Inclusive byte range, already checked against the file size. */
export type LibraryByteRange = { start: number; end: number };

export interface LibraryFileStore {
  /** Commits a generated or uploaded file to the workspace's library project. Retrying the same version writes once. */
  put(input: {
    workspaceId: string;
    assetId: string;
    versionId: string;
    filename: string;
    body: Uint8Array;
    contentType: string;
  }): Promise<LibraryFileLocation>;
  /** The file's bytes in order, in pieces of at most `LIBRARY_READ_CHUNK_BYTES`; only `range` when given. */
  read(location: LibraryFileLocation, range?: LibraryByteRange): AsyncIterable<Uint8Array>;
  /** Removes a file from the workspace's library project. Files of games and attachments are never removed. */
  remove(workspaceId: string, location: Pick<LibraryFileLocation, 'projectId' | 'path'>, versionId: string): Promise<void>;
}

/** The Shelf create request ID of a workspace's library project; a retried create never makes two. */
export function libraryProjectRequestId(workspaceId: string): string {
  return `og-library:${workspaceId}`;
}

export function libraryFilePath(assetId: string, versionId: string, filename: string): string {
  return `${assetId}/${versionId}/${filename}`;
}

/** The Shelf columns of an `asset_versions` row. */
export type VersionShelfColumns = {
  shelfProjectId?: string | null;
  shelfPath?: string | null;
  shelfRevision?: string | null;
  shelfEtag?: string | null;
  sizeBytes: number | bigint | string;
};

export function versionLocation(row: VersionShelfColumns): LibraryFileLocation | null {
  if (!row.shelfProjectId || !row.shelfPath || !row.shelfRevision) return null;
  return {
    projectId: row.shelfProjectId,
    path: row.shelfPath,
    revision: row.shelfRevision,
    ...(row.shelfEtag ? { etag: row.shelfEtag } : {}),
    size: Number(row.sizeBytes),
  };
}

/** The Shelf columns to store for a location. */
export function locationColumns(location: LibraryFileLocation) {
  return {
    shelfProjectId: location.projectId,
    shelfPath: location.path,
    shelfRevision: location.revision,
    shelfEtag: location.etag ?? null,
  };
}

function shelfErrorCode(error: unknown): string | undefined {
  try {
    return error instanceof loadShelfSdk().ShelfError ? error.code : undefined;
  } catch {
    return undefined;
  }
}

/** A version whose file Shelf no longer has (deleted from the game, or the revision is gone). */
export function libraryFileGone(): CloudError {
  return new CloudError('ASSET_VERSION_UNAVAILABLE', 'The file of this asset version is no longer available', {
    status: 404,
    details: { reason: 'file_gone' },
  });
}

function libraryShelfFailure(error: unknown): Error {
  if (error instanceof CloudError) return error;
  if (shelfErrorCode(error) === 'not_found') return libraryFileGone();
  return new CloudError('STORAGE_ERROR', 'Library files are temporarily unavailable', { status: 503, cause: error });
}

function shelfUnavailable(): CloudError {
  return new CloudError('SERVICE_UNAVAILABLE', 'Library files need Shelf, which is not configured for this process', {
    status: 503,
  });
}

/** Reads every piece of a file into one buffer, refusing files over `maxBytes`. */
export async function readLibraryBuffer(
  store: Pick<LibraryFileStore, 'read'>,
  location: LibraryFileLocation,
  maxBytes = Number.MAX_SAFE_INTEGER,
): Promise<Buffer> {
  if (location.size > maxBytes) {
    throw new CloudError('INVALID_ARGUMENT', `Asset file exceeds ${maxBytes} bytes`, { status: 413 });
  }
  const parts: Uint8Array[] = [];
  for await (const part of store.read(location)) parts.push(part);
  return Buffer.concat(parts);
}

/**
 * The bytes of a library version: from Shelf when it has a location, otherwise from the S3 blob store it was
 * written to before the move.
 */
export async function readVersionBytes(
  deps: { storage: Pick<StoragePort, 'getObjectBuffer'>; library: Pick<LibraryFileStore, 'read'> | null | undefined },
  workspaceId: string,
  row: VersionShelfColumns & { sha256: string },
  maxBytes?: number,
): Promise<Buffer> {
  const location = versionLocation(row);
  if (!location) return deps.storage.getObjectBuffer(workspaceBlobKey(workspaceId, row.sha256), maxBytes);
  if (!deps.library) throw shelfUnavailable();
  return readLibraryBuffer(deps.library, location, maxBytes);
}

export class ShelfLibraryFileStore implements LibraryFileStore {
  private readonly db: Database;
  private readonly client: () => ShelfClient | null;
  private readonly projects = new Map<string, string>();

  constructor(options: { db: Database; client: () => ShelfClient | null }) {
    this.db = options.db;
    this.client = options.client;
  }

  private shelf(): ShelfClient {
    const client = this.client();
    if (!client) throw shelfUnavailable();
    return client;
  }

  /** The workspace's library project, created and recorded on first use. */
  async libraryProject(workspaceId: string): Promise<string> {
    const cached = this.projects.get(workspaceId);
    if (cached) return cached;
    const [row] = await this.db
      .select({ projectId: workspaces.libraryShelfProjectId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    if (!row) throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace not found', { status: 403 });
    let projectId = row.projectId;
    if (!projectId) {
      const created = await this.shelf().createProject({ requestId: libraryProjectRequestId(workspaceId), title: 'OpenGame library' });
      projectId = created.projectId;
      // A concurrent first write creates the same project (same request ID), so whichever records first wins.
      await this.db
        .update(workspaces)
        .set(asUpdate(workspaces, { libraryShelfProjectId: projectId }))
        .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.libraryShelfProjectId)));
    }
    this.projects.set(workspaceId, projectId);
    return projectId;
  }

  async put(input: Parameters<LibraryFileStore['put']>[0]): Promise<LibraryFileLocation> {
    try {
      const projectId = await this.libraryProject(input.workspaceId);
      const path = libraryFilePath(input.assetId, input.versionId, input.filename);
      // TODO(shelf): commit a blob uploaded with `uploadBlob()` by `blobSha256` once the SDK exposes it, so large
      // files stream instead of being held whole in memory.
      const result = await this.shelf().commit({
        projectId,
        requestId: `og-library-put:${input.versionId}`,
        puts: [{ path, body: input.body, contentType: input.contentType }],
      });
      const file = result.files.find(entry => entry.path === path);
      return {
        projectId,
        path,
        revision: result.revision,
        ...(file?.etag ? { etag: file.etag } : {}),
        size: file?.size ?? input.body.byteLength,
      };
    } catch (error) {
      throw libraryShelfFailure(error);
    }
  }

  async *read(location: LibraryFileLocation, range?: LibraryByteRange): AsyncIterable<Uint8Array> {
    const client = this.shelf();
    const start = range?.start ?? 0;
    const end = range?.end ?? location.size - 1;
    for (let offset = start; offset <= end; offset += LIBRARY_READ_CHUNK_BYTES) {
      const last = Math.min(end, offset + LIBRARY_READ_CHUNK_BYTES - 1);
      let result;
      try {
        result = await client.read({
          projectId: location.projectId,
          path: location.path,
          revision: location.revision,
          range: `bytes=${offset}-${last}`,
        });
      } catch (error) {
        throw libraryShelfFailure(error);
      }
      if (result.status !== 'ok') throw libraryFileGone();
      if (location.etag && result.etag && result.etag !== location.etag) throw libraryFileGone();
      yield result.body;
    }
  }

  async remove(workspaceId: string, location: Pick<LibraryFileLocation, 'projectId' | 'path'>, versionId: string): Promise<void> {
    const projectId = await this.libraryProject(workspaceId);
    if (location.projectId !== projectId) return;
    try {
      await this.shelf().commit({ projectId, requestId: `og-library-delete:${versionId}`, deletes: [location.path] });
    } catch (error) {
      if (shelfErrorCode(error) === 'not_found') return;
      throw libraryShelfFailure(error);
    }
  }
}

/**
 * A stable UUID for `seed`, so a retried job names the same asset and version and its Shelf write (keyed by the
 * version) happens once.
 */
export function deterministicUuid(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Writes a Shelf file to `destPath`, returning its size and SHA-256. */
export async function writeLibraryFileTo(
  store: Pick<LibraryFileStore, 'read'>,
  location: LibraryFileLocation,
  destPath: string,
  maxBytes: number,
): Promise<{ bytes: number; sha256: string }> {
  if (location.size > maxBytes) {
    throw new CloudError('INVALID_ARGUMENT', `Asset file exceeds ${maxBytes} bytes`, { status: 413 });
  }
  const digest = createHash('sha256');
  let bytes = 0;
  const out = createWriteStream(destPath, { mode: 0o600 });
  try {
    for await (const part of store.read(location)) {
      digest.update(part);
      bytes += part.byteLength;
      if (!out.write(part)) await once(out, 'drain');
    }
  } finally {
    out.end();
    await finished(out).catch(() => {});
  }
  return { bytes, sha256: digest.digest('hex') };
}
