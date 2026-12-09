import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import type { GameProjectRecord } from '../../src/services/game-ports.ts';
import type { GamePublication, GamePublicationStore } from '../../src/services/game-publication-store.ts';
import { GameWebPublishService } from '../../src/services/game-web-publish.ts';

function memoryPublicationStore(): GamePublicationStore {
  const byGameId = new Map<string, GamePublication>();
  const bySlugMap = new Map<string, GamePublication>();
  return {
    async byGame(id) {
      return byGameId.get(id) ?? null;
    },
    async bySlug(slug) {
      return bySlugMap.get(slug) ?? null;
    },
    async mutate(id, update) {
      const previous = byGameId.get(id) ?? null;
      const next = await update(previous);
      if (previous && previous.slug !== next.slug) bySlugMap.delete(previous.slug);
      byGameId.set(id, next);
      bySlugMap.set(next.slug, next);
      return next;
    },
  };
}

function mockShelfForRevisions(revisions: Record<string, Record<string, string>>, headRevision: string): ShelfClient {
  return {
    async getRevision() {
      return { revision: headRevision };
    },
    async list(options: { projectId: string; revision?: string; prefix?: string }) {
      const revision = options.revision || headRevision;
      const files = revisions[revision];
      if (!files) throw new Error(`Unknown revision ${revision}`);
      const entries = Object.entries(files)
        .filter(([filePath]) => !options.prefix || filePath.startsWith(options.prefix))
        .map(([filePath, content]) => ({
          kind: 'file' as const,
          path: filePath,
          size: Buffer.byteLength(content),
          etag: `etag-${revision}-${filePath}`,
        }));
      return { entries, revision, nextCursor: undefined };
    },
    async read(options: { projectId: string; path: string; revision?: string }) {
      const revision = options.revision || headRevision;
      const content = revisions[revision]?.[options.path];
      if (content === undefined) return { status: 'not_found' as const, revision };
      return {
        status: 'ok' as const,
        revision,
        body: new TextEncoder().encode(content),
        etag: `etag-${revision}-${options.path}`,
      };
    },
  } as unknown as ShelfClient;
}

test('GameWebPublishService preserves 409 optimistic lock by default and allows freezing a pinned historical Shelf revision when pinRevision=true', async () => {
  const workspaceId = randomUUID();
  const userId = randomUUID();
  const auth: AuthContext = {
    userId,
    workspaceId,
    role: 'owner',
    authMode: 'oidc',
    authMethod: 'session_cookie',
    scopes: ['projects:read', 'projects:write'],
  };
  const game: GameProjectRecord = {
    id: 'game-sa09',
    workspaceId,
    ownerUserId: userId,
    title: 'Neon Runner',
    description: '',
    genre: 'casual',
    style: null,
    cover: null,
    revision: '19',
    status: 'ready',
    shelfProjectId: 'shelf-sa09',
    updatedAt: '2026-12-02T00:00:00Z',
  };
  const shelf = mockShelfForRevisions(
    {
      '18': { 'index.html': '<!doctype html><html><body><main>V1</main></body></html>' },
      '19': { 'index.html': '<!doctype html><html><body><main>V2</main></body></html>' },
    },
    '19',
  );
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'opengame-sa09-publish-'));
  try {
    const files = new GameBundleFiles(dataDir, shelf);
    const service = new GameWebPublishService({
      files,
      projects: {
        async getProject(_auth, id) { return id === game.id ? game : null; },
        async searchProjects() { return []; },
      },
      store: memoryPublicationStore(),
      origin: 'https://opengame.example.test',
    });

    // Without pinRevision, publishing stale V1 against HEAD V2 must still fail with 409 REVISION_CONFLICT.
    await assert.rejects(
      () => service.change(auth, game.id, 'publish', '18'),
      (error: unknown) => error instanceof CloudError && error.status === 409 && error.code === 'REVISION_CONFLICT',
    );

    // With pinRevision=true, publishing historical V1 succeeds and freezes revision 18.
    const publishedV1 = await service.change(auth, game.id, 'publish', '18', undefined, { pinRevision: true });
    assert.equal(publishedV1.publication.sourceRevision, '18');
    const servedV1 = await service.readFile(publishedV1.publication.slug!, 'index.html');
    assert.ok(servedV1);
    assert.match(servedV1.data.toString('utf8'), /<main>V1<\/main>/);

    // Status scoped to V1 reports current; status scoped to V2 or HEAD reports outdated.
    const statusV1 = await service.status(auth, game.id, '18');
    const statusV2 = await service.status(auth, game.id, '19');
    const statusHead = await service.status(auth, game.id);
    assert.equal(statusV1.freshness, 'current');
    assert.equal(statusV2.freshness, 'outdated');
    assert.equal(statusHead.freshness, 'outdated');

    // Publishing V2 updates the frozen snapshot and flips freshness accordingly.
    const publishedV2 = await service.change(auth, game.id, 'publish', '19', undefined, { pinRevision: true });
    assert.equal(publishedV2.publication.sourceRevision, '19');
    const servedV2 = await service.readFile(publishedV2.publication.slug!, 'index.html');
    assert.ok(servedV2);
    assert.match(servedV2.data.toString('utf8'), /<main>V2<\/main>/);
    assert.equal((await service.status(auth, game.id, '18')).freshness, 'outdated');
    assert.equal((await service.status(auth, game.id, '19')).freshness, 'current');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
