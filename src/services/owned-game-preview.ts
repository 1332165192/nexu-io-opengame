import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { CloudError } from '../contracts/errors.ts';
import { sanitizeRevisionToken } from './game-play-service.ts';

export const OWNED_GAME_PREVIEW_PREFIX = '/games/preview';

export function ownedGamePreviewPath(owner: CloudDataOwner, projectId: string, versionId: string) {
  if (sanitizeRevisionToken(versionId) !== versionId) throw new CloudError('INVALID_ARGUMENT', 'Invalid game preview version.');
  const parts = [owner.workspaceId, owner.userId, projectId, versionId];
  return `${OWNED_GAME_PREVIEW_PREFIX}/${parts.map(encodeURIComponent).join('/')}`;
}

export async function requirePlayableGameVersion(shelf: Pick<ShelfClient, 'stat'>, projectId: string, revision: string) {
  const entry = await shelf.stat({ projectId, revision, path: 'index.html' }).catch((error: unknown) => {
    if ((error as { code?: string })?.code === 'not_found') return null;
    throw new CloudError('SERVICE_UNAVAILABLE', 'Game storage is unavailable.', { cause: error });
  });
  if (!entry) throw new CloudError('NOT_FOUND', 'The selected game version has no index.html.');
}
