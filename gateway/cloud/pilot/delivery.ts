/**
 * Decides whether a completed Pilot turn delivered a playable game (OPEND-6092).
 *
 * A changed Shelf file list with a game page identifies an immutable playable delivery. When Pilot reported the
 * revision it committed for the game's project at the end of the turn, that revision is read rather than the
 * latest one, which may already hold someone else's later change (OPEND-6489).
 */
import { createHash } from 'node:crypto';
import { listShelfFilesAt, SHELF_ATTACHMENTS_DIR, SHELF_GAME_ENTRY, type ShelfClient, type ShelfFileEntry } from '../shelf/client.ts';
import { gameMediaFiles, type LibraryIndexer } from '../shelf/library-index.ts';

export type PilotDeliveryGames = {
  withShelfDeliveryLock<T>(gameId: string, check: () => Promise<T>): Promise<T>;
  /** The game's Shelf project and the file-list digest recorded at its last delivery. */
  shelfProject(gameId: string): Promise<{ projectId: string; filesDigest?: string } | undefined>;
  /** Records the new digest and, when playable, sets the game ready. */
  recordShelfDelivery(gameId: string, filesDigest: string, playable: boolean, revision: string): Promise<{ title?: string } | undefined>;
};

export type PilotDelivery =
  /** The files changed and the game page exists: the game is playable and gets a delivery card. */
  | 'delivered'
  /** The files did not change this turn. */
  | 'unchanged'
  /** The files changed but the game page is missing. */
  | 'no-entry'
  /** The file list could not be read; the next completed turn compares again. */
  | 'unreadable'
  /** The game keeps its files in the game folder (no Shelf project); the local checks apply. */
  | 'not-in-shelf';

export const PILOT_DELIVERY_NOTICES = {
  unreadable: "The game files could not be read just now, so this turn's changes are not in the game yet. They will be checked again after your next message.",
  'no-entry': `This turn did not produce a playable game: ${SHELF_GAME_ENTRY} is missing from the game files.`,
} as const;

/**
 * A digest of a file list that changes when any file is added, removed or rewritten. Attachments copied into the
 * project before a turn are not game files and do not count.
 */
export function shelfFilesDigest(files: readonly ShelfFileEntry[]): string {
  const hash = createHash('sha256');
  for (const file of files) {
    if (file.path.startsWith(`${SHELF_ATTACHMENTS_DIR}/`)) continue;
    hash.update(`${file.path}\t${file.size}\t${file.etag}\n`);
  }
  return hash.digest('hex');
}

type PilotDeliveryInput = {
  gameId: string;
  games: PilotDeliveryGames;
  shelf: Pick<ShelfClient, 'list'> | null;
  signal?: AbortSignal;
  log?: (message: string, detail?: Record<string, unknown>) => void;
  /** Puts the game's changed media into the library (OPEND-6234); its failure never affects the delivery. */
  indexLibrary?: LibraryIndexer;
  /** Immutable version of a changed, playable project after recording its delivery. */
  onDelivered?: (revision: string) => void;
  /** The revision Pilot committed for the game's Shelf project this turn; the latest one when absent. */
  revision?: string;
};

async function recordLatestDelivery(input: PilotDeliveryInput) {
  const { gameId, games, shelf } = input;
  const log = input.log ?? (() => {});
  let project;
  try {
    project = await games.shelfProject(gameId);
  } catch (error) {
    log('Could not verify the Shelf project for this game', { gameId, error: (error as Error)?.message });
    return 'unreadable';
  }
  if (!project) return 'not-in-shelf';
  if (!shelf) return 'unreadable';
  let files: ShelfFileEntry[];
  let revision: string;
  try {
    ({ files, revision } = await listShelfFilesAt(shelf, project.projectId, input.signal, input.revision));
    if (!revision?.trim()) return 'unreadable';
  } catch (error) {
    log('Could not list the game files in Shelf', { gameId, projectId: project.projectId, error: (error as Error)?.message });
    return 'unreadable';
  }
  const digest = shelfFilesDigest(files);
  if (digest === project.filesDigest) return 'unchanged';
  const playable = files.some(file => file.path === SHELF_GAME_ENTRY);
  const card = await games.recordShelfDelivery(gameId, digest, playable, revision);
  if (!card) return 'unchanged';
  return { projectId: project.projectId, revision, files, playable, card };
}

export async function checkPilotDelivery(input: PilotDeliveryInput): Promise<PilotDelivery> {
  const { gameId, games } = input;
  const recorded = await games.withShelfDeliveryLock(gameId, () => recordLatestDelivery(input));
  if (typeof recorded === 'string') return recorded;
  const { projectId, revision, files, playable, card } = recorded;
  const media = gameMediaFiles(files);
  if (input.indexLibrary && media.length) {
    await input.indexLibrary({
      projectId,
      revision,
      files: media,
      source: 'game',
      game: { id: gameId, title: card.title || gameId },
    }).catch(error => input.log?.('Could not index the game media into the library', { gameId, error: (error as Error)?.message }));
  }
  if (playable) input.onDelivered?.(revision);
  return playable ? 'delivered' : 'no-entry';
}
