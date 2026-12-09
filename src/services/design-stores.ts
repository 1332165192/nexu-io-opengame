import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { DesignRecordsByOwner, DesignRecordStore, DesignReceipt, StoredDesignProject, DesignOwner } from '../contracts/design-store.ts';
import type { DesignVersion } from '../../shared/design-project.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { designProjects, designProjectVersions } from '../db/schema/design-projects.ts';
import { idempotencyReceipts } from '../db/schema/jobs.ts';
import { jsonbText } from './agent-conversations.ts';
import { heldAdvisoryLocks } from './pg-held-lock.ts';

/** How long a design change waits for another one of the same person, as the desktop's design lock does. */
const DESIGN_LOCK_WAIT_MS = 30_000;
const DESIGN_LOCK_RETRY_MS = 100;

const jsonb = (value: unknown): SQL => sql`${jsonbText(value)}::jsonb`;

/**
 * Keeps every person's Design Studio records in `design_projects`, their versions in `design_project_versions` and
 * their request receipts in `idempotency_receipts` (OPEND-6489), so any API replica serves the same projects. Project
 * files are in Shelf. A person's changes run one at a time under an advisory lock, as on the desktop.
 */
export function createPgDesignRecords(pool: Database): DesignRecordsByOwner {
  const locks = heldAdvisoryLocks(pool, { waitMs: DESIGN_LOCK_WAIT_MS, retryMs: DESIGN_LOCK_RETRY_MS });
  // Each record write lands on its own, outside the lock's transaction, as each file write does on the desktop: a
  // change whose Shelf commit succeeded keeps its records when a later step fails, instead of rolling them back.
  const db = () => pool;
  return {
    forOwner(owner: DesignOwner): DesignRecordStore {
      const mine = and(eq(designProjects.workspaceId, owner.workspaceId), eq(designProjects.userId, owner.userId))!;
      const projectRow = (id: string) => and(mine, eq(designProjects.projectId, id))!;
      const versionRows = (id: string) => and(
        eq(designProjectVersions.workspaceId, owner.workspaceId),
        eq(designProjectVersions.userId, owner.userId),
        eq(designProjectVersions.projectId, id),
      )!;
      // Receipts are kept per workspace; the scope keeps each person's request keys apart.
      const scope = `og-design:${owner.userId}`;
      const receiptRow = (key: string) => and(
        eq(idempotencyReceipts.workspaceId, owner.workspaceId),
        eq(idempotencyReceipts.scope, scope),
        eq(idempotencyReceipts.requestId, key),
      )!;
      const record = (projectId: string, data: Record<string, unknown>) => ({ ...data, id: projectId }) as StoredDesignProject;

      return {
        async list() {
          const rows = await db().select({ projectId: designProjects.projectId, data: designProjects.data })
            .from(designProjects).where(mine).orderBy(asc(designProjects.projectId));
          return rows.map(row => record(row.projectId, row.data));
        },

        async read(id) {
          const [row] = await db().select({ data: designProjects.data }).from(designProjects).where(projectRow(id));
          return row ? record(id, row.data) : null;
        },

        async save(project) {
          await db().insert(designProjects)
            .values(asInsert(designProjects, { ...owner, projectId: project.id, data: jsonb(project) }))
            .onConflictDoUpdate({
              target: [designProjects.workspaceId, designProjects.userId, designProjects.projectId],
              set: asUpdate(designProjects, { data: jsonb(project), updatedAt: sql`now()` }),
            });
        },

        async remove(id) {
          // Versions go with the project (ON DELETE CASCADE).
          await db().delete(designProjects).where(projectRow(id));
        },

        async versions(id) {
          const [project] = await db().select({ current: designProjects.currentVersionId }).from(designProjects).where(projectRow(id));
          const rows = await db().select({ data: designProjectVersions.data }).from(designProjectVersions)
            .where(versionRows(id)).orderBy(asc(designProjectVersions.number));
          return { currentVersionId: project?.current ?? null, versions: rows.map(row => row.data as unknown as DesignVersion) };
        },

        async addVersion(id, version) {
          await db().transaction(async tx => {
            await tx.insert(designProjectVersions).values(asInsert(designProjectVersions, {
              ...owner, projectId: id, versionId: version.id, number: version.number, data: jsonb(version),
            }));
            await tx.update(designProjects)
              .set(asUpdate(designProjects, { currentVersionId: version.id, updatedAt: sql`now()` }))
              .where(projectRow(id));
          });
        },

        async setCurrentVersion(id, versionId) {
          await db().update(designProjects)
            .set(asUpdate(designProjects, { currentVersionId: versionId, updatedAt: sql`now()` }))
            .where(projectRow(id));
        },

        async readReceipt(key) {
          const [row] = await db().select({ inputHash: idempotencyReceipts.inputHash, payload: idempotencyReceipts.responsePayload })
            .from(idempotencyReceipts).where(receiptRow(key));
          return row ? { inputHash: row.inputHash, result: (row.payload as { result?: unknown } | null)?.result } : null;
        },

        async writeReceipt(key, receipt: DesignReceipt) {
          await db().insert(idempotencyReceipts).values(asInsert(idempotencyReceipts, {
            workspaceId: owner.workspaceId,
            scope,
            requestId: key,
            inputHash: receipt.inputHash,
            state: 'completed',
            responsePayload: jsonb({ result: receipt.result }),
          })).onConflictDoNothing();
        },

        withLock(work) {
          return locks.withLock(`og-design:${owner.workspaceId}:${owner.userId}`, work,
            'Timed out waiting for another change to your design projects');
        },
      };
    },
  };
}
