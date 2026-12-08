/**
 * Looks up a Skill or Motion template a cloud Super Agent turn has attached (OPEND-6350).
 *
 * Skills come from the same library `openmotion_get_skill` reads; a Skills page technique card without a library
 * SKILL.md resolves to its technique instead. Templates come from the catalog `openmotion_get_template` reads.
 * Returns null for an ID that is not there; throws a 503 when the catalog is not bound yet or cannot be read.
 */
import { loadLibrarySkills, loadSkillCards } from '../../shared/library-skill-catalog.ts';
import { CloudError } from '../contracts/errors.ts';
import type { CatalogPort } from './catalog-service.ts';

export type MotionAttachmentCatalogSource = { catalog: Pick<CatalogPort, 'getTemplate'>; runtimeRoot: string };

export type MotionAttachmentCatalog = {
  skill(id: string): Promise<{ title: string; technique?: string; repository?: string } | null>;
  template(id: string): Promise<{ title: string } | null>;
};

export function motionAttachmentCatalog(source: () => MotionAttachmentCatalogSource | undefined): MotionAttachmentCatalog {
  const bound = (): MotionAttachmentCatalogSource => {
    const value = source();
    if (!value) throw new CloudError('SERVICE_UNAVAILABLE', 'The Motion catalog is not ready', { status: 503, applied: false });
    return value;
  };
  return {
    async skill(id) {
      const { runtimeRoot } = bound();
      const found = (await loadLibrarySkills(runtimeRoot, false)).find((skill) => skill.id === id);
      if (found) return { title: found.title };
      const card = (await loadSkillCards(runtimeRoot)).get(id);
      return card?.technique
        ? { title: card.title || id, technique: card.technique, ...(card.repository ? { repository: card.repository } : {}) }
        : null;
    },
    async template(id) {
      const { catalog } = bound();
      try {
        return { title: (await catalog.getTemplate(id)).title };
      } catch (error) {
        // An unknown or malformed template ID is not there; any other failure is the catalog's.
        if (error instanceof CloudError && (error.status === 404 || error.status === 400)) return null;
        throw error;
      }
    },
  };
}
