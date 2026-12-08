import { describe, expect, it } from 'vitest';
import type { GalleryTemplate } from '../../../shared/catalog';
import catalog from '../../../library/templates/catalog/catalog.json';
import studioNavigationUi from '../i18n/studio-navigation-ui.json';
import { MOTION_ONBOARDING_HINTS, briefSlots, hintTemplateHandoff, nextSlot } from './motionOnboardingHints';

describe('Motion onboarding hints', () => {
  it('backs every hint with a published catalogue template', () => {
    const published = new Set((catalog as { templateIds: string[] }).templateIds);
    for (const hint of MOTION_ONBOARDING_HINTS) expect(published.has(hint.templateId), hint.templateId).toBe(true);
    expect(new Set(MOTION_ONBOARDING_HINTS.map(hint => hint.id)).size).toBe(MOTION_ONBOARDING_HINTS.length);
  });

  it('keeps at least one [slot] in every brief, in every locale', () => {
    const locales = studioNavigationUi as Record<string, Record<string, string>>;
    for (const hint of MOTION_ONBOARDING_HINTS) {
      expect(briefSlots(hint.brief).length, hint.id).toBeGreaterThan(0);
      for (const [locale, messages] of Object.entries(locales)) {
        const translated = messages[hint.brief];
        expect(translated, `${locale}: ${hint.id}`).toBeTruthy();
        expect(briefSlots(translated).length, `${locale}: ${hint.id}`).toBeGreaterThan(0);
      }
    }
  });

  it('selects slots in order and wraps to the first', () => {
    const text = 'Make a video for [product], highlighting [feature]';
    const [first, second] = briefSlots(text);
    expect(text.slice(first.start, first.end)).toBe('[product]');
    expect(nextSlot(text, 0)).toEqual(first);
    expect(nextSlot(text, first.end)).toEqual(second);
    expect(nextSlot(text, text.length)).toEqual(first);
    expect(nextSlot('no slots here', 0)).toBeNull();
  });

  it('hands the brief and its template to a new Motion chat that sends at once', () => {
    const hint = MOTION_ONBOARDING_HINTS[0];
    const payload = hintTemplateHandoff(hint, 'Make a 15-second launch video for Acme Notes, highlighting [one new feature]', undefined, 'zh-CN');
    expect(payload).toMatchObject({ prompt: expect.stringContaining('Acme Notes'), mode: 'motion', autoSend: true, newChat: true, title: hint.templateTitle });
    expect(payload.attachments?.[0]).toMatchObject({ kind: 'motion-template', id: hint.templateId });
    expect(payload.hiddenInstructions).toContain(hint.templateId);
    expect(payload.hiddenInstructions).toContain('square brackets');
    expect(payload.hiddenInstructions).toContain('Read workflow "recreate"');
    expect(payload.hiddenInstructions).not.toContain('Copy the template');
  });

  it('copies only templates that ship an editable project', () => {
    const hint = MOTION_ONBOARDING_HINTS[0];
    const base = { id: hint.templateId, title: 'T', tags: [] } as unknown as GalleryTemplate;
    const reference = hintTemplateHandoff(hint, 'x', { ...base, kind: 'prism', hasHtmlProject: false } as GalleryTemplate, 'en');
    expect(reference.hiddenInstructions).toContain('Read workflow "recreate"');
    expect(reference.hiddenInstructions).toContain('rebuild it from its reference');
    const editable = hintTemplateHandoff(hint, 'x', { ...base, kind: 'prism', hasHtmlProject: true } as GalleryTemplate, 'en');
    expect(editable.hiddenInstructions).toContain('Read workflow "template"');
    expect(editable.hiddenInstructions).toContain('Copy the template into an editable project');
  });
});
