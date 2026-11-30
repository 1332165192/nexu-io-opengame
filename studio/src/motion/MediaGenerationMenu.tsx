import { Button } from 'open-design-ui/button';
import { useId, useState } from 'react';
import { findMediaStudio, type MediaStudio } from '../../../shared/studio-catalog';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { prefetchStudioTarget } from '../router/routePrefetch';
import { AudioNavMenu } from './AudioNavMenu';
import type { StudioDestination } from './creativeStudios';
import { ImageMegaMenu } from './ImageMegaMenu';
import type { SoundTabId } from './soundTabs';
import { useMediaCatalog } from './useMediaCatalog';
import { VideoMegaMenu } from './VideoMegaMenu';

const categories = [
  { kind: 'image', studio: findMediaStudio('design')!, label: 'Generate image', icon: 'image-line' },
  { kind: 'video', studio: findMediaStudio('cinema')!, label: 'Generate video', icon: 'clapperboard-line' },
  { kind: 'audio', studio: findMediaStudio('sound')!, label: 'Generate audio', icon: 'music-2-line' },
] as const;

export function MediaGenerationMenu({ destination, soundTab, onGenerate, onSelect }: {
  destination: StudioDestination | null;
  soundTab?: SoundTabId | null;
  onGenerate: (studio: MediaStudio) => void;
  onSelect: (next: StudioDestination, source: 'scene' | 'model', soundTab?: SoundTabId | null) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<typeof categories[number]['kind'] | null>(null);
  const id = useId();
  const modality = destination?.scene.modality;
  const { catalog, failed } = useMediaCatalog(expanded !== null || modality === 'image' || modality === 'video', expanded === 'image' || expanded === 'video');
  const chooseScene = (next: StudioDestination) => onSelect(next, 'scene');

  return <div className="om-media-generation-menu">
    {categories.map(({ kind, studio, label, icon }) => {
      const title = t(label, undefined, 'asset navigation');
      const detailsId = id + '-' + kind;
      const isOpen = expanded === kind;
      const isCurrent = destination?.scene.modality === kind && Boolean(destination.landing || destination.mediaTab);
      const warmUp = () => prefetchStudioTarget(kind);
      return <div key={kind}>
        <div className="om-media-generation-row">
          <Button variant="plain" className="om-nav-item" aria-current={isCurrent ? 'location' : undefined}
            onPointerEnter={warmUp} onFocus={warmUp} onClick={() => onGenerate(studio)}>
            <RemixIcon name={icon} size={17} />{title}
          </Button>
          <Button variant="plain" className="om-nav-item om-media-generation-toggle"
            aria-label={title + ' · ' + t('More tools')} aria-expanded={isOpen} aria-controls={detailsId}
            onClick={() => { if (!isOpen) warmUp(); setExpanded(isOpen ? null : kind); }}>
            {t('More tools')}<RemixIcon name="arrow-down-s-line" size={15} />
          </Button>
        </div>
        {kind === 'image' && <div className="om-media-generation-tools om-creative-menu-image">
          <ImageMegaMenu catalog={catalog} destination={destination} onNavigate={chooseScene} moreToolsId={detailsId} showMore={isOpen} />
        </div>}
        {kind === 'video' && <div className="om-media-generation-tools om-creative-menu-video">
          <VideoMegaMenu catalog={catalog} destination={destination} onNavigate={chooseScene} moreToolsId={detailsId} showMore={isOpen} />
        </div>}
        {kind === 'audio' && <div id={detailsId} className="om-media-generation-tools om-creative-menu-audio" hidden={!isOpen}>
          {isOpen && <AudioNavMenu catalog={catalog} failed={failed} destination={destination} activeSoundTab={soundTab}
            onSelect={(next, tab, source) => onSelect(next, source, tab)} />}
        </div>}
      </div>;
    })}
  </div>;
}
