import { Button } from 'open-design-ui/button';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { Skeleton } from '../components/ui/Skeleton';
import { MediaPreviewPlayer } from '../components/nle/MediaPreviewPlayer';
import { type StudioDestination } from './creativeStudios';
import { studioExamples, sceneLayout, type SceneExample } from './sceneShowcase';
import { skillPreviewSnapshot } from './skillCatalog';
import { useSkillPreview } from './useSkillPreview';
import { isXVideoUrl, xVideoDocument } from './xVideoEmbed';
import sofaCutout from './scene-art/sofa-cutout.webp';
import sofaEdit from './scene-art/sofa-edit.webp';
import sofaRelight from './scene-art/sofa-relight.webp';
import videoGuidePortrait from './scene-art/video-guide-portrait.jpg';
import videoGuideStreet from './scene-art/video-guide-street.jpg';
import videoGuidePerfume from './scene-art/video-guide-perfume.jpg';
import videoHeroTourer from './scene-art/video-hero-tourer.jpg';
import videoGuideOutputClip from './scene-art/video-guide-output.mp4?url';
import '../../../packages/design-system/studio/discovery.css';

const atelierImageIdeas: readonly [SceneExample, ...SceneExample[]] = [
  {
    title: 'Emerald crystal flacon',
    prompt: 'Sculpted deep emerald faceted glass perfume bottle with a brushed gold cap on dark basalt slate, museum sidelight and crisp caustic reflections.',
    poster: videoGuidePerfume,
    posterAspect: 16 / 9,
    posterPosition: 'center center',
  },
  {
    title: 'Noir atrium portrait',
    prompt: '35mm editorial portrait of a woman in a tailored obsidian coat with an emerald silk collar inside a shadowed atrium, warm tungsten rim light and emerald bokeh.',
    poster: videoGuidePortrait,
    posterAspect: 16 / 9,
    posterPosition: 'center 22%',
  },
  {
    title: 'Twilight colonnade',
    prompt: 'Monolithic brutalist concrete colonnade in emerald twilight mist, glowing warm amber wall sconces reflected across rain-slicked dark stone.',
    poster: videoGuideStreet,
    posterAspect: 16 / 9,
    posterPosition: 'center 42%',
  },
];

function AmbientStepVideo({ poster, clip, active, onSecond }: {
  poster: string;
  clip: string;
  active: boolean;
  onSecond: (second: number | null) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lastSecond = useRef<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = frame.current;
    const player = video.current;
    if (!element || !player || failed) return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let inView = typeof IntersectionObserver === 'undefined';
    const sync = () => {
      player.defaultMuted = true;
      player.muted = true;
      const visible = active && inView && !document.hidden && !motion?.matches;
      if (visible) void player.play?.()?.catch?.(() => {});
      else player.pause?.();
    };
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          inView = Boolean(entry?.isIntersecting);
          sync();
        })
      : undefined;
    observer?.observe(element);
    document.addEventListener('visibilitychange', sync);
    motion?.addEventListener?.('change', sync);
    player.addEventListener('loadeddata', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion?.removeEventListener?.('change', sync);
      player.removeEventListener('loadeddata', sync);
      player.pause?.();
    };
  }, [active, failed]);

  return <div ref={frame} className="om-step-output-media">
    {!failed ? (
      <video
        ref={video}
        className="om-step-output-art"
        poster={poster}
        src={clip}
        muted
        loop
        playsInline
        preload="metadata"
        onTimeUpdate={event => {
          const sec = Math.min(5, Math.max(0, Math.floor(event.currentTarget.currentTime)));
          if (sec !== lastSecond.current) {
            lastSecond.current = sec;
            onSecond(sec);
          }
        }}
        onError={() => {
          setFailed(true);
          onSecond(null);
        }}
      />
    ) : (
      <img src={poster} alt="" className="om-step-output-art" />
    )}
  </div>;
}

function SceneComparisonGuide({ src, width, height, alt, title, description, wide }: {
  src: string; width: number; height: number; alt: string; title: string; description: string; wide?: boolean;
}) {
  const { t } = useI18n();
  const titleId = useId();
  return <section className="om-scene-guide om-scene-comparison" aria-labelledby={titleId}>
    <div className="om-scene-comparison-media" data-wide={wide || undefined}>
      <img src={src} width={width} height={height} alt={t(alt)} />
    </div>
    <div className="om-guide-heading">
      <h2 id={titleId} className="om-title">{t(title)}</h2>
      <p className="om-muted">{t(description)}</p>
    </div>
  </section>;
}

function ExampleMedia({ example, enabled, videoGuide }: { example: SceneExample; enabled: boolean; videoGuide: boolean }) {
  const { t } = useI18n();
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [autoplay, setAutoplay] = useState(false);
  const [failed, setFailed] = useState(false);
  const [audioUrl, setAudioUrl] = useState('');
  const [requestedClip, setRequestedClip] = useState<string>();
  const archivedClip = example.clip?.startsWith(skillPreviewSnapshot);
  const xHostedClip = Boolean(example.clip && isXVideoUrl(example.clip));
  const clip = useSkillPreview(example.clip, enabled && !failed && !xHostedClip && (!archivedClip || requestedClip === example.clip), setFailed);
  useEffect(() => { if (!enabled) setRequestedClip(undefined); }, [enabled]);
  useEffect(() => {
    if (!example.audio || !enabled || failed) return;
    // The bundled demo is small. A blob URL supports seeking even on static hosts without byte ranges.
    const controller = new AbortController();
    let url: string | undefined;
    fetch(example.audio, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(response => {
        if (!response.ok) throw new Error('Audio preview unavailable');
        return response.blob();
      }).then(blob => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setAudioUrl(url);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setAudioUrl('');
    };
  }, [example.audio, enabled, failed]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const motion = videoGuide && example.clip ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
    let inView = typeof IntersectionObserver === 'undefined';
    const sync = () => {
      const visible = enabled && inView && !document.hidden;
      if (visible && videoGuide && example.clip) setRequestedClip(example.clip);
      setAutoplay(Boolean(visible && videoGuide && example.clip && !motion?.matches));
      if (!visible || motion?.matches) element.querySelector<HTMLMediaElement>('audio, video')?.pause();
    };
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    }) : undefined;
    observer?.observe(element);
    document.addEventListener('visibilitychange', sync);
    motion?.addEventListener?.('change', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion?.removeEventListener?.('change', sync);
    };
  }, [enabled, videoGuide, example.clip]);
  useEffect(() => {
    // Native controls remain available if the browser declines automatic playback.
    if (autoplay && clip) void video.current?.play().catch(() => {});
  }, [autoplay, clip]);
  const mediaStyle = !example.audio && example.posterAspect
    ? { '--poster-aspect': String(example.posterAspect) } as CSSProperties
    : undefined;
  return <div ref={stage} className="om-scene-example-media" style={mediaStyle}>
    {xHostedClip && example.clip && enabled ? (
      <iframe
        key={example.clip}
        className="om-hub-lightbox-video"
        srcDoc={xVideoDocument(example.clip, example.poster, true, autoplay)}
        sandbox="allow-scripts"
        allow="autoplay; fullscreen"
        title={t(example.title)}
      />
    ) : clip && !failed ? <video ref={video} controls playsInline muted={videoGuide} loop={autoplay} autoPlay={!videoGuide && archivedClip} preload="none" poster={example.poster} src={clip} aria-label={t(example.title)} onError={() => setFailed(true)} /> : !example.audio && <img src={example.poster} alt="" referrerPolicy="no-referrer" />}
    {enabled && !videoGuide && archivedClip && !clip && !failed && <Button variant="plain" type="button" className="om-button om-scene-preview-action"
      disabled={requestedClip === example.clip} onClick={() => setRequestedClip(example.clip)}>
      {requestedClip !== example.clip && <RemixIcon name="play-fill" size={14} />}
      {t(requestedClip === example.clip ? 'Loading…' : 'Play')}
    </Button>}
    {example.audio && !failed && enabled && <div className="om-scene-audio">
      <div className="om-sound-sleeve" aria-hidden="true"><img src={example.poster} alt="" /></div>
      <div className="om-sound-track"><h3 className="om-subtitle">{t('OpenMotion welcome soundtrack')}</h3>
        {audioUrl ? <MediaPreviewPlayer kind="audio" url={audioUrl} name={t('OpenMotion welcome soundtrack')} waveform={example.waveform}
          autoPlay={false} onError={() => setFailed(true)} />
          : <div className="om-sound-loading" role="status" aria-label={t('Loading…')}><Skeleton /></div>}
      </div>
    </div>}
    {failed && <Button variant="plain" className="om-button om-scene-preview-action" onClick={() => setFailed(false)}>{t('Retry preview')}</Button>}
    {example.credit && <small className="om-scene-credit">{example.credit}</small>}
  </div>;
}

export function StudioIdeas({ destination, onPrompt, active = true, modelName, featuredExample }: {
  destination: StudioDestination;
  onPrompt: (prompt: string) => void;
  active?: boolean;
  modelName?: string;
  featuredExample?: { title: string; prompt: string; poster: string; clip?: string; posterAspect?: number };
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(0);
  const [stepSecond, setStepSecond] = useState<number | null>(null);
  const { scene } = destination;
  if (featuredExample) {
    const remixExample: SceneExample = {
      title: featuredExample.title,
      prompt: featuredExample.prompt,
      poster: featuredExample.poster,
      clip: featuredExample.clip,
      posterAspect: featuredExample.posterAspect,
    };
    return <section className="om-scene-guide om-scene-hero" data-remix-guide="true">
      <div className="om-scene-hero-stage">
        <ExampleMedia key={remixExample.poster} example={remixExample} enabled={active} videoGuide={scene.modality === 'video'} />
      </div>
      <div className="om-guide-heading">
        <h2 className="om-title">{remixExample.title}</h2>
        <p className="om-muted">{remixExample.prompt}</p>
      </div>
    </section>;
  }
  if (scene.id === 'image-edit') return (
    <SceneComparisonGuide src={sofaEdit} width={1506} height={1032}
      alt="An armchair before and after changing the room"
      title="Edit images with ease"
      description="Upload an image and describe what to change, from small details to the whole scene." />
  );
  if (scene.id === 'remove-background') return (
    <SceneComparisonGuide src={sofaCutout} width={1004} height={688}
      alt="An armchair before and after background removal"
      title="Remove the background in one click"
      description="For images with multiple subjects, describe what to keep, for example “Keep the sofa and coffee table.”" />
  );
  if (scene.id === 'relight') return (
    <SceneComparisonGuide src={sofaRelight} width={1280} height={715} wide
      alt="An armchair shown under three lighting setups"
      title="Relight with flexible lighting controls"
      description="Adjust light direction, color temperature, and mood to make any photo look its best." />
  );
  const options = destination.studio.id === 'design' && scene.id === 'text-to-image'
    ? atelierImageIdeas
    : studioExamples(destination);
  const idea = options[selected] ?? options[0];
  if (destination.studio.id === 'cinema' && scene.modality === 'video') {
    const timecode = `0:0${stepSecond ?? 3} / 0:05`;
    return <section className="om-scene-guide om-video-steps-stage" aria-label={t('Create AI video in 3 steps')}>
      <header className="om-video-steps-head">
        <span className="om-video-steps-kicker">{t('Video Studio')}</span>
        <h2 className="om-video-steps-title">{t('Create AI video in 3 steps')}</h2>
      </header>
      <ol className="om-video-steps-grid">
        <li className="om-video-step-card">
          <div className="om-video-step-visual" aria-hidden="true">
            <div className="om-step-media-stack">
              <div className="om-step-media-ambient">
                <img src={videoGuidePerfume} alt="" />
              </div>
              <div className="om-step-media-back">
                <img src={videoGuideStreet} alt="" />
                <span className="om-step-clip-badge">
                  <RemixIcon name="play-fill" size={10} />
                  <span>0:05</span>
                </span>
              </div>
              <div className="om-step-media-front">
                <img src={videoGuidePortrait} alt="" />
                <span className="om-step-front-badge">{t('Image')} · @Yoki</span>
              </div>
            </div>
          </div>
          <div className="om-video-step-copy">
            <div className="om-video-step-title-row">
              <span className="om-video-step-badge">1</span>
              <h3>{t('Add reference media')}</h3>
            </div>
            <p className="om-muted">{t('Upload images or videos as references')}</p>
          </div>
        </li>
        <li className="om-video-step-card">
          <div className="om-video-step-visual om-step-prompt-visual" aria-hidden="true">
            <div className="om-step-prompt-mock">
              <div className="om-step-prompt-box">
                <div className="om-step-prompt-meta">
                  <span>{t('Prompt')}</span>
                  <span>Seedance 2.5</span>
                </div>
                <p className="om-step-prompt-text">
                  {t('Slow 35mm cinema push-in,')} <span className="om-step-prompt-mention">@Yoki</span> {t('standing in an emerald-lit dark atrium, warm tungsten rim light catching hair, subtle glance to camera with natural film grain.')}
                </p>
              </div>
              <div className="om-step-param-wrap">
                <div className="om-step-param-row">
                  <span className="om-step-param-pill">5s</span>
                  <span className="om-step-param-pill">16:9</span>
                  <span className="om-step-param-pill" data-highlight="true">1080p</span>
                  <span className="om-step-param-pill">{t('Audio')}</span>
                </div>
                <div className="om-step-param-foot">
                  <span>{t('Output count')}</span>
                  <span>1/4</span>
                </div>
              </div>
            </div>
          </div>
          <div className="om-video-step-copy">
            <div className="om-video-step-title-row">
              <span className="om-video-step-badge">2</span>
              <h3>{t('Describe & configure')}</h3>
            </div>
            <p className="om-muted">{t('Write your prompt and choose settings')}</p>
          </div>
        </li>
        <li className="om-video-step-card">
          <div className="om-video-step-visual" aria-hidden="true">
            <div className="om-step-output-frame">
              <AmbientStepVideo poster={videoGuidePortrait} clip={videoGuideOutputClip} active={active} onSecond={setStepSecond} />
              <div className="om-step-output-scrim" />
              <div className="om-step-output-live">
                <span className="om-step-live-dot" />
                <span>{timecode}</span>
              </div>
              <div className="om-step-output-dock">
                <span className="om-step-output-icon"><RemixIcon name="download-2-line" size={13} /></span>
                <span className="om-step-output-icon"><RemixIcon name="file-copy-line" size={13} /></span>
                <span className="om-step-output-icon"><RemixIcon name="sparkling-line" size={13} /></span>
              </div>
            </div>
          </div>
          <div className="om-video-step-copy">
            <div className="om-video-step-title-row">
              <span className="om-video-step-badge" data-accent="true">3</span>
              <h3>{t('Generate & export')}</h3>
            </div>
            <p className="om-muted">{t('Download your clip or iterate again')}</p>
          </div>
        </li>
      </ol>
      <Button variant="plain" className="om-video-remix-bar" title={t(idea.prompt)} onClick={() => onPrompt(t(idea.prompt))}>
        <span className="om-video-remix-fan" aria-hidden="true">
          <img src={videoGuideStreet} alt="" />
          <img src={videoHeroTourer} alt="" />
          <img src={videoGuidePortrait} alt="" />
        </span>
        <span className="om-video-remix-copy">
          <span className="om-video-remix-kicker">{t('Want to try?')}</span>
          <strong>{t('Remix this template')}</strong>
        </span>
        <span className="om-video-remix-arrow" aria-hidden="true"><RemixIcon name="arrow-right-line" size={16} /></span>
      </Button>
    </section>;
  }
  const [heroBefore, heroAfter] = t('Start creating with {model}').split('{model}');
  const designImage = destination.studio.id === 'design';
  const canvas = sceneLayout(scene) === 'canvas';
  return canvas ? <section className="om-canvas-ideas">
    <div className="om-canvas-deck" role="group" aria-label={t('Try an idea')}>{options.map((item, index) =>
      <Button variant="plain" key={item.title} aria-label={t(item.title)} aria-pressed={index === selected} data-current={index === selected} onClick={() => { setSelected(index); if (!designImage) onPrompt(t(item.prompt)); }}>
        <img src={item.poster} alt="" style={{ objectPosition: item.posterPosition }} />{item.credit && <small className="om-scene-credit">{item.credit}</small>}
      </Button>)}</div>
    <h2 className="om-title">{modelName ? <>{heroBefore}<strong>{modelName}</strong>{heroAfter}</> : t(scene.label)}</h2>
    <p className="om-muted">{t('Describe a scene, subject, mood, or style and bring it to life')}</p>
    <Button variant="plain" className="om-canvas-pill om-canvas-idea-prompt" aria-label={designImage ? undefined : t('Use prompt')} title={t(idea.prompt)} onClick={() => onPrompt(t(idea.prompt))}>
      <RemixIcon name="add-line" size={15} />{t(designImage ? 'Use this example' : idea.title)}
    </Button>
  </section> : <section className="om-scene-guide om-scene-hero">
    <div className="om-scene-hero-stage">
      {scene.id === 'speech'
        ? <blockquote className="om-speech-script"><RemixIcon name="voiceprint-line" size={28} /><p>{t(idea.prompt)}</p></blockquote>
        : <ExampleMedia key={idea.title} example={idea} enabled={active} videoGuide={destination.studio.id === 'cinema' && scene.modality === 'video'} />}
    </div>
    {options.length > 1 && <div className="om-scene-hero-examples" role="group" aria-label={t('Try an idea')}>{options.map((item, index) =>
      <Button variant="plain" key={item.title} aria-label={t(item.title)} aria-pressed={index === selected} onClick={() => setSelected(index)}>
        <img src={item.poster} alt="" style={{ objectPosition: item.posterPosition }} />
      </Button>)}</div>}
    <div className="om-guide-heading">
      <h2 className="om-title">{t(idea.title)}</h2>
      {scene.id !== 'speech' && <p className="om-muted">{t(idea.prompt)}</p>}
    </div>
    <Button variant="plain" className="om-canvas-pill om-canvas-idea-prompt" title={t(idea.prompt)} onClick={() => onPrompt(t(idea.prompt))}>
      <RemixIcon name="add-line" size={15} />{t('Use this example')}
    </Button>
  </section>;
}
