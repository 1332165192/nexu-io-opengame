import { buildCompactResourceDirective, buildSuperAgentHandoff, type SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { templateWorkflow, type GalleryTemplate } from '../../../shared/catalog';

/**
 * Motion Studio onboarding: every rotating hint in the prompt box is a ready brief backed by one catalog template.
 * Adopting a hint (Tab, the Use button or a scene card) fills the brief and attaches its template; sending hands both to
 * the Motion Agent. An editable template is copied into a project and its copy swapped; a reference-only template is rebuilt
 * from its reference with the user's copy (the catalogue says which; an entry not loaded yet is treated as reference-only).
 * Briefs mark the parts to replace in [brackets]; an unchanged bracket keeps the template's sample copy.
 * Templates are the best-exporting ones of the 2026-11 Top list (OpenMotion usage → export within 7 days).
 */
export type MotionOnboardingHint = {
  id: string;
  /** English i18n key of the scene card label. */
  label: string;
  icon: string;
  /** English i18n key of the brief; [bracketed] parts are slots the user replaces. */
  brief: string;
  templateId: string;
  /** Shown until the catalogue entry (with its poster) has loaded. */
  templateTitle: string;
};

export const MOTION_ONBOARDING_HINTS: readonly MotionOnboardingHint[] = [
  { id: 'launch', label: 'Product launch', icon: 'slideshow-line',
    brief: 'Make a 15-second launch video for [product name], highlighting [one new feature]',
    templateId: 'motion-e6ac921a-f56f-4170-a2be-938cec5d028b', templateTitle: 'Config 2026 · Figma Motion launch' },
  { id: 'feature-tour', label: 'Feature tour', icon: 'film-line',
    brief: 'Turn 3 features of [product name] into an animated UI walkthrough: [feature 1], [feature 2], [feature 3]',
    templateId: 'motion-c74e1725-6fd2-4885-be7f-f1f705e9af66', templateTitle: 'Custom Agents.' },
  { id: 'brand-launch', label: 'Brand launch', icon: 'sparkling-line',
    brief: 'A brand launch video for [brand name] that shows off the new logo and the line [your slogan]',
    templateId: 'motion-5805e419-651f-45b7-90be-302c93f79b21', templateTitle: 'Framer 3.0 · Brand and product launch' },
  { id: 'model-announcement', label: 'AI model announcement', icon: 'robot-line',
    brief: 'An announcement for my AI model [model name] with its key numbers: [benchmark scores]',
    templateId: 'motion-38b9c70f-cf58-4555-a50e-30c17479ba1e', templateTitle: 'Qwen3.8-Max · Model announcement' },
  { id: 'event-teaser', label: 'Event teaser', icon: 'time-line',
    brief: 'A teaser for [event name] on [date and time], featuring [speakers]',
    templateId: 'motion-3b955ba8-2f6f-47ef-910c-79115843bd6b', templateTitle: 'Orbit · Event teaser' },
  { id: 'feature-live', label: 'Launch announcement', icon: 'flashlight-line',
    brief: '[Feature name] is live today: make a short launch announcement',
    templateId: 'motion-b09ce21c-bdd4-4bf7-8d22-bb19fd40e5ab', templateTitle: 'Perps launch' },
];

/** Character ranges of the [bracketed] slots in a brief, in order. */
export function briefSlots(text: string): { start: number; end: number }[] {
  return [...text.matchAll(/\[[^\[\]\n]{1,60}\]/g)].map(match => ({ start: match.index!, end: match.index! + match[0].length }));
}

/** The slot to select after the caret: the first one starting at or after `from`, else the first one. */
export function nextSlot(text: string, from: number) {
  const slots = briefSlots(text);
  return slots.find(slot => slot.start >= from) ?? slots[0] ?? null;
}

const SLOT_RULE = 'This brief came from a Motion Studio starter. Words still in [square brackets] are untouched placeholders: '
  + 'keep the template\'s own sample copy for them instead of printing the brackets.';
const COPY_RULE = 'Copy the template into an editable project first so the user sees a playable preview quickly, '
  + 'then replace its text with the brief and keep its timing and layout.';
const RECREATE_RULE = 'This template has no editable project to copy: rebuild it from its reference, '
  + 'keeping its pacing, layout and look, with the brief\'s copy in place of the sample text.';

/** The Agent handoff for a brief sent with its template attached. */
export function hintTemplateHandoff(hint: MotionOnboardingHint, brief: string, template: GalleryTemplate | undefined, locale: string): SuperAgentHandoffPayload {
  const ref = {
    kind: 'motion-template' as const,
    id: hint.templateId,
    title: template?.title || hint.templateTitle,
    subtitle: template?.subtitle,
    previewUrl: template?.posterUrl,
    workflow: template ? templateWorkflow(template) : 'recreate' as const,
    tags: template?.tags,
  };
  return buildSuperAgentHandoff(ref, {
    prompt: brief,
    hiddenInstructions: `${buildCompactResourceDirective(ref)}\n${SLOT_RULE} ${ref.workflow === 'template' ? COPY_RULE : RECREATE_RULE}`,
    locale,
    autoSend: true,
    newChat: true,
  });
}
