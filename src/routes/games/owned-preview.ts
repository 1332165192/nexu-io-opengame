import { Hono } from 'hono';
import { escapeHtmlAttr } from '../../../packages/opengame-sdk/src/bridges/common.ts';
import { isCloudDataOwner } from '../../../shared/cloud-data-dir.ts';
import type { ShelfClient } from '../../../gateway/cloud/shelf/client.ts';
import { resolveDocumentSession, type AuthEnv, type AuthMiddlewareDeps } from '../../auth/middleware.ts';
import { canReadGameDraft, type GameProjectReadPort } from '../../services/game-ports.ts';
import { normalizeGameId, type GamePlayService } from '../../services/game-play-service.ts';
import { ownedGamePreviewPath, requirePlayableGameVersion } from '../../services/owned-game-preview.ts';

export function ownedGamePreviewRoutes(deps: {
  auth: AuthMiddlewareDeps;
  isAppHost(request: Request): boolean;
  play: Pick<GamePlayService, 'resolvePreviewUrl'>;
  projects?: GameProjectReadPort;
  shelf: Pick<ShelfClient, 'stat'> | null;
}) {
  const routes = new Hono<AuthEnv>();
  routes.get('/:workspaceId/:ownerId/:projectId/:versionId', async c => {
    c.header('Cache-Control', 'private, no-store');
    c.header('Referrer-Policy', 'no-referrer');
    if (!deps.isAppHost(c.req.raw)) return c.notFound();
    const { workspaceId, ownerId: userId, projectId, versionId } = c.req.param();
    if (!isCloudDataOwner({ workspaceId, userId }) || normalizeGameId(projectId) !== projectId) return c.notFound();
    const returnTo = ownedGamePreviewPath({ workspaceId, userId }, projectId, versionId);
    const auth = await resolveDocumentSession(deps.auth, c.req.raw, workspaceId);
    if (!auth) {
      if (deps.auth.config.AUTH_MODE === 'dev') return c.text('A signed-in browser session is required to play this private game.', 401);
      return c.redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`, 302);
    }
    if (auth.userId !== userId || auth.workspaceId !== workspaceId) return c.notFound();
    if (!deps.projects || !deps.shelf) return c.text('Game storage is unavailable.', 503);
    const game = await deps.projects.getProject(auth, projectId);
    if (game?.id !== projectId || !game.shelfProjectId || !canReadGameDraft(auth, game, 'owner-only')) return c.notFound();
    await requirePlayableGameVersion(deps.shelf, game.shelfProjectId, versionId);
    const frame = await deps.play.resolvePreviewUrl({ auth, gameId: projectId, revision: versionId, kind: 'project' });
    const appOrigin = new URL(deps.auth.config.APP_PUBLIC_ORIGIN).origin;
    const src = new URL(frame.url, appOrigin);
    const previewOrigin = deps.auth.config.PREVIEW_PUBLIC_ORIGIN && new URL(deps.auth.config.PREVIEW_PUBLIC_ORIGIN).origin;
    if (frame.kind !== 'project' || frame.revision !== versionId || (src.origin !== appOrigin && src.origin !== previewOrigin)) return c.notFound();
    const sandbox = src.origin === appOrigin ? 'allow-scripts allow-pointer-lock' : 'allow-scripts allow-pointer-lock allow-same-origin';
    c.header('Content-Security-Policy', `default-src 'none'; frame-src ${src.origin}; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
    c.header('X-Content-Type-Options', 'nosniff');
    const title = escapeHtmlAttr(game.title);
    return c.html(`<!doctype html>
<html lang="en" data-motion-ui>
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="/design-system/ui.css">
  <style>html,body,iframe{width:100%;height:100%;margin:0;border:0}iframe{display:block}</style>
</head>
<body><iframe title="${title}" sandbox="${sandbox}" allow="fullscreen; autoplay" referrerpolicy="no-referrer" src="${escapeHtmlAttr(src.href)}"></iframe></body>
</html>`);
  });
  return routes;
}
