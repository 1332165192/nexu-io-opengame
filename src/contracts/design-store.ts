/**
 * Where Design Studio keeps projects (OPEND-6489). The desktop keeps them in its design folder; the cloud keeps records,
 * versions and request receipts in PostgreSQL and project files in Shelf, so every API replica serves the same projects.
 */
import type { DesignFile, DesignProject, DesignVersion } from '../../shared/design-project.ts';

/** A design project's record: its metadata, without the content identity that comes from its files. */
export type StoredDesignProject = Omit<DesignProject, 'revision' | 'versionId' | 'versionLabel' | 'previewBase'> & {
  /** The Shelf project that holds the files, in the cloud (OPEND-6489). */
  shelfProjectId?: string;
};
export type DesignVersionLog = { currentVersionId: string | null; versions: DesignVersion[] };
export type DesignReceipt = { inputHash: string; result: unknown };
/** A project's files and the revision that identifies them. */
export type DesignSnapshot = { revision: string; files: DesignFile[] };

/**
 * Where design project records, version history and request receipts are kept: files in the design folder on the
 * desktop, PostgreSQL in the cloud, so every API replica serves the same projects (OPEND-6489).
 */
export interface DesignRecordStore {
  list(): Promise<StoredDesignProject[]>;
  read(id: string): Promise<StoredDesignProject | null>;
  /** Adds the record, or replaces the one with its ID. */
  save(project: StoredDesignProject): Promise<void>;
  /** Removes the record and its version history. */
  remove(id: string): Promise<void>;
  versions(id: string): Promise<DesignVersionLog>;
  /** Records a version and makes it the current one. */
  addVersion(id: string, version: DesignVersion): Promise<void>;
  setCurrentVersion(id: string, versionId: string): Promise<void>;
  readReceipt(key: string): Promise<DesignReceipt | null>;
  writeReceipt(key: string, receipt: DesignReceipt): Promise<void>;
  /** Runs `work` while no other request changes this person's design projects. */
  withLock<T>(work: () => Promise<T>): Promise<T>;
}

/** Where design project files are kept: one folder per project on the desktop, one Shelf project in the cloud. */
export interface DesignFileStore {
  snapshot(project: StoredDesignProject): Promise<DesignSnapshot>;
  /** The revision of the current files, which may be cheaper to learn than the files themselves. */
  revision(project: StoredDesignProject): Promise<string>;
  /** A file of the current files, or of `version`; null when there is no such file. */
  read(project: StoredDesignProject, filePath: string, version?: DesignVersion): Promise<Buffer | null>;
  /** Stores the first files of a new project and returns the record fields that locate them. */
  create(project: StoredDesignProject, files: ReadonlyMap<string, Buffer>): Promise<Partial<StoredDesignProject>>;
  /**
   * Replaces the `puts` files and deletes `deletes` on top of revision `basis`, which the caller checked under the
   * record lock; refuses with `VERSION_CONFLICT` when the files moved since. `requestKey` names the change, so a
   * retried change is applied once.
   */
  commit(project: StoredDesignProject, change: { basis: string; puts: ReadonlyMap<string, Buffer>; deletes: readonly string[]; requestKey: string }): Promise<DesignSnapshot>;
  /** Keeps what reading `snapshot` back as a version needs, and returns the version fields to record. */
  retain(project: StoredDesignProject, snapshot: DesignSnapshot): Promise<Partial<DesignVersion>>;
  remove(project: StoredDesignProject): Promise<void>;
  /** The project's folder, for desktop features that work on disk (export, open in, deploy); undefined in the cloud. */
  directory(project: StoredDesignProject): string | undefined;
}

/** The person design projects belong to in the cloud. */
export interface DesignOwner {
  workspaceId: string;
  userId: string;
}

/** The design records of every person. */
export interface DesignRecordsByOwner {
  forOwner(owner: DesignOwner): DesignRecordStore;
}
