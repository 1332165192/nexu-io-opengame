/**
 * The Motion Skill and template catalog a cloud turn's attachments are checked against (OPEND-6350).
 *
 * The api binds it to the catalog its MCP tools read (`openmotion_get_skill`, `openmotion_get_template`), so a
 * Skill or template the user attaches is one the Agent can then open. Without it, such attachments are refused.
 */
export type PilotCatalog = {
  /** A library Skill by its ID; null when there is none. */
  skill(id: string): Promise<{ title: string } | null>;
  /** A Motion template by its ID; null when there is none. */
  template(id: string): Promise<{ title: string } | null>;
};

let catalog: PilotCatalog | undefined;

export function setPilotCatalog(value: PilotCatalog | undefined): void {
  catalog = value;
}

export function pilotCatalog(): PilotCatalog | undefined {
  return catalog;
}
