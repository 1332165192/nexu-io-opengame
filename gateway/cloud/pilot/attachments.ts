/**
 * Hands a cloud turn's attachments to Pilot (OPEND-6095).
 *
 * The Agent runs in a Pilot sandbox, so it cannot open the server paths a local Agent gets. Each turn's text
 * carries an attachment list instead:
 * - an uploaded file or a preview screenshot gives its name and where it is in Shelf, for Pilot to bring into
 *   the sandbox;
 * - a file or folder of the game's project gives its path in the project the sandbox already mounts;
 * - a preview annotation or runtime errors are written out, because they are text.
 *
 * The server looks every upload and screenshot up by its own ID; paths and locations sent by the browser are
 * not used. Kinds the cloud Agent cannot use are refused, so nothing the user attached is silently dropped.
 */
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent.ts';
import { CloudTurnError } from './models.ts';

/** Upper bound for the attachment list, in UTF-8 bytes. */
export const PILOT_ATTACHMENTS_MAX_BYTES = 16 * 1024;

/** The attachment kinds a cloud turn accepts; a game attachment only picks the turn's game. */
const CLOUD_ATTACHMENT_KINDS = new Set(['file', 'folder', 'browser-annotation', 'game-project']);

const ATTACHMENTS_TAG = 'openmotion-attachments';

export const PILOT_ATTACHMENT_MESSAGES = {
  unsupported: 'The cloud Agent cannot use this kind of attachment. Remove it and send again.',
  missing: 'An attached file could not be found. Remove it and attach it again.',
  gameNotFound: 'The game in this annotation is not in this workspace.',
} as const;

export type ShelfLocation = { projectId: string; path: string };

/** What the server knows about the attachments it stored; each lookup is scoped to the current workspace. */
export type PilotAttachmentSources = {
  /** An upload of this workspace by its ID, with where its bytes are in Shelf; null when there is none. */
  upload(id: string): Promise<{ relativePath: string; mimeType: string; sizeBytes: number; shelf: ShelfLocation | null } | null>;
  /**
   * An annotation screenshot by its ID and file name, with its Shelf location (null when the deployment keeps
   * attachments on the data disk); null when it is missing.
   */
  screenshot(id: string, filename: string): Promise<{ shelf: ShelfLocation | null } | null>;
  /** Whether the game belongs to this workspace. */
  hasGame(gameId: string): Promise<boolean>;
};

/** `/…/annotations/<id>.png` or `/…/preview-annotations/<session>/<id>.png`, as the annotation routes serve them. */
const SCREENSHOT_URL_RE = /\/(?:chats\/[^/?#]+\/annotations|preview-annotations\/[a-z0-9-]{1,80})\/([a-z0-9-]{1,80})\.png(?:[?#].*)?$/;

function unsupported(): CloudTurnError {
  return new CloudTurnError(400, 'attachment_unsupported', PILOT_ATTACHMENT_MESSAGES.unsupported);
}

function missing(): CloudTurnError {
  return new CloudTurnError(400, 'attachment_missing', PILOT_ATTACHMENT_MESSAGES.missing);
}

/** A path inside the game's project: relative, without `..`. */
function projectPath(value: string | undefined): string {
  const cleaned = String(value ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cleaned || cleaned.startsWith('/') || cleaned.split('/').includes('..')) throw unsupported();
  return cleaned;
}

/** The game ID of a file or folder that lies in a game's project, from its `game:<id>` root. */
function projectGameId(attachment: SuperAgentResourceAttachment): string | undefined {
  const match = /^game:(.+)$/.exec(attachment.rootKey ?? '');
  return match?.[1];
}

type Entry = Record<string, unknown>;

function clip(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** The annotation's facts, with long texts cut to `max` characters. */
function annotationEntry(attachment: SuperAgentResourceAttachment, max: number, screenshot: ShelfLocation | null, gameId?: string): Entry {
  const annotation = attachment.annotation!;
  const element = annotation.element;
  return {
    type: annotation.mode === 'console' ? 'runtime-errors' : 'preview-annotation',
    mode: annotation.mode,
    ...(gameId ? { gameId } : {}),
    ...(annotation.comment ? { comment: clip(annotation.comment, Math.max(max, 2000)) } : {}),
    ...(annotation.pageTitle ? { pageTitle: clip(annotation.pageTitle, 200) } : {}),
    ...(element ? {
      element: {
        tagName: element.tagName,
        selector: clip(element.selector, max),
        ...(element.id ? { id: element.id } : {}),
        ...(element.label ? { label: clip(element.label, max) } : {}),
        ...(element.text ? { text: clip(element.text, max) } : {}),
        ...(element.htmlPreview ? { html: clip(element.htmlPreview, max) } : {}),
        ...(element.componentName ? { component: element.componentName } : {}),
        ...(element.sourceFile ? { sourceFile: element.sourceFile, sourceLine: element.sourceLine } : {}),
        rect: element.rect,
      },
    } : {}),
    ...(annotation.region ? { region: annotation.region } : {}),
    ...(annotation.viewport ? { viewport: annotation.viewport } : {}),
    ...(annotation.strokeCount ? { strokeCount: annotation.strokeCount, strokeBounds: annotation.strokeBounds } : {}),
    ...(annotation.consoleErrors?.length ? { errors: annotation.consoleErrors.map(line => clip(line, max)) } : {}),
    ...(annotation.filePath ? { filePath: annotation.filePath, lineRange: annotation.lineRange } : {}),
    ...(annotation.codeSnippet ? { code: clip(annotation.codeSnippet, max) } : {}),
    ...(screenshot ? { screenshot: { shelf: screenshot } } : {}),
  };
}

type Resolved =
  | { kind: 'upload'; title: string; file: NonNullable<Awaited<ReturnType<PilotAttachmentSources['upload']>>> }
  | { kind: 'project'; type: 'project-file' | 'project-folder'; gameId: string; path: string }
  | { kind: 'annotation'; attachment: SuperAgentResourceAttachment; screenshot: ShelfLocation | null; gameId?: string };

/** Checks every attachment against what the server stored; throws a `CloudTurnError` for one it cannot hand over. */
async function resolve(attachments: readonly SuperAgentResourceAttachment[], sources: PilotAttachmentSources): Promise<Resolved[]> {
  const resolved: Resolved[] = [];
  for (const attachment of attachments) {
    if (!attachment || !CLOUD_ATTACHMENT_KINDS.has(attachment.kind)) throw unsupported();
    if (attachment.kind === 'game-project') continue;
    if (attachment.kind === 'browser-annotation') {
      const annotation = attachment.annotation;
      if (!annotation) throw unsupported();
      const gameId = annotation.artifactKind === 'game-project' ? annotation.projectId : undefined;
      if (gameId && !(await sources.hasGame(gameId))) {
        throw new CloudTurnError(404, 'annotation_game_not_found', PILOT_ATTACHMENT_MESSAGES.gameNotFound);
      }
      const shot = annotation.screenshotUrl ? SCREENSHOT_URL_RE.exec(annotation.screenshotUrl) : null;
      let screenshot: ShelfLocation | null = null;
      if (shot) {
        const found = await sources.screenshot(shot[1], `${shot[1]}.png`);
        if (!found) throw missing();
        screenshot = found.shelf;
      }
      resolved.push({ kind: 'annotation', attachment, screenshot, ...(gameId ? { gameId } : {}) });
      continue;
    }
    if (attachment.rootKey === 'upload') {
      if (attachment.kind !== 'file') throw unsupported();
      const file = await sources.upload(attachment.id);
      if (!file) throw missing();
      resolved.push({ kind: 'upload', title: file.relativePath, file });
      continue;
    }
    const gameId = projectGameId(attachment);
    if (!gameId) throw unsupported();
    resolved.push({
      kind: 'project',
      type: attachment.kind === 'folder' ? 'project-folder' : 'project-file',
      gameId,
      path: projectPath(attachment.filePath),
    });
  }
  return resolved;
}

function render(resolved: Resolved[], max: number): string {
  const entries: Entry[] = resolved.map(item => {
    if (item.kind === 'upload') {
      return {
        type: 'uploaded-file',
        path: item.file.relativePath,
        mimeType: item.file.mimeType,
        sizeBytes: item.file.sizeBytes,
        ...(item.file.shelf ? { shelf: item.file.shelf } : {}),
      };
    }
    if (item.kind === 'project') return { type: item.type, gameId: item.gameId, path: item.path };
    return annotationEntry(item.attachment, max, item.screenshot, item.gameId);
  });
  return `<${ATTACHMENTS_TAG}>\n${JSON.stringify(entries, null, 2)}\n</${ATTACHMENTS_TAG}>`;
}

/**
 * The attachment list of a cloud turn, or '' when the turn has none to hand over. Long texts (element
 * markup, code, error lines) are cut until the list fits PILOT_ATTACHMENTS_MAX_BYTES; no attachment is left out.
 */
export async function pilotAttachments(
  attachments: readonly SuperAgentResourceAttachment[] | undefined,
  sources: PilotAttachmentSources,
): Promise<string> {
  const resolved = await resolve(attachments ?? [], sources);
  if (!resolved.length) return '';
  let text = '';
  for (const max of [4000, 1000, 300, 80]) {
    text = render(resolved, max);
    if (Buffer.byteLength(text, 'utf8') <= PILOT_ATTACHMENTS_MAX_BYTES) return text;
  }
  return text;
}

/** The game an attachment of the turn points at: an attached game, or the game of a preview annotation. */
export function attachedGameId(attachments: readonly SuperAgentResourceAttachment[] | undefined): string | undefined {
  const item = attachments?.findLast(attachment =>
    (attachment.kind === 'game-project' && attachment.id)
    || (attachment.kind === 'browser-annotation'
      && attachment.annotation?.artifactKind === 'game-project'
      && attachment.annotation.projectId));
  if (!item) return undefined;
  return item.kind === 'game-project' ? item.id : item.annotation?.projectId;
}
