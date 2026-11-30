import { ScrollArea } from '@base-ui/react/scroll-area';
import { Button } from 'open-design-ui/button';
import { useEffect, useState } from 'react';
import { findMediaStudio, type MediaStudio } from '../../../shared/studio-catalog';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { prefetchStudioTarget } from '../router/routePrefetch';
import { AudioNavMenu } from './AudioNavMenu';
import { mediaLabels, type StudioDestination } from './creativeStudios';
import { ImageMegaMenu } from './ImageMegaMenu';
import type { SoundTabId } from './soundTabs';
import { useMediaCatalog } from './useMediaCatalog';
import { VideoMegaMenu } from './VideoMegaMenu';

const categories = [
  { kind: 'image', studio: findMediaStudio('design')!, icon: 'image', featuredModel: 'GPT Image 2.6' },
  { kind: 'video', studio: findMediaStudio('cinema')!, icon: 'clapperboard', featuredModel: 'Seedance 2.5' },
  { kind: 'audio', studio: findMediaStudio('sound')!, icon: 'music-2', featuredModel: 'Eleven v3' },
] as const;
const compactMenu = '(max-width: 560px)';
const touchMenu = '(hover: none)';

export function MediaGenerationMenu({ destination, soundTab, onGenerate, onSelect }: {
  destination: StudioDestination | null;
  soundTab?: SoundTabId | null;
  onGenerate: (studio: MediaStudio) => void;
  onSelect: (destination: StudioDestination, source: 'scene' | 'model', soundTab?: SoundTabId | null) => void;
}) {
  const { t } = useI18n();
  const [activeKind, setActiveKind] = useState<string>(() => destination?.scene.modality ?? 'image');
  const [compact, setCompact] = useState(() => window.matchMedia(compactMenu).matches);
  const [touch, setTouch] = useState(() => window.matchMedia(touchMenu).matches);
  const { catalog, failed } = useMediaCatalog(true, true);
  useEffect(() => {
    const query = window.matchMedia(compactMenu);
    const touchQuery = window.matchMedia(touchMenu);
    const synchronize = () => setCompact(query.matches);
    const synchronizeTouch = () => setTouch(touchQuery.matches);
    query.addEventListener('change', synchronize);
    touchQuery.addEventListener('change', synchronizeTouch);
    return () => {
      query.removeEventListener('change', synchronize);
      touchQuery.removeEventListener('change', synchronizeTouch);
    };
  }, []);

  function activateCategory(kind: typeof categories[number]['kind']) {
    setActiveKind(kind);
    prefetchStudioTarget(kind);
  }

  const chooseScene = (next: StudioDestination) => onSelect(next, 'scene');
  const chooseModel = (next: StudioDestination) => onSelect(next, 'model');

  return <Tabs className="om-media-generation-menu" value={activeKind} orientation={compact ? 'horizontal' : 'vertical'}
    onValueChange={value => {
      const category = categories.find(item => item.kind === value);
      if (category) activateCategory(category.kind);
    }}>
    <div className="om-generation-sidebar">
      <TabsList className="om-generation-categories" aria-label={t('Generation tools')}>
        {categories.map(({ kind, studio, icon, featuredModel }) => {
          const label = t(mediaLabels[kind], undefined, 'asset navigation');
          const copy = <>
            <span className="om-generation-category-icon">
              <RemixIcon className="om-generation-category-outline" name={icon + '-line'} size={16} />
              <RemixIcon className="om-generation-category-fill" name={icon + '-fill'} size={16} />
            </span>
            <span className="om-generation-category-copy">
              <span>{label}</span>
              <span className="om-generation-featured-model">{featuredModel}</span>
            </span>
          </>;
          return touch ? <div key={kind} role="presentation" className="om-generation-touch-row" data-selected={activeKind === kind}>
            <Button variant="plain" className="om-generation-category om-generation-touch-open" aria-label={label} onClick={() => onGenerate(studio)}>
              {copy}
            </Button>
            <Tab value={kind} className="om-generation-touch-browse" aria-label={label + ' · ' + t('Features')}>
              <RemixIcon name="arrow-right-s-line" size={16} />
            </Tab>
          </div> : <Tab key={kind} value={kind} className="om-generation-category" aria-label={label}
            onPointerEnter={event => { if (event.pointerType === 'mouse' && activeKind !== kind) activateCategory(kind); }}
            onClick={() => onGenerate(studio)}>
            {copy}
          </Tab>;
        })}
      </TabsList>
    </div>
    {categories.map(({ kind }) => <TabPanel key={kind} value={kind} className="om-generation-category-panel">
      <ScrollArea.Root className="om-generation-scroll-area">
        <ScrollArea.Viewport className="om-generation-scroll-viewport">
          <ScrollArea.Content className={`om-generation-content om-creative-menu-${kind}`} style={{ minWidth: 0 }}>
            {kind === 'image' && <ImageMegaMenu catalog={catalog} destination={destination} onNavigate={chooseScene} onSelectModel={chooseModel} />}
            {kind === 'video' && <VideoMegaMenu catalog={catalog} destination={destination} onNavigate={chooseScene} onSelectModel={chooseModel} />}
            {kind === 'audio' && <AudioNavMenu catalog={catalog} failed={failed} destination={destination} activeSoundTab={soundTab}
              onSelect={(next, tab, source) => onSelect(next, source, tab)} />}
          </ScrollArea.Content>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar className="om-generation-scrollbar" aria-hidden="true">
          <ScrollArea.Thumb className="om-generation-scrollbar-thumb" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
    </TabPanel>)}
  </Tabs>;
}
