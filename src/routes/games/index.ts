import { Hono, type MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AuthEnv } from '../../auth/index.ts';
import { isCloudError } from '../../contracts/errors.ts';
import type { GamePlayService } from '../../services/game-play-service.ts';
import { createGamePlayRoutes, type GamePlayRoutesLogger } from './play.ts';

import { gameFileRoutes, gameRequestContext } from './publication.ts';
import type { GameWebPublishService } from '../../services/game-web-publish.ts';

export interface GamesRouterDeps {
  readonly publication?: GameWebPublishService;
  readonly play: GamePlayService;
  readonly requireAuth?: MiddlewareHandler<AuthEnv>;
  readonly optionalAuth?: MiddlewareHandler<AuthEnv>;
  readonly isIsolatedPreviewRequest?: (request: Request) => boolean;
  readonly fallbackToNextOnNotFound?: boolean;
  readonly logger?: GamePlayRoutesLogger;
}

/**
 * Modular `/motion-api/games` & `/cloud-api/games` sub-router for self-contained cloud game routes:
 * - Play & isolated preview (`GET /:id/preview-url`, `GET /:id/play[/*]`, `GET /:id/load-status`, `POST /:id/load-reset`)
 *
 * Unhandled catalog/project routes (`GET /motion-api/games`, etc.) intentionally fall through
 * to downstream routes or cloud-bridge handlers so other team domains can plug in cleanly.
 */
export function createGamesRouter(deps: GamesRouterDeps): Hono<AuthEnv> {
  const router = new Hono<AuthEnv>();
  router.onError((error, c) => {
    if (isCloudError(error)) {
      return c.json(error.toJSON(), error.status as ContentfulStatusCode);
    }
    deps.logger?.error('Unhandled games router error', {
      error,
      method: c.req.method,
      path: c.req.path,
    });
    return c.json({ code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
  });

  router.use('*', gameRequestContext);
  if (deps.publication) router.route('/', gameFileRoutes(deps.publication, deps.requireAuth));

  router.route(
    '/',
    createGamePlayRoutes({
      play: deps.play,
      requireAuth: deps.requireAuth,
      optionalAuth: deps.optionalAuth,
      isIsolatedPreviewRequest: deps.isIsolatedPreviewRequest,
      fallbackToNextOnNotFound: deps.fallbackToNextOnNotFound,
      logger: deps.logger,
    }),
  );

  return router;
}
