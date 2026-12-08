import { pilotTurnGameTools } from './pilot-game-kernel.ts';

/**
 * Motion tools a cloud Pilot turn gets on every turn, with or without a game (OPEND-6350). The user can hand the
 * Agent a Motion Skill or template from the cloud Skills and Templates pages; the Agent then reads it, makes and
 * edits a Motion project, previews it and requests an export, the same way a local Agent does.
 */
export const PILOT_TURN_MOTION_TOOL_NAMES: ReadonlySet<string> = new Set([
  'openmotion_get_skill',
  'openmotion_get_template',
  'openmotion_create_project',
  'openmotion_edit_project',
  'openmotion_get_project',
  'openmotion_open_preview',
  'openmotion_export_request',
]);

/**
 * The tools a Pilot turn lists: the Motion tools and the game tools. Which games the game tools may touch is decided
 * per call by the conversation's project table (OPEND-6489).
 */
export function pilotTurnTools<T extends { readonly name: string }>(
  registryTools: readonly T[],
): Array<T | (typeof pilotTurnGameTools)[number]> {
  return [...registryTools.filter(tool => PILOT_TURN_MOTION_TOOL_NAMES.has(tool.name)), ...pilotTurnGameTools];
}
