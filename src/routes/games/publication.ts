import { Hono, type MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ShelfError } from '@powerformer-internal/shelf-sdk';
import { withGameRequestHeaders } from '../../../gateway/cloud/shelf/request-context.ts';
import { getAuthContext, type AuthEnv } from '../../auth/middleware.ts';
import { CloudError } from '../../contracts/errors.ts';
import { gameMimeForPath, normalizeGamePlayAssetPath, resolveSafeDiskFile } from '../../services/game-play-service.ts';
import type { GameWebPublishService } from '../../services/game-web-publish.ts';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cloudDataDir } from '../../../shared/cloud-data-dir.ts';
import { auditGameRevision, channelExportOptions, exportGameChannel, resolveReleaseRevision } from '../../services/game-release-tools.ts';
import { GAME_CDN_ORIGINS } from '../../../shared/game-preview-policy.ts';

export const gameRequestContext: MiddlewareHandler<AuthEnv> = (c, next) =>
  withGameRequestHeaders(c.req.raw.headers, next);

function publicationRouter() {
  const router = new Hono<AuthEnv>();
  router.onError((error, c) => {
    if (error instanceof ShelfError) {
      error = error.code === 'not_found' ? new CloudError('NOT_FOUND', 'Game file or revision was not found.')
        : new CloudError('STORAGE_ERROR', 'Game storage could not complete the request.');
    }
    if (!(error instanceof CloudError)) throw error;
    if (error.status === 423) c.header('Retry-After', String(error.details?.retryAfterSeconds ?? 3));
    return c.json(error.toJSON(), error.status as ContentfulStatusCode, { 'Cache-Control': 'no-store' });
  });
  return router;
}

export function gameFileRoutes(service: GameWebPublishService, auth?: MiddlewareHandler<AuthEnv>) {
  const router = publicationRouter();
  if (auth) router.use('/:id/files', auth).use('/:id/export', auth).use('/:id/compliance-audit', auth).use('/:id/playtests/:file', auth);
  router.get('/:id/files', async c => {
    const game = await service.project(getAuthContext(c), c.req.param('id'));
    const files = await service.files.list(game, c.req.query('revision'));
    return c.json({ files }, 200, { 'Cache-Control': 'no-store' });
  });
  router.get('/:id/playtests/:file', async c => {
    const game = await service.project(getAuthContext(c), c.req.param('id'));
    const filename = c.req.param('file');
    if (!/^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(filename)) throw new CloudError('NOT_FOUND', 'Playtest image was not found.');
    const owner = cloudDataDir(service.files.dataDir, { workspaceId: game.workspaceId, userId: game.ownerUserId });
    const file = await resolveSafeDiskFile(path.join(owner, '.diagnostics', 'playtests', game.id), filename);
    if (!file) throw new CloudError('NOT_FOUND', 'Playtest image was not found.');
    return new Response(await readFile(file), { headers: { 'Content-Type': gameMimeForPath(filename), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  });
  router.get('/:id/compliance-audit', async c => {
    const game = await service.project(getAuthContext(c), c.req.param('id'));
    const revision = await resolveReleaseRevision(service.files, game, c.req.query('revision'));
    const chinaStore = ['1', 'true'].includes(c.req.query('chinaStore') ?? '');
    return c.json(await auditGameRevision(service.files, game, revision, chinaStore), 200, { 'Cache-Control': 'no-store' });
  });
  router.get('/:id/export', async c => {
    const game = await service.project(getAuthContext(c), c.req.param('id'));
    const url = new URL(c.req.url);
    if (url.searchParams.has('format') && url.searchParams.get('format') !== 'zip') {
      const options = channelExportOptions(url.searchParams, game.title || game.id);
      const revision = await resolveReleaseRevision(service.files, game, c.req.query('revision'));
      const { data, ...report } = await exportGameChannel(service.files, game, revision, options);
      if (url.searchParams.get('report') === '1') {
        url.searchParams.delete('report');
        url.searchParams.set('revision', revision);
        return c.json({ ...report, revision, downloadUrl: url.pathname + url.search }, 200, { 'Cache-Control': 'no-store' });
      }
      return new Response(new Uint8Array(data), { headers: {
        'Content-Type': report.mimeType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'attachment; filename="' + encodeURIComponent(report.fileName) + '"',
        'Content-Security-Policy': "sandbox; default-src 'none'",
      } });
    }
    const data = await service.files.export(game, c.req.query('revision'));
    return new Response(data, { headers: {
      'Content-Type': 'application/zip', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="' + encodeURIComponent(game.id) + '.zip"',
    } });
  });
  return router;
}

export function gamePublicationRoutes(service: GameWebPublishService, auth: MiddlewareHandler<AuthEnv>) {
  const router = publicationRouter();
  router.use('/:id', gameRequestContext, auth);
  router.get('/:id', async c => c.json(await service.status(getAuthContext(c), c.req.param('id')), 200, { 'Cache-Control': 'no-store' }));
  router.post('/:id', async c => {
    const payload = await c.req.text();
    let body;
    try { body = JSON.parse(payload || '{}'); }
    catch { throw new CloudError('INVALID_ARGUMENT', 'Expected a JSON publication request.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new CloudError('INVALID_ARGUMENT', 'Expected a publication object.');
    const actor = getAuthContext(c);
    if (body.workspaceId && body.workspaceId !== actor.workspaceId) throw new CloudError('FORBIDDEN', 'Workspace does not match the signed-in user.');
    const mode = body.deployMode ?? 'publish';
    if (!['publish', 'resume', 'new_link'].includes(mode)) throw new CloudError('INVALID_ARGUMENT', 'Unknown game publication mode.');
    if (body.revision !== undefined && (typeof body.revision !== 'string' || !body.revision)) {
      throw new CloudError('INVALID_ARGUMENT', 'Expected a non-empty game revision.');
    }
    return c.json(await service.change(actor, c.req.param('id'), mode, body.revision));
  });
  router.delete('/:id', async c => c.json(await service.change(getAuthContext(c), c.req.param('id'), 'stop')));
  return router;
}

/** Mounted before every session middleware. Game documents run with an opaque sandbox origin even on localhost. */
export function publicGameRoutes(service: GameWebPublishService, appOrigin: string) {
  const router = publicationRouter();
  router.use('*', gameRequestContext, async (c, next) => {
    c.header('Content-Security-Policy', "sandbox; default-src 'none'");
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    await next();
  });
  router.get('/:slug/*', async c => {
    const slug = c.req.param('slug');
    const prefix = '/share/game/' + slug + '/';
    let relative: string;
    try { relative = decodeURIComponent(new URL(c.req.url).pathname.slice(prefix.length)); }
    catch { throw new CloudError('INVALID_PATH', 'Invalid game asset path.'); }
    const name = normalizeGamePlayAssetPath(relative);
    const data = await service.readShare(slug, name);
    const assets = service.origin + prefix;
    const csp = [
      'sandbox allow-scripts allow-pointer-lock', "default-src 'none'",
      `script-src 'unsafe-inline' 'unsafe-eval' ${assets} ${GAME_CDN_ORIGINS}`,
      `style-src 'unsafe-inline' ${assets}`, `img-src data: blob: ${assets}`, `media-src blob: data: ${assets}`,
      `font-src data: ${assets}`, `connect-src blob: data: ${assets} ${GAME_CDN_ORIGINS}`,
      "base-uri 'none'", "form-action 'none'", `frame-ancestors 'self' ${appOrigin}`,
    ].join('; ');
    return new Response(new Uint8Array(data), { headers: {
      'Content-Type': gameMimeForPath(name), 'Content-Security-Policy': csp, 'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Origin-Agent-Cluster': '?1',
    } });
  });
  router.all('*', c => c.notFound());
  return router;
}
