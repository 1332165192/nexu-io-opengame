import '../../../packages/design-system/studio/discovery.css';
import './sceneDiscovery.css';
import { Button } from 'open-design-ui/button';
import { useCallback, useRef, useState } from 'react';
import type { GalleryTemplate } from '../../../shared/catalog';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { MotionTemplateShelf } from './MotionTemplateShelf';
import { reportCreativeClick } from './exploreTracking';
import { BackToExploreButton } from './BackToExploreButton';
import { motionStudioCover } from './skillCatalog';
import { MotionOnboardingPrompt } from './MotionOnboardingPrompt';
import { MOTION_ONBOARDING_HINTS } from './motionOnboardingHints';

const hintTemplateIds = new Set(MOTION_ONBOARDING_HINTS.map(hint => hint.templateId));
import './homeLanding.css';

export function MotionStudioPage({ active, editorDisabled, onOpenEditor, onBackToExplore, onStartScenario, onOpenAgent }: {
  active: boolean; editorDisabled: boolean; onOpenEditor: () => void; onBackToExplore?: () => void; onStartScenario?: () => void; onOpenAgent?: () => void;
}) {
  const { t, locale } = useI18n();
  const root = useRef<HTMLElement>(null);
  // The template shelf below loads the catalogue; the onboarding hints reuse its posters and titles.
  const [hintTemplates, setHintTemplates] = useState<ReadonlyMap<string, GalleryTemplate>>(() => new Map());
  const keepHintTemplates = useCallback((items: readonly GalleryTemplate[]) => {
    const found = items.filter(item => hintTemplateIds.has(item.id));
    setHintTemplates(previous => found.length >= previous.size && found.length ? new Map(found.map(item => [item.id, item])) : previous);
  }, []);
  return <main ref={root} className="om-explore" aria-label={t('Motion templates')}>
    <div className="om-discovery-page">
    {onBackToExplore && <div><BackToExploreButton onClick={() => {
      reportCreativeClick('creative_studio', 'studio_bar', 'back_to_explore', { studio: 'motion' });
      onBackToExplore();
    }} /></div>}
    <header className="om-motion-hero">
      {motionStudioCover?.poster && <img className="om-motion-hero-art" src={motionStudioCover.poster} alt="" />}
      <div className="om-motion-hero-inner">
        <h1>{t('Everyone can make motion videos')}</h1>
        <p>{t('Animate type and shapes, then edit their timing on the timeline.')}</p>
        {onOpenAgent && <MotionOnboardingPrompt onOpenAgent={onOpenAgent} templates={hintTemplates} />}
        <div className="om-motion-hero-actions">
          <Button variant="plain" type="button" className="om-home-link" disabled={editorDisabled} onClick={() => {
            reportCreativeClick('creative_studio', 'studio_bar', 'open_editor', { studio: 'motion' });
            onOpenEditor();
          }}>{t('Open Motion Editor')}<RemixIcon name="arrow-right-line" size={14} /></Button>
          {onStartScenario && <Button variant="plain" type="button" className="om-home-link" onClick={() => {
            reportCreativeClick('creative_studio', 'studio_bar', 'select_scene', { studio: 'motion', navTarget: 'workflows' });
            onStartScenario();
          }}>{t('Start workflow')}<RemixIcon name="arrow-right-line" size={14} /></Button>}
        </div>
      </div>
    </header>
    <MotionTemplateShelf key={locale} root={root} active={active} onTemplates={keepHintTemplates} />
  </div></main>;
}
