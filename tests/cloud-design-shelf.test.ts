// Cloud Design Studio storage (OPEND-6489): design records stay with the service while project files live in Shelf,
// one Shelf project per design project, and each version names the Shelf revision its files were saved at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DesignError, DesignProjects, diskDesignRecords } from '../design-projects.ts';
import { loadShelfSdk, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { shelfDesignFiles } from '../gateway/cloud/shelf/design-files.ts';

/** A Shelf stand-in with revisions, request deduplication and base-revision checks, as Shelf has. */
function fakeShelf() {
  const { ShelfError } = loadShelfSdk();
  const projects = new Map<string, Map<string, Buffer>[]>();
  const requests = new Map<string, unknown>();
  const commits: { puts: string[]; deletes: string[] }[] = [];
  /** Shelf projects that are unavailable for now. */
  const down = new Set<string>();
  const etag = (body: Buffer) => `e-${body.length}-${body.toString('base64').slice(0, 12)}`;
  const at = (projectId: string, revision?: string) => {
    if (down.has(projectId)) throw new ShelfError('unavailable', 'Shelf is unavailable');
    const revisions = projects.get(projectId);
    if (!revisions) throw new ShelfError('not_found', 'project not found');
    const index = revision === undefined ? revisions.length - 1 : Number(revision) - 1;
    if (!revisions[index]) throw new ShelfError('not_found', 'revision not found');
    return { files: revisions[index], revision: String(index + 1) };
  };
  const client = {
    async createProject(input: { requestId: string; files: { path: string; body: Uint8Array | string }[] }) {
      const seen = requests.get(input.requestId);
      if (seen) return seen;
      const projectId = `shelf-${projects.size + 1}`;
      projects.set(projectId, [new Map(input.files.map(file => [file.path, Buffer.from(file.body)]))]);
      const result = { projectId, revision: '1' };
      requests.set(input.requestId, result);
      return result;
    },
    async commit(input: { projectId: string; requestId: string; baseRevision: string; puts: { path: string; body: Uint8Array | string }[]; deletes: string[] }) {
      const seen = requests.get(input.requestId);
      if (seen) return seen;
      const current = at(input.projectId);
      if (current.revision !== input.baseRevision) throw new ShelfError('conflict', 'base revision moved');
      const next = new Map(current.files);
      for (const file of input.puts) next.set(file.path, Buffer.from(file.body));
      for (const file of input.deletes) next.delete(file);
      projects.get(input.projectId)!.push(next);
      commits.push({ puts: input.puts.map(file => file.path), deletes: input.deletes });
      const result = { revision: String(projects.get(input.projectId)!.length), files: [] };
      requests.set(input.requestId, result);
      return result;
    },
    async read(input: { projectId: string; path: string; revision?: string }) {
      const { files, revision } = at(input.projectId, input.revision);
      const body = files.get(input.path);
      if (!body) throw new ShelfError('not_found', 'file not found');
      return { status: 'ok', body: new Uint8Array(body), revision, etag: etag(body), contentType: 'application/octet-stream' };
    },
    async getRevision(input: { projectId: string }) {
      return { revision: at(input.projectId).revision };
    },
    async list(input: { projectId: string; revision?: string }) {
      const { files, revision } = at(input.projectId, input.revision);
      return { revision, entries: [...files].map(([filePath, body]) => ({ kind: 'file', path: filePath, size: body.length, etag: etag(body) })) };
    },
  } as unknown as ShelfClient;
  return { client, projects, commits, down };
}

async function cloudDesigns() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'og-design-shelf-'));
  const shelf = fakeShelf();
  const service = new DesignProjects(dir);
  const records = diskDesignRecords(path.join(dir, 'design'));
  /** Record saves that fail, as a database write can after the Shelf step succeeded. */
  const failSaves = { count: 0 };
  const failVersions = { count: 0 };
  service.setStores({
    records: { ...records, save: async project => { if (failSaves.count > 0) { failSaves.count--; throw new Error('database unavailable'); } return records.save(project); },
      addVersion: async (id, version) => { if (failVersions.count > 0) { failVersions.count--; throw new Error('database unavailable'); } return records.addVersion(id, version); } },
    files: shelfDesignFiles({ client: shelf.client, ownerKey: 'ws/w1/u/u1' }),
    previewBase: projectId => `https://preview.example/motion-api/design/raw/${projectId}/~t/token/`,
  });
  return { dir, shelf, service, failSaves, failVersions };
}

test('cloud design projects keep files in Shelf and versions by Shelf revision', async () => {
  const { dir, shelf, service } = await cloudDesigns();
  try {
    const created = await service.create({ requestId: 'create-1', scenario: 'web', title: 'Launch page' });
    assert.equal(shelf.projects.size, 1, 'one Shelf project per design project');
    assert.equal((await service.create({ requestId: 'create-1', scenario: 'web', title: 'Launch page' })).id, created.id, 'a retried create returns the same project');
    assert.equal(shelf.projects.size, 1);
    assert.equal(created.previewBase, `https://preview.example/motion-api/design/raw/${created.id}/~t/token/`);
    assert.equal(created.previewUrl, `${created.previewBase}${created.entry}`);
    assert.equal((created as Record<string, unknown>).shelfProjectId, undefined, 'the Shelf project stays internal');
    assert.equal(created.revision, '1');
    assert.ok(created.files.some(file => file.path === created.entry));

    const firstHtml = (await service.readRawFile(created.id, created.entry)).body.toString();
    const written = await service.write(created.id, {
      requestId: 'write-1', expectedRevision: created.revision, files: [{ path: created.entry, content: '<h1>Second</h1>' }],
    });
    assert.equal(written.project.revision, '2');
    assert.equal(written.version.revision, '2');
    await assert.rejects(service.write(created.id, {
      requestId: 'write-2', expectedRevision: created.revision, files: [{ path: created.entry, content: '<h1>Stale</h1>' }],
    }), (error: unknown) => error instanceof DesignError && error.code === 'VERSION_CONFLICT', 'a write based on an older revision is refused');

    // Earlier versions are read back from Shelf by revision and restored by a new commit.
    const { versions } = await service.listVersions(created.id);
    const first = versions.find(version => version.revision === '1')!;
    assert.equal((await service.readRawFile(created.id, created.entry, first.id)).body.toString(), firstHtml);
    assert.equal((await service.readRawFile(created.id, created.entry)).body.toString(), '<h1>Second</h1>');
    const restored = await service.restoreVersion(created.id, first.id, { requestId: 'restore-1', expectedRevision: '2' });
    assert.equal(restored.changed, true);
    assert.deepEqual(shelf.commits.at(-1), { puts: [created.entry], deletes: [] }, 'a restore writes back only the files that differ');
    assert.equal(restored.project.revision, '3');
    assert.equal((await service.readRawFile(created.id, created.entry)).body.toString(), firstHtml);

    const renamed = await service.rename(created.id, { title: 'Renamed', requestId: 'rename-1' });
    assert.equal(renamed.title, 'Renamed');
    const copy = await service.duplicate(created.id, { requestId: 'dup-1' });
    assert.notEqual(copy.id, created.id);
    assert.equal(shelf.projects.size, 2, 'a copy gets its own Shelf project');
    assert.equal((await service.readRawFile(copy.id, copy.entry)).body.toString(), firstHtml);
    assert.deepEqual((await service.list()).map(project => project.id).sort(), [created.id, copy.id].sort());

    await service.trash(copy.id, 'trash-1');
    assert.deepEqual((await service.list({ trashed: true })).map(project => project.id), [copy.id]);
    await service.remove(copy.id, 'remove-1');
    assert.deepEqual((await service.list()).map(project => project.id), [created.id]);
    await assert.rejects(service.readRawFile(copy.id, copy.entry), (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a create retried after a failure part-way keeps one Shelf project', async () => {
  const { dir, shelf, service, failSaves, failVersions } = await cloudDesigns();
  try {
    failSaves.count = 1;
    await assert.rejects(service.create({ requestId: 'create-retry', scenario: 'web', title: 'Retry' }), /database unavailable/);
    assert.equal(shelf.projects.size, 1, 'the files were stored before the record failed');
    failVersions.count = 1;
    await assert.rejects(service.create({ requestId: 'create-retry', scenario: 'web', title: 'Retry' }), /database unavailable/);
    // The record is saved now; a retry with other arguments is refused rather than answered with this project.
    await assert.rejects(service.create({ requestId: 'create-retry', scenario: 'web', title: 'Other' }),
      (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT');
    const created = await service.create({ requestId: 'create-retry', scenario: 'web', title: 'Retry' });
    assert.equal(shelf.projects.size, 1, 'the retry reuses the Shelf project');
    assert.equal((await service.listVersions(created.id)).versions.length, 1);
    assert.equal((await service.readRawFile(created.id, created.entry)).body.length > 0, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the project list still shows a project whose Shelf files are unavailable for now', async () => {
  const { dir, shelf, service } = await cloudDesigns();
  try {
    const reachable = await service.create({ requestId: 'list-1', scenario: 'web', title: 'Reachable' });
    const unreachable = await service.create({ requestId: 'list-2', scenario: 'web', title: 'Unreachable' });
    shelf.down.add('shelf-2');
    const listed = await service.list();
    assert.deepEqual(listed.map(project => project.id).sort(), [reachable.id, unreachable.id].sort());
    assert.equal(listed.find(project => project.id === unreachable.id)?.revision, '1', 'it shows its current version');
    await assert.rejects(service.get(unreachable.id), (error: unknown) => error instanceof DesignError && error.status === 503);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
