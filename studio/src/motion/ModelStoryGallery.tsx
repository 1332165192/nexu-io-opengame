import { useRef, type MouseEventHandler, type PointerEvent } from 'react';
import { Button } from 'open-design-ui/button';
import type { Model } from '../../../shared/gateway';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { TemplatePoster } from './TemplateGalleryCard';
import type { ModelStory } from './exploreModelStories';
import { supportsScene, type StudioDestination } from './creativeStudios';

export function StoryCard({ title, label, description, poster, position, credit, creditUrl, rank, coverCaption = false, tryGame = false, onClick, disabled, brandedFallback = true }: {
  title: string; label?: string; description?: string; poster: string; position?: string; credit?: string; creditUrl?: string;
  rank?: number; coverCaption?: boolean; tryGame?: boolean; onClick: MouseEventHandler<HTMLButtonElement>; disabled?: boolean; brandedFallback?: boolean;
}) {
  const { t } = useI18n();
  const playCue = useRef<HTMLSpanElement>(null);
  const heading = <strong>{t(title)}{!coverCaption && <RemixIcon name="arrow-right-up-line" size={16} />}</strong>;
  const category = label && <span className="om-feed-card-label">{label}</span>;
  function followPointer(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType !== 'mouse') return;
    const button = event.currentTarget;
    const bounds = button.getBoundingClientRect();
    const offset = 12;
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const cueWidth = playCue.current?.offsetWidth ?? 0;
    const cueHeight = playCue.current?.offsetHeight ?? 0;
    const left = x + cueWidth + 2 * offset > bounds.width ? x - cueWidth - offset : x + offset;
    const top = y + cueHeight + 2 * offset > bounds.height ? y - cueHeight - offset : y + offset;
    button.style.setProperty('--story-pointer-x', `${Math.max(offset, left)}px`);
    button.style.setProperty('--story-pointer-y', `${Math.max(offset, top)}px`);
  }
  return <article className="om-story-item"><Button type="button" variant="ghost" className="om-scene-tile om-story-card h-auto whitespace-normal font-normal items-stretch justify-normal enabled:hover:bg-transparent enabled:active:scale-100" onClick={onClick} disabled={disabled}
    onPointerEnter={tryGame ? followPointer : undefined} onPointerMove={tryGame ? followPointer : undefined}>
    <span className="om-scene-tile-art" style={{ objectPosition: position }}>
      <TemplatePoster key={poster} template={{ title: t(title), posterUrl: poster }} brandedFallback={brandedFallback} />
      {coverCaption && poster && <img className="om-story-cover-blur" src={poster} alt="" loading="lazy" decoding="async" />}
      {rank !== undefined && <span className="om-story-rank" data-rank={rank}>
        <span className="om-story-rank-label" aria-hidden="true">{'TOP '}<span>{rank}</span></span>
        <span className="sr-only">{t('Rank {rank}', { rank })}</span>
      </span>}
      {coverCaption && <span className="om-story-cover-caption">{heading}{category}</span>}
      {tryGame && <span className="om-story-play-cue" ref={playCue} aria-hidden="true"><RemixIcon name="gamepad-line" size={15} />{t('Try it now')}</span>}
    </span>
    {!coverCaption && <>{category}{heading}</>}
    {description && <span className="om-feed-card-description">{t(description)}</span>}
  </Button>
    {credit && <small className="om-story-credit">{creditUrl ? <a className="om-text-link" data-quiet href={creditUrl} target="_blank" rel="noreferrer">{credit}</a> : credit}</small>}
  </article>;
}

export function ModelStoryGallery({ story, models, loading, exact, onNavigate, brandedFallback = false, showLabels = true, preview = false }: {
  story: ModelStory; models: Model[]; loading?: boolean; exact?: boolean; brandedFallback?: boolean; showLabels?: boolean; preview?: boolean;
  onNavigate: (target: StudioDestination, prompt: string) => void;
}) {
  const { t } = useI18n();
  const cases = preview && story.cases.length > 2 ? [story.cases[0], story.cases[story.cases.length - 1]] : story.cases;
  return <div className="om-story-gallery" aria-busy={Boolean(loading)}>{cases.map(({ destination, example }) => {
    const model = models.find(item => supportsScene(item, destination.scene));
    if (exact && !model) return null;
    const action = !loading && !model ? 'Choose a model' : destination.scene.label;
    return <StoryCard key={example.title} {...example} label={showLabels ? t(destination.studio.title) + ' · ' + t(action) : undefined}
      position={example.posterPosition} description={example.prompt} disabled={loading} brandedFallback={brandedFallback}
      onClick={() => onNavigate({ ...destination, model: model?.id ?? null }, t(example.prompt))} />;
  })}</div>;
}
