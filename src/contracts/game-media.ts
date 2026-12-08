/**
 * What a workspace game keeps beside its files: playtest screenshots, the gameplay trailer and the trailer's progress
 * record (OPEND-6399). The desktop keeps them on its disk. The cloud keeps the files in Shelf and the progress record in
 * PostgreSQL, so an API replica that did not make them can still show them, and the server needs no data disk.
 */
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { GameTrailer } from '../../shared/game-contract.ts';

/** A trailer's progress record: what the studio shows, plus the run that writes it. */
export type StoredGameTrailer = GameTrailer & {
  runId: string;
  /** The desktop process that runs it; the desktop checks it is still running. */
  ownerPid?: number;
};

/** Where a game's trailer progress is recorded. */
export interface GameTrailerStore {
  /** The latest trailer of the game, or null when none was started. */
  read(gameId: string): Promise<StoredGameTrailer | null>;
  /** Records a run: a new run replaces the game's trailer, and a run's later writes update it. */
  save(gameId: string, trailer: StoredGameTrailer): Promise<void>;
  /** Whether the service that runs an unfinished trailer may still be working on it. */
  ownerAlive(gameId: string, trailer: StoredGameTrailer): Promise<boolean>;
  /** Keeps a running trailer marked as worked on until the returned function is called. */
  keepAlive(gameId: string, runId: string): () => void;
  /** Forgets the game's trailers when the game is deleted. */
  remove(gameId: string): Promise<void>;
}

/** Where a game's playtest screenshots and trailer files are kept, by name (`playtests/<file>`, `trailer/<file>`). */
export interface GameMediaStore {
  /** Keeps the local file `file` under `name`, so any replica can read it. */
  keep(gameId: string, name: string, file: string, contentType: string): Promise<void>;
  /** The bytes kept under `name`, or null when there are none. */
  read(gameId: string, name: string): Promise<Buffer | null>;
  /** Forgets every file of the game when the game is deleted. */
  remove(gameId: string): Promise<void>;
}

/** Each owner's trailer progress records in one place (the cloud's PostgreSQL). */
export interface GameTrailerStoresByOwner {
  forOwner(owner: CloudDataOwner): GameTrailerStore;
}
