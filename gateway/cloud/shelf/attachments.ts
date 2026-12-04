/**
 * Conversation attachments in Shelf (OPEND-6095).
 *
 * In the cloud the Agent runs in a Pilot sandbox that cannot read the server data disk, so the files a user
 * uploads in a conversation and the screenshots of preview annotations are written to Shelf, which both the
 * server and the sandbox reach. Their names, types and sizes stay recorded on the data disk, like a game's
 * metadata; only the bytes go to Shelf.
 *
 * Where an attachment goes in Shelf is decided only here (`attachmentProjectRequestId` and
 * `attachmentPath`). Until the Shelf owners settle it, each workspace has one attachments project and a
 * file lives at `<attachment ID>/<relative path>`. The project ID is recorded per workspace, so files
 * written earlier stay readable if the rule changes.
 *
 * Pilot reads attachments only from the project its session is bound to (`shelf://` references, Pilot SDK 0.3.0),
 * so before a turn the attachments it uses are copied into the game's project under `SHELF_ATTACHMENTS_DIR`.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { atomicAssetJson } from '../../asset-library.ts';
import type { AttachmentFile, AttachmentLocation, AttachmentStore } from '../../super-agent-attachments.ts';
import type { WorkspaceStore } from '../../../workspace.ts';
import { CloudTurnError } from '../pilot/models.ts';
import { loadShelfSdk, SHELF_ATTACHMENTS_DIR, type ShelfClient } from './client.ts';
import type { LibraryIndexer } from './library-index.ts';

export const ATTACHMENT_MESSAGES = {
  full: 'The upload space is full. Remove some files and try again.',
  unavailable: 'Uploaded files are temporarily unavailable. Try again in a moment.',
  invalidPath: 'This file name or folder path cannot be used. Rename it and try again.',
} as const;

/** The Shelf create request ID of a workspace's attachments project; a retried create never makes two. */
export function attachmentProjectRequestId(workspaceKey: string): string {
  return `og-attachments:${workspaceKey}`;
}

/** The path of an attachment file inside its project. */
export function attachmentPath(file: AttachmentFile): string {
  return file.kind === 'upload' ? `${file.id}/${file.relativePath}` : `${file.id}/${file.filename}`;
}

type ShelfLocation = { projectId: string; path: string };

/** A file copied into a game's project: where it is (pinned to `revision` when given) and its path under the attachments folder. */
export type GameAttachmentCopy = { from: ShelfLocation & { revision?: string }; contentType: string; path?: string };

/** Where an attachment stored at `path` of its attachments project is copied in a game's project. */
export function gameAttachmentPath(path: string): string {
  return `${SHELF_ATTACHMENTS_DIR}/${path}`;
}

/** Maps a Shelf failure to what the server answers: a full project, a bad path, or Shelf being unavailable. */
function shelfFailure(error: unknown): Error {
  if (error instanceof CloudTurnError) return error;
  const code = error instanceof loadShelfSdk().ShelfError ? error.code : undefined;
  if (code === 'not_found') return new Error('UPLOAD_NOT_FOUND');
  if (code === 'too_large') return new CloudTurnError(413, 'upload_space_full', ATTACHMENT_MESSAGES.full);
  if (code === 'invalid_path') return new CloudTurnError(400, 'invalid_attachment_path', ATTACHMENT_MESSAGES.invalidPath);
  return new CloudTurnError(503, 'attachments_unavailable', ATTACHMENT_MESSAGES.unavailable);
}

export type ShelfAttachmentStore = AttachmentStore & {
  /** Where a stored file is and its size, or null when Shelf does not have it. */
  find(file: AttachmentFile, location?: AttachmentLocation): Promise<(ShelfLocation & { size: number }) | null>;
  /**
   * Copies files into a game's project at `gameAttachmentPath(<path, or their own path>)`, so the Agent of a session
   * bound to that project can read them. Files already there are not written again.
   */
  copyToGame(projectId: string, files: readonly GameAttachmentCopy[]): Promise<void>;
};

/**
 * Keeps attachment bytes in the workspace's Shelf attachments project. `root` is the conversation service's
 * directory on the data disk, where the project ID is recorded.
 */
export function shelfAttachmentStore(input: {
  client: ShelfClient;
  store: WorkspaceStore;
  root: string;
  workspaceKey: string;
  /** Puts uploaded images, audio and video into the workspace's library (OPEND-6234); none in the local app. */
  indexLibrary?: () => LibraryIndexer | undefined;
}): ShelfAttachmentStore {
  const { client, store, root, workspaceKey } = input;
  let projectId: string | undefined;

  const recordFile = () => store.safePath('attachments-project.json', root);

  /** The workspace's attachments project, created on first use. */
  const project = async (): Promise<string> => {
    if (projectId) return projectId;
    const recorded = await readFile(await recordFile(), 'utf8')
      .then(raw => (JSON.parse(raw) as { projectId?: unknown }).projectId)
      .catch(() => undefined);
    if (typeof recorded === 'string' && recorded) return (projectId = recorded);
    const created = await client.createProject({ requestId: attachmentProjectRequestId(workspaceKey), title: 'OpenGame attachments' });
    await atomicAssetJson(await recordFile(), { projectId: created.projectId });
    return (projectId = created.projectId);
  };

  const locate = async (file: AttachmentFile, location?: AttachmentLocation): Promise<ShelfLocation> =>
    location?.shelf ?? { projectId: await project(), path: attachmentPath(file) };

  return {
    async write(file, body, contentType) {
      try {
        const target = { projectId: await project(), path: attachmentPath(file) };
        const result = await client.commit({
          projectId: target.projectId,
          requestId: `og-attachment:${file.id}`,
          puts: [{ path: target.path, body: new Uint8Array(body), contentType }],
        });
        const written = result.files.find(entry => entry.path === target.path);
        const index = file.kind === 'upload' ? input.indexLibrary?.() : undefined;
        if (index && written) {
          // The upload is saved either way; if the library cannot take it, it is only missing from the library.
          await index({
            projectId: target.projectId,
            revision: result.revision,
            files: [{ path: written.path, size: written.size, etag: written.etag }],
            source: 'upload',
          }).catch(error => console.warn('[attachments] Could not add the upload to the library', { error: (error as Error)?.message }));
        }
        return { shelf: target };
      } catch (error) {
        throw shelfFailure(error);
      }
    },
    async read(file, location) {
      try {
        const target = await locate(file, location);
        const result = await client.read(target);
        if (result.status !== 'ok') throw new Error('UPLOAD_NOT_FOUND');
        return Buffer.from(result.body);
      } catch (error) {
        throw error instanceof Error && error.message === 'UPLOAD_NOT_FOUND' ? error : shelfFailure(error);
      }
    },
    async find(file, location) {
      try {
        const target = await locate(file, location);
        const meta = await client.stat(target);
        return meta ? { ...target, size: meta.size } : null;
      } catch (error) {
        const failure = shelfFailure(error);
        if (failure.message === 'UPLOAD_NOT_FOUND') return null;
        throw failure;
      }
    },
    async copyToGame(gameProjectId, files) {
      try {
        const puts = [];
        for (const file of files) {
          const path = gameAttachmentPath(file.path ?? file.from.path);
          if (await client.stat({ projectId: gameProjectId, path })) continue;
          const result = await client.read(file.from);
          if (result.status !== 'ok') throw new Error('UPLOAD_NOT_FOUND');
          puts.push({ path, body: new Uint8Array(result.body), contentType: file.contentType });
        }
        if (!puts.length) return;
        // The same files copied again, after an uncertain result, are one commit.
        const requestId = createHash('sha256').update(puts.map(put => put.path).join('\n')).digest('hex').slice(0, 32);
        await client.commit({ projectId: gameProjectId, requestId: `og-attachment-copy:${requestId}`, puts });
      } catch (error) {
        throw shelfFailure(error);
      }
    },
  };
}
