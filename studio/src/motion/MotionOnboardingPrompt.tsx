import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { GalleryTemplate } from '../../../shared/catalog';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { MOTION_ONBOARDING_HINTS, hintTemplateHandoff, nextSlot, type MotionOnboardingHint } from './motionOnboardingHints';
import { send } from './reporting';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import './homeLanding.css';

type Method = 'keyboard' | 'pointer';
// A click a key produced (Enter or Space on a focused button) has no pointer press count.
const clickMethod = (event: MouseEvent): Method => event.detail === 0 ? 'keyboard' : 'pointer';

/**
 * Motion Studio's first-run prompt: the greyed hint is a ready brief backed by a template.
 * Tab (or Use, or a scene card) adopts it; [bracketed] slots are then selected one by one with Tab;
 * sending hands the brief and its template to a new Motion Agent chat that starts at once.
 * `templates` are the catalogue entries the page's template shelf already loaded (posters and titles); hints work without them.
 */
export function MotionOnboardingPrompt({ onOpenAgent, templates }: { onOpenAgent: () => void; templates: ReadonlyMap<string, GalleryTemplate> }) {
  const { t, locale } = useI18n();
  const input = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState('');
  const [attached, setAttached] = useState<MotionOnboardingHint | null>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  // Bumped on every adoption so the caret moves to the first slot even when the same brief is adopted again.
  const [adoptions, setAdoptions] = useState(0);
  const shown = MOTION_ONBOARDING_HINTS[index];
  const showHint = !draft && !attached;

  useEffect(() => {
    if (paused || !showHint || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex(value => (value + 1) % MOTION_ONBOARDING_HINTS.length), 3200);
    return () => window.clearInterval(timer);
  }, [paused, showHint]);

  // After adopting, put the caret on the first slot so typing replaces it.
  useEffect(() => {
    if (!adoptions || !input.current) return;
    const slot = nextSlot(input.current.value, 0);
    input.current.focus();
    if (slot) input.current.setSelectionRange(slot.start, slot.end);
  }, [adoptions]);

  const adopt = (hint: MotionOnboardingHint, method: Method, element: 'try_prompt' | 'select_scene') => {
    const position = MOTION_ONBOARDING_HINTS.indexOf(hint) + 1;
    send('ui_click', { page_name: 'creative_studio', area: 'studio_bar', element, studio_id: 'motion', template_id: hint.templateId,
      interaction_method: method, position, ...(element === 'select_scene' ? { nav_target: hint.id } : {}) });
    setAdoptions(value => value + 1);
    setIndex(position - 1);
    setAttached(hint);
    setDraft(t(hint.brief));
  };

  const detach = () => {
    setAttached(null);
    input.current?.focus();
  };

  const submit = (event?: FormEvent, method: Method = 'pointer') => {
    event?.preventDefault();
    const prompt = draft.trim();
    if (!prompt) {
      adopt(shown, method, 'try_prompt');
      return;
    }
    send('ui_click', { page_name: 'creative_studio', area: 'studio_bar', element: 'open_studio', studio_id: 'motion', nav_target: 'super-agent',
      interaction_method: method, ...(attached ? { template_id: attached.templateId, prompt_edited: prompt !== t(attached.brief).trim() } : {}) });
    queueSuperAgentHandoff(attached
      ? hintTemplateHandoff(attached, prompt, templates.get(attached.templateId), locale)
      : { prompt, mode: 'motion', newChat: true, autoSend: true });
    setDraft('');
    setAttached(null);
    onOpenAgent();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit(undefined, 'keyboard');
      return;
    }
    if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
    if (!draft) {
      event.preventDefault();
      adopt(shown, 'keyboard', 'try_prompt');
      return;
    }
    // Jump to the next [slot] still in the brief; with none left, Tab moves focus as usual.
    const caret = event.currentTarget.selectionEnd;
    const slot = nextSlot(draft, caret);
    if (!slot) return;
    event.preventDefault();
    event.currentTarget.setSelectionRange(slot.start, slot.end);
  };

  const chipHint = attached ?? (showHint ? shown : null);
  const chipTemplate = chipHint ? templates.get(chipHint.templateId) : undefined;
  const scenes = useMemo(() => MOTION_ONBOARDING_HINTS.map(hint => ({ hint, template: templates.get(hint.templateId) })), [templates]);

  return <div className="om-motion-onboarding">
    <form className="om-studio-prompt om-motion-onboarding-box" onSubmit={submit}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <textarea ref={input} className="om-home-agent-input" aria-label={t('Describe the video you want to make')}
        placeholder={showHint ? t(shown.brief) : ''} rows={3} value={draft}
        onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
        onChange={event => {
          setDraft(event.target.value);
          if (!event.target.value) setAttached(null);
        }} onKeyDown={onKeyDown} />
      <div className="om-motion-onboarding-row">
        {chipHint && <span className="om-motion-onboarding-template" data-attached={attached ? 'true' : undefined}>
          {chipTemplate?.posterUrl ? <img src={chipTemplate.posterUrl} alt="" /> : <RemixIcon name={chipHint.icon} size={16} />}
          <span>{t(attached ? 'Template: {title}' : 'Behind this idea: {title}', { title: chipTemplate?.title || chipHint.templateTitle })}</span>
          {attached && <Button variant="plain" type="button" className="om-motion-onboarding-detach" aria-label={t('Remove template')} onClick={detach}>
            <RemixIcon name="close-line" size={14} /></Button>}
        </span>}
        {showHint && <Button variant="plain" type="button" className="om-motion-onboarding-use" onClick={event => adopt(shown, clickMethod(event), 'try_prompt')}>
          <kbd>Tab</kbd>{t('Use this idea')}</Button>}
        {attached && <span className="om-motion-onboarding-note">{t('Brackets left as is keep the template’s sample text')}</span>}
        <Button variant="plain" type="submit" className="om-home-agent-go" aria-label={t(attached ? 'Generate with this template' : 'Send')}>
          <RemixIcon name="arrow-right-line" size={16} /></Button>
      </div>
    </form>
    <div className="om-motion-scenes om-motion-onboarding-scenes" role="group" aria-label={t('Scenes')}>
      {scenes.map(({ hint, template }) => <Button key={hint.id} variant="plain" type="button" className="om-motion-scene"
        data-selected={attached?.id === hint.id ? 'true' : undefined} onClick={event => adopt(hint, clickMethod(event), 'select_scene')}>
        {template?.posterUrl ? <img src={template.posterUrl} alt="" loading="lazy" /> : <RemixIcon name={hint.icon} size={18} />}
        <span>{t(hint.label, undefined, 'motion scene')}</span>
      </Button>)}
    </div>
  </div>;
}
