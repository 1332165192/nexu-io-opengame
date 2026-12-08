/**
 * Projects a cloud Agent conversation works on (OPEND-6489).
 *
 * A conversation can work on any number of projects. The Agent creates them during a turn, or the user opens or
 * attaches them; each one is recorded for the conversation and mounted into its Pilot session at
 * `/workspace/<shelfProjectId>/`. The record decides which projects the Agent's tool calls may touch.
 *
 * These types are shared with the per-turn context the Agent reads (L4), whose rendering lives elsewhere.
 */

/** A studio a cloud Agent project belongs to; the same IDs as `STUDIO_SPECS`. */
export type StudioId = 'game' | 'design' | 'motion';

export const AGENT_PROJECT_STUDIOS: readonly StudioId[] = Object.freeze(['game', 'design', 'motion']);

/** One project, by its OpenGame ID and its Shelf project. */
export type ProjectRef = {
  studio: StudioId;
  projectId: string;
  shelfProjectId: string;
};

/** Read-write for the conversation owner's own projects; read-only for someone else's. */
export type ProjectAccess = 'rw' | 'ro';

/** A project mounted into the conversation's Pilot session. */
export type MountedProject = ProjectRef & {
  title: string;
  access: ProjectAccess;
  /** Where the sandbox sees the project: `/workspace/<shelfProjectId>/`, as Pilot returns it. */
  mountPath: string;
  /** `active`: the project the user is looking at in the interface. */
  role: 'active' | 'reference';
};

/** A project's summary for other projects to build on; its fields are defined by the summary owner. */
export type ArtifactSummary = Readonly<Record<string, unknown>>;

/** What the Agent is told about this turn: how the user started it and which projects are mounted. */
export type PilotTurnContext = {
  entryMode: string;
  projects: (MountedProject & { summary?: ArtifactSummary })[];
};

/** The sandbox path of a mounted Shelf project. */
export function projectMountPath(shelfProjectId: string): string {
  return `/workspace/${shelfProjectId}/`;
}
