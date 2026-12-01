import { createHash } from 'node:crypto';
import { createShelfClient, ShelfError, type ShelfClient } from '@powerformer-internal/shelf-sdk';
import { runtimeEnv } from '../../shared/runtime-env.ts';

type Seed = { requestId: string; title: string; files: ReadonlyMap<string, Buffer> };

/** The authenticated bridge supplies the workspace; a client-supplied idempotency key is only unique within it. */
export function shelfRemixWriter(client: Pick<ShelfClient, 'createProject'>, workspaceId: string) {
  return async ({ requestId, title, files }: Seed) => {
    const scopedId = 'opengame-remix-' + createHash('sha256').update(JSON.stringify([workspaceId, requestId])).digest('hex');
    try {
      const created = await client.createProject({ requestId: scopedId, title,
        files: [...files].sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
          .map(([path, body]) => ({ path, body })),
      });
      if (!created.projectId || created.projectId.startsWith('stub-') || !created.revision) {
        throw Object.assign(new Error('Shelf did not confirm a persisted project'), { status: 502 });
      }
      return created;
    } catch (error) {
      if (error instanceof ShelfError) {
        const status = error.code === 'too_large' ? 413 : error.code === 'conflict' ? 409 : 503;
        throw Object.assign(new Error(`Shelf project creation failed (${error.code})`), { status });
      }
      throw error;
    }
  };
}

export function shelfRemixFileReader(client: Pick<ShelfClient, 'read'>) {
  return async (projectId: string, path: string, revision?: string) => {
    try {
      const result = await client.read({ projectId, path, revision });
      if (result.status === 'ok' && (!revision || revision === result.revision)) return Buffer.from(result.body);
    } catch (error) {
      if (error instanceof ShelfError && error.code === 'not_found') {
        throw Object.assign(new Error('Game file not found'), { code: 'ENOENT', status: 404 });
      }
    }
    throw Object.assign(new Error('Shelf game file is unavailable'), { status: 503 });
  };
}

export function shelfRemixFileList(client: Pick<ShelfClient, 'list'>) {
  return async (projectId: string) => {
    const files: Array<{ path: string; bytes: number }> = [];
    const seen = new Set<string>();
    let revision: string | undefined, cursor: string | undefined;
    do {
      const page = await client.list({ projectId, recursive: true, cursor });
      if (revision && revision !== page.revision) throw Object.assign(new Error('Shelf project changed during listing'), { status: 409 });
      revision = page.revision;
      for (const entry of page.entries) if (entry.kind === 'file') files.push({ path: entry.path, bytes: entry.size });
      cursor = page.nextCursor;
      if (cursor) {
        if (seen.has(cursor)) throw Object.assign(new Error('Shelf returned a repeated cursor'), { status: 502 });
        seen.add(cursor);
      }
    } while (cursor);
    return { revision, files };
  };
}

export function configuredRemixShelf(env: NodeJS.ProcessEnv) {
  const vars = runtimeEnv.with(env);
  const baseUrl = vars.get('shelfUrl');
  const token = vars.get('shelfServiceToken');
  if (!baseUrl && !token) return undefined;
  if (!baseUrl || !token) throw new Error('Shelf Remix requires both a service URL and a service token');
  return createShelfClient({ baseUrl, getAuthorization: () => `Bearer ${token}` });
}
