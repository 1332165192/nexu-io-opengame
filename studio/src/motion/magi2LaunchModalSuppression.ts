import type { WorkspacePage } from './workspacePageRouting';

/** The route facts that decide whether the first-visit MAGI-2 launch modal may take over the screen. */
export type Magi2ModalRouteState = Pick<WorkspacePage, 'settings' | 'superAgentChat' | 'scenarioRun'>
  & Partial<Pick<WorkspacePage, 'gameId' | 'designProject'>>;

/**
 * The full-screen autoplay launch modal must not hijack a page where the user came to get something done:
 *  - any Settings surface (`/settings/*`, Brand Kit, MCP setup) — e.g. pasting a provider API key;
 *  - the project editor (`editorActive`: no page/overlay is open, the timeline editor owns the screen);
 *  - an open piece of work: a Super Agent conversation, a game project, a design project, a scenario run.
 *
 * Suppressing is not "seen": the modal marks fatigue only when it actually opens, so a suppressed first
 * visit still gets its one exposure once the user reaches an allowed page (home, Explore, a landing page).
 */
export function isMagi2ModalRouteSuppressed(page: Magi2ModalRouteState, editorActive: boolean): boolean {
  return Boolean(page.settings)
    || editorActive
    || Boolean(page.superAgentChat)
    || Boolean(page.gameId)
    || Boolean(page.designProject)
    || Boolean(page.scenarioRun);
}
