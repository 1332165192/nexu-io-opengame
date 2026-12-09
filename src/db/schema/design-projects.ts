import { index, integer, jsonb, pgTable, primaryKey, timestamp, uuid, varchar, foreignKey } from 'drizzle-orm/pg-core';
import { users, workspaces } from './auth.ts';

/**
 * A person's Design Studio projects in the cloud (OPEND-6489): what the desktop keeps in `design/projects.json`. The
 * project files are in Shelf; this row is the project's record, so every API replica serves the same projects.
 * Project IDs are random UUIDs, unique per person.
 */
export const designProjects = pgTable(
  'design_projects',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    projectId: varchar('project_id', { length: 64 }).notNull(),
    /** The project's current version, one of its `design_project_versions`. */
    currentVersionId: varchar('current_version_id', { length: 64 }),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'pk_design_projects', columns: [t.workspaceId, t.userId, t.projectId] })],
);

/**
 * The saved versions of a cloud design project (OPEND-6489), what the desktop keeps in `design/versions/<id>.json`.
 * Each version names the Shelf revision its files were saved at, so its files are read back from Shelf.
 */
export const designProjectVersions = pgTable(
  'design_project_versions',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    projectId: varchar('project_id', { length: 64 }).notNull(),
    versionId: varchar('version_id', { length: 64 }).notNull(),
    number: integer('number').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_design_project_versions', columns: [t.workspaceId, t.userId, t.projectId, t.versionId] }),
    foreignKey({
      name: 'fk_design_project_versions_project',
      columns: [t.workspaceId, t.userId, t.projectId],
      foreignColumns: [designProjects.workspaceId, designProjects.userId, designProjects.projectId],
    }).onDelete('cascade'),
    index('idx_design_project_versions_number').on(t.workspaceId, t.userId, t.projectId, t.number),
  ],
);
