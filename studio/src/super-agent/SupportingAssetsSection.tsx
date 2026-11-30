import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { classifyAudioKind, type AudioKind } from '../../../shared/audio-kind';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { Skeleton } from '../components/ui/Skeleton';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { ModelAssetPreview } from '../motion/ModelAssetPreview';
import { deterministicWaveform, resampleWaveform } from '../motion/soundPresets';
import {
  INLINE_AUDIO_EVENT,
  appendDownloadParam,
  formatArtifactSubDetail,
  formatAudioClock,
  safeFilenameSlug,
  triggerFetchDownload,
} from './ArtifactDeliverableCard';

export type SupportingModalityFilter = 'all' | 'image' | '3d' | 'video' | 'audio';

export type ClampedVisualLayout = {
  ratio: number;
  fit: 'cover' | 'contain';
};

const MIN_VISUAL_RATIO = 2 / 3;
const MAX_VISUAL_RATIO = 16 / 9;
const EXTREME_MIN_RATIO = 0.5;
const EXTREME_MAX_RATIO = 2.2;
const COLLAPSED_VISUAL_LIMIT = 4;
const COLLAPSED_AUDIO_LIMIT = 3;
const FILTER_BAR_MIN_TOTAL = 7;
const WAVEFORM_BARS = 20;

export function clampSupportingVisualRatio(
  width?: number,
  height?: number,
  kind?: SuperAgentArtifact['kind'],
  transparent?: boolean,
): ClampedVisualLayout {
  const validDims = Boolean(
    typeof width === 'number' && Number.isFinite(width) && width > 0
    && typeof height === 'number' && Number.isFinite(height) && height > 0,
  );
  if (kind === 'asset-3d') {
    if (!validDims) return { ratio: 1, fit: 'contain' };
    const raw = width! / height!;
    return {
      ratio: Math.min(1.5, Math.max(0.75, raw)),
      fit: raw < EXTREME_MIN_RATIO || raw > EXTREME_MAX_RATIO ? 'contain' : 'cover',
    };
  }
  if (!validDims) {
    return {
      ratio: kind === 'asset-video' ? 16 / 9 : 4 / 3,
      fit: transparent ? 'contain' : 'cover',
    };
  }
  const raw = width! / height!;
  const ratio = Math.min(MAX_VISUAL_RATIO, Math.max(MIN_VISUAL_RATIO, raw));
  const isExtreme = raw < EXTREME_MIN_RATIO || raw > EXTREME_MAX_RATIO;
  return {
    ratio,
    fit: transparent || isExtreme ? 'contain' : 'cover',
  };
}

export function distributeBalancedColumns<T>(
  items: readonly T[],
  columnCount: number,
  estimateHeight: (item: T) => number,
): T[][] {
  const cols = Math.max(1, Math.min(columnCount, items.length || 1));
  const buckets: T[][] = Array.from({ length: cols }, () => []);
  const heights = new Array<number>(cols).fill(0);
  for (const item of items) {
    let shortestIdx = 0;
    for (let i = 1; i < cols; i += 1) {
      if (heights[i] < heights[shortestIdx]) shortestIdx = i;
    }
    buckets[shortestIdx].push(item);
    heights[shortestIdx] += Math.max(0.25, estimateHeight(item));
  }
  return buckets;
}

function formatCompactFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCompactTriangles(triangles?: number): string {
  if (typeof triangles !== 'number' || !Number.isFinite(triangles) || triangles <= 0) return '';
  if (triangles < 1000) return `${Math.round(triangles)}`;
  return `${(triangles / 1000).toFixed(triangles >= 100_000 ? 0 : 1)}k`;
}

function downloadExtFor(kind: SuperAgentArtifact['kind']): string {
  if (kind === 'asset-video') return 'mp4';
  if (kind === 'asset-audio') return 'mp3';
  if (kind === 'asset-3d') return 'glb';
  return 'png';
}

function resolveArtifactAudioKind(artifact: SuperAgentArtifact): AudioKind {
  if (artifact.audioKind) return artifact.audioKind;
  return classifyAudioKind(artifact.subtitle, undefined, 'generated');
}

function audioKindLabelKey(kind: AudioKind): string | null {
  if (kind === 'music') return 'BGM';
  if (kind === 'sfx') return 'SFX';
  if (kind === 'speech') return 'Voice';
  return null;
}

function isVisualSupportingAsset(artifact: SuperAgentArtifact): boolean {
  return artifact.kind === 'asset-image' || artifact.kind === 'asset-3d' || artifact.kind === 'asset-video';
}

function modalityOf(artifact: SuperAgentArtifact): Exclude<SupportingModalityFilter, 'all'> {
  if (artifact.kind === 'asset-3d') return '3d';
  if (artifact.kind === 'asset-video') return 'video';
  if (artifact.kind === 'asset-audio') return 'audio';
  return 'image';
}

type VisualAssetCardProps = {
  artifact: SuperAgentArtifact;
  measuredDim?: { width: number; height: number };
  onMeasureDim?: (id: string, width: number, height: number) => void;
  singleLayout?: boolean;
  onPreview: (artifact: SuperAgentArtifact) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

function VisualAssetCard({
  artifact,
  measuredDim,
  onMeasureDim,
  singleLayout = false,
  onPreview,
  onNotify,
  onOpenInAssets,
}: VisualAssetCardProps) {
  const { t } = useI18n();
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const prevPosterRef = useRef<string | undefined>(undefined);

  const is3d = artifact.kind === 'asset-3d';
  const isVideo = artifact.kind === 'asset-video';
  const isImage = artifact.kind === 'asset-image';
  const mediaDownloadUrl = artifact.downloadUrl || (artifact.url ? appendDownloadParam(artifact.url) : undefined);

  const width = artifact.width ?? measuredDim?.width;
  const height = artifact.height ?? measuredDim?.height;
  const { ratio, fit } = clampSupportingVisualRatio(width, height, artifact.kind, artifact.transparent);

  const modelDetail = formatArtifactSubDetail((artifact.subtitle ?? '').trim(), t);
  const sizeLabel = formatCompactFileSize(artifact.sizeBytes);
  const dimsLabel = width && height ? `${Math.round(width)}×${Math.round(height)}` : '';

  const modelMetaText = is3d
    ? [
        sizeLabel,
        artifact.animationCount && artifact.animationCount > 0 ? t('Animated') : '',
      ].filter(Boolean).join(' · ')
    : '';

  const tooltipText = [
    artifact.title,
    dimsLabel,
    is3d ? sizeLabel : '',
    modelDetail,
  ].filter(Boolean).join(' · ');

  const posterSrc = isImage
    ? (!thumbFailed ? artifact.url : undefined)
    : is3d
      ? (!thumbFailed ? artifact.previewUrl : undefined)
      : undefined;

  useLayoutEffect(() => {
    const srcChanged = prevPosterRef.current !== posterSrc;
    prevPosterRef.current = posterSrc;
    if (srcChanged) {
      setThumbFailed(false);
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setImgLoaded(true);
      if (!artifact.width && !artifact.height) {
        onMeasureDim?.(artifact.id, img.naturalWidth, img.naturalHeight);
      }
    } else if (srcChanged) {
      setImgLoaded(false);
    }
  }, [artifact.height, artifact.id, artifact.width, onMeasureDim, posterSrc]);

  const handleDownload = async () => {
    if (!mediaDownloadUrl || downloadBusy) return;
    setDownloadBusy(true);
    try {
      const filename = await triggerFetchDownload(
        mediaDownloadUrl,
        `${safeFilenameSlug(artifact.title, artifact.id)}.${downloadExtFor(artifact.kind)}`,
      );
      onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
    } finally {
      setDownloadBusy(false);
    }
  };

  const singleStyle: CSSProperties | undefined = singleLayout
    ? { maxWidth: ratio >= 1.35 ? '320px' : '216px' }
    : undefined;

  return (
    <div
      className="om-sa-visual-card"
      data-kind={artifact.kind}
      data-single={singleLayout || undefined}
      style={singleStyle}
    >
      <Button
        variant="plain"
        type="button"
        className="om-sa-visual-card-trigger"
        aria-label={`${t('Preview')}: ${artifact.title}`}
        title={tooltipText}
        onClick={() => onPreview(artifact)}
      >
        <div
          className={`om-sa-visual-card-media${is3d ? ' motion-asset-stage' : ''}`}
          data-fit={fit}
          data-transparent={artifact.transparent || undefined}
          style={{ aspectRatio: String(ratio) }}
        >
          {posterSrc ? (
            <>
              {!imgLoaded && <Skeleton className="om-sa-visual-skeleton" />}
              <img
                ref={imgRef}
                className={`om-sa-visual-card-img${artifact.transparent ? ' motion-color-checkerboard' : ''}`}
                src={posterSrc}
                alt={artifact.title}
                loading="lazy"
                decoding="async"
                data-loaded={imgLoaded || undefined}
                onLoad={event => {
                  setImgLoaded(true);
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  if (!artifact.width && !artifact.height && naturalWidth > 0 && naturalHeight > 0) {
                    onMeasureDim?.(artifact.id, naturalWidth, naturalHeight);
                  }
                }}
                onError={() => {
                  setThumbFailed(true);
                  setImgLoaded(true);
                }}
              />
            </>
          ) : isVideo && artifact.url ? (
            <>
              <div className="om-sa-visual-video-frame">
                <VideoFrameThumbnail src={artifact.url} fallbackLabel={t('Video')} />
              </div>
              <span className="om-sa-visual-video-play" aria-hidden="true">
                <RemixIcon name="play-fill" size={16} />
              </span>
              {typeof artifact.durationSec === 'number' && artifact.durationSec > 0 && (
                <span className="om-sa-visual-duration-badge">
                  {formatAudioClock(artifact.durationSec)}
                </span>
              )}
            </>
          ) : is3d ? (
            <div className="om-sa-visual-3d-stage" aria-hidden="true">
              <span className="om-sa-visual-3d-grid" />
              <span className="om-sa-visual-3d-emblem">
                <RemixIcon name="box-3-line" size={26} />
              </span>
            </div>
          ) : (
            <div className="om-sa-visual-fallback" aria-hidden="true">
              <RemixIcon name={isVideo ? 'film-line' : 'image-line'} size={22} />
            </div>
          )}

          {is3d && (
            <span className="om-sa-visual-3d-badge" aria-hidden="true">
              <RemixIcon name="box-3-line" size={11} />
              <span>3D</span>
            </span>
          )}
        </div>

        <div className="om-sa-visual-card-foot">
          <strong className="om-sa-visual-card-title">{artifact.title}</strong>
          {modelMetaText && <small className="om-sa-visual-card-meta">{modelMetaText}</small>}
        </div>
      </Button>

      {(mediaDownloadUrl || (artifact.assetId && onOpenInAssets)) && (
        <div className="om-sa-visual-card-actions" role="group" aria-label={t('Artifact actions')}>
          {mediaDownloadUrl && (
            <IconButton
              variant="ghost"
              className="om-sa-visual-action-btn"
              aria-label={t('Download')}
              title={t('Download')}
              disabled={downloadBusy}
              onClick={() => void handleDownload()}
              icon={
                <RemixIcon
                  name={downloadBusy ? 'loader-4-line' : 'download-2-line'}
                  size={13}
                  className={downloadBusy ? 'om-sa-deliverable-spin' : undefined}
                />
              }
            />
          )}
          {artifact.assetId && onOpenInAssets && (
            <IconButton
              variant="ghost"
              className="om-sa-visual-action-btn"
              aria-label={t('Open in Assets')}
              title={t('Open in Assets')}
              onClick={() => onOpenInAssets(artifact.assetId!, artifact.versionId)}
              icon={<RemixIcon name="folder-open-line" size={13} />}
            />
          )}
        </div>
      )}
    </div>
  );
}

type AudioAssetRowProps = {
  artifact: SuperAgentArtifact;
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

function AudioAssetRow({
  artifact,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
}: AudioAssetRowProps) {
  const { t } = useI18n();
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(artifact.durationSec ?? 0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const mediaDownloadUrl = artifact.downloadUrl || (artifact.url ? appendDownloadParam(artifact.url) : undefined);
  const audioKind = resolveArtifactAudioKind(artifact);
  const kindKey = audioKindLabelKey(audioKind);
  const modelDetail = formatArtifactSubDetail((artifact.subtitle ?? '').trim(), t);
  const tooltipText = [artifact.title, kindKey ? t(kindKey) : '', modelDetail].filter(Boolean).join(' · ');

  const waveformBars = useMemo(() => {
    if (artifact.waveform?.length) {
      return resampleWaveform(artifact.waveform, WAVEFORM_BARS);
    }
    return deterministicWaveform(artifact.id, WAVEFORM_BARS);
  }, [artifact.id, artifact.waveform]);

  useEffect(() => {
    if (typeof artifact.durationSec === 'number' && artifact.durationSec > 0) {
      setAudioDuration(prev => (prev > 0 ? prev : artifact.durationSec!));
    }
  }, [artifact.durationSec]);

  useEffect(() => {
    const el = audioRef.current;
    const onOtherPlay = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      const target = audioRef.current ?? el;
      if (detail !== artifact.id && target && !target.paused) {
        target.pause();
      }
    };
    window.addEventListener(INLINE_AUDIO_EVENT, onOtherPlay);
    return () => {
      window.removeEventListener(INLINE_AUDIO_EVENT, onOtherPlay);
      (audioRef.current ?? el)?.pause();
    };
  }, [artifact.id]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !artifact.url) {
      onOpenArtifactId(artifact.id);
      return;
    }
    if (!el.paused) {
      el.pause();
      return;
    }
    window.dispatchEvent(new CustomEvent<string>(INLINE_AUDIO_EVENT, { detail: artifact.id }));
    try {
      await el.play();
    } catch {
      onOpenArtifactId(artifact.id);
    }
  };

  const handleSeek = (event: MouseEvent<HTMLButtonElement>) => {
    const el = audioRef.current;
    if (!el || !artifact.url) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const frac = rect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : audioDuration;
    if (dur > 0) {
      el.currentTime = frac * dur;
      setAudioTime(frac * dur);
    }
    if (el.paused) {
      window.dispatchEvent(new CustomEvent<string>(INLINE_AUDIO_EVENT, { detail: artifact.id }));
      void el.play().catch(() => {});
    }
  };

  const handleDownload = async () => {
    if (!mediaDownloadUrl || downloadBusy) return;
    setDownloadBusy(true);
    try {
      const filename = await triggerFetchDownload(
        mediaDownloadUrl,
        `${safeFilenameSlug(artifact.title, artifact.id)}.mp3`,
      );
      onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
    } finally {
      setDownloadBusy(false);
    }
  };

  const effectiveDuration = audioDuration > 0 ? audioDuration : (artifact.durationSec ?? 0);
  const progressFrac = effectiveDuration > 0 ? Math.min(1, Math.max(0, audioTime / effectiveDuration)) : 0;
  const isActiveProgress = audioPlaying || audioTime > 0;
  const timeText = isActiveProgress
    ? (effectiveDuration > 0
      ? `${formatAudioClock(audioTime)} / ${formatAudioClock(effectiveDuration)}`
      : formatAudioClock(audioTime))
    : effectiveDuration > 0
      ? formatAudioClock(effectiveDuration)
      : '';

  return (
    <div
      className="om-sa-audio-row"
      data-kind="asset-audio"
      data-audio-kind={audioKind}
      data-playing={audioPlaying || undefined}
    >
      {artifact.url && (
        <audio
          ref={audioRef}
          src={artifact.url}
          preload="none"
          onPlay={() => setAudioPlaying(true)}
          onPause={() => setAudioPlaying(false)}
          onEnded={() => {
            setAudioPlaying(false);
            setAudioTime(0);
          }}
          onLoadedMetadata={event => {
            const dur = event.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) setAudioDuration(dur);
          }}
          onTimeUpdate={event => {
            setAudioTime(event.currentTarget.currentTime);
            const dur = event.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) setAudioDuration(dur);
          }}
        />
      )}

      <Button
        variant="plain"
        type="button"
        className="om-sa-audio-play-btn"
        aria-label={audioPlaying ? `${t('Pause')}: ${artifact.title}` : `${t('Play')}: ${artifact.title}`}
        aria-pressed={audioPlaying}
        onClick={() => void togglePlay()}
      >
        <RemixIcon
          name={audioPlaying ? 'pause-fill' : 'play-fill'}
          size={13}
          className={!audioPlaying ? 'om-sa-audio-play-glyph' : undefined}
        />
      </Button>

      <Button
        variant="plain"
        type="button"
        className="om-sa-audio-main"
        title={tooltipText}
        onClick={() => void togglePlay()}
      >
        <strong className="om-sa-audio-title">{artifact.title}</strong>
        {kindKey && <span className="om-sa-audio-kind">{t(kindKey)}</span>}
      </Button>

      <Button
        variant="plain"
        type="button"
        className="om-sa-audio-wave-btn"
        aria-label={t('Seek audio')}
        onClick={handleSeek}
      >
        <svg viewBox="0 0 60 18" width="54" height="18" aria-hidden="true">
          {waveformBars.map((level, index) => {
            const barH = Math.max(3, Math.round((level / 100) * 16));
            const y = Math.round((18 - barH) / 2);
            const x = index * 3;
            const played = isActiveProgress && (index + 0.5) / waveformBars.length <= progressFrac;
            return (
              <rect
                key={index}
                x={x}
                y={y}
                width={2}
                height={barH}
                rx={1}
                className={played ? 'om-sa-audio-bar-played' : 'om-sa-audio-bar-rest'}
              />
            );
          })}
        </svg>
      </Button>

      {timeText && <span className="om-sa-audio-time">{timeText}</span>}

      {(mediaDownloadUrl || (artifact.assetId && onOpenInAssets)) && (
        <div className="om-sa-audio-actions" role="group" aria-label={t('Artifact actions')}>
          {mediaDownloadUrl && (
            <IconButton
              variant="ghost"
              className="om-sa-audio-icon-btn"
              aria-label={t('Download')}
              title={t('Download')}
              disabled={downloadBusy}
              onClick={() => void handleDownload()}
              icon={
                <RemixIcon
                  name={downloadBusy ? 'loader-4-line' : 'download-2-line'}
                  size={13}
                  className={downloadBusy ? 'om-sa-deliverable-spin' : undefined}
                />
              }
            />
          )}
          {artifact.assetId && onOpenInAssets && (
            <IconButton
              variant="ghost"
              className="om-sa-audio-icon-btn"
              aria-label={t('Open in Assets')}
              title={t('Open in Assets')}
              onClick={() => onOpenInAssets(artifact.assetId!, artifact.versionId)}
              icon={<RemixIcon name="folder-open-line" size={13} />}
            />
          )}
        </div>
      )}
    </div>
  );
}

type SupportingAssetLightboxProps = {
  artifact: SuperAgentArtifact | null;
  siblings: SuperAgentArtifact[];
  measuredDims: Record<string, { width: number; height: number }>;
  onSelectSibling: (artifactId: string) => void;
  onClose: () => void;
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

function SupportingAssetLightbox({
  artifact,
  siblings,
  measuredDims,
  onSelectSibling,
  onClose,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
}: SupportingAssetLightboxProps) {
  const { t } = useI18n();
  const [downloadBusy, setDownloadBusy] = useState(false);

  const currentIdx = artifact ? siblings.findIndex(item => item.id === artifact.id) : -1;
  const hasNav = siblings.length > 1 && currentIdx >= 0;

  const goPrev = useCallback(() => {
    if (!hasNav) return;
    const prevIdx = (currentIdx - 1 + siblings.length) % siblings.length;
    onSelectSibling(siblings[prevIdx].id);
  }, [currentIdx, hasNav, onSelectSibling, siblings]);

  const goNext = useCallback(() => {
    if (!hasNav) return;
    const nextIdx = (currentIdx + 1) % siblings.length;
    onSelectSibling(siblings[nextIdx].id);
  }, [currentIdx, hasNav, onSelectSibling, siblings]);

  useEffect(() => {
    if (!artifact || !hasNav) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [artifact, goNext, goPrev, hasNav]);

  if (!artifact) return null;

  const mediaDownloadUrl = artifact.downloadUrl || (artifact.url ? appendDownloadParam(artifact.url) : undefined);
  const measured = measuredDims[artifact.id];
  const width = artifact.width ?? measured?.width;
  const height = artifact.height ?? measured?.height;
  const modelDetail = formatArtifactSubDetail((artifact.subtitle ?? '').trim(), t);
  const sizeLabel = formatCompactFileSize(artifact.sizeBytes);
  const trisLabel = formatCompactTriangles(artifact.triangleCount);

  const subtitleParts: string[] = [];
  if (artifact.kind === 'asset-3d') {
    subtitleParts.push('GLB');
    if (sizeLabel) subtitleParts.push(sizeLabel);
    if (trisLabel) subtitleParts.push(t('{count} tris', { count: trisLabel }));
    if (artifact.animationCount && artifact.animationCount > 0) {
      subtitleParts.push(t('{count} animations', { count: artifact.animationCount }));
    }
    if (modelDetail && modelDetail.toLowerCase() !== '3d') subtitleParts.push(modelDetail);
  } else {
    if (width && height) subtitleParts.push(`${Math.round(width)} × ${Math.round(height)}`);
    if (artifact.kind === 'asset-video' && artifact.durationSec && artifact.durationSec > 0) {
      subtitleParts.push(formatAudioClock(artifact.durationSec));
    }
    if (modelDetail) subtitleParts.push(modelDetail);
  }
  const subtitleText = subtitleParts.join(' · ');

  const handleDownload = async () => {
    if (!mediaDownloadUrl || downloadBusy) return;
    setDownloadBusy(true);
    try {
      const filename = await triggerFetchDownload(
        mediaDownloadUrl,
        `${safeFilenameSlug(artifact.title, artifact.id)}.${downloadExtFor(artifact.kind)}`,
      );
      onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
    } finally {
      setDownloadBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="om-sa-lightbox-backdrop" />
        <Dialog.Popup
          className="om-sa-lightbox-popup"
          data-kind={artifact.kind}
          aria-label={artifact.title}
          initialFocus={false}
        >
          <div className="om-sa-lightbox-head">
            <div className="om-sa-lightbox-title">
              <div className="om-sa-lightbox-title-row">
                <Dialog.Title className="om-sa-lightbox-heading">{artifact.title}</Dialog.Title>
                {hasNav && (
                  <span className="om-sa-lightbox-counter">
                    {currentIdx + 1} / {siblings.length}
                  </span>
                )}
              </div>
              {subtitleText && <span className="om-sa-lightbox-sub">{subtitleText}</span>}
            </div>
            <div className="om-sa-lightbox-actions">
              {hasNav && (
                <div className="om-sa-lightbox-nav" role="group" aria-label={t('Navigate assets')}>
                  <IconButton
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Previous asset')}
                    title={t('Previous asset')}
                    onClick={goPrev}
                    icon={<RemixIcon name="arrow-left-line" size={15} />}
                  />
                  <IconButton
                    variant="ghost"
                    className="om-sa-supporting-icon-btn"
                    aria-label={t('Next asset')}
                    title={t('Next asset')}
                    onClick={goNext}
                    icon={<RemixIcon name="arrow-right-line" size={15} />}
                  />
                </div>
              )}
              {mediaDownloadUrl && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn"
                  disabled={downloadBusy}
                  onClick={() => void handleDownload()}
                >
                  <RemixIcon
                    name={downloadBusy ? 'loader-4-line' : 'download-2-line'}
                    size={13}
                    className={downloadBusy ? 'om-sa-deliverable-spin' : undefined}
                  />
                  <span>{t('Download')}</span>
                </Button>
              )}
              {artifact.assetId && onOpenInAssets && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn"
                  onClick={() => {
                    onClose();
                    onOpenInAssets(artifact.assetId!, artifact.versionId);
                  }}
                >
                  <RemixIcon name="folder-open-line" size={13} />
                  <span>{t('Open in Assets')}</span>
                </Button>
              )}
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-btn"
                onClick={() => {
                  onClose();
                  onOpenArtifactId(artifact.id);
                }}
              >
                <RemixIcon name="external-link-line" size={13} />
                <span>{t('Open in Viewer')}</span>
              </Button>
              <IconButton
                variant="ghost"
                className="om-sa-supporting-icon-btn"
                aria-label={t('Close preview')}
                title={t('Close preview')}
                onClick={onClose}
                icon={<RemixIcon name="close-line" size={16} />}
              />
            </div>
          </div>

          <div
            className={`om-sa-lightbox-stage${artifact.kind === 'asset-3d' ? ' om-sa-lightbox-stage--3d' : ''}`}
          >
            {artifact.kind === 'asset-3d' && artifact.url ? (
              <ModelAssetPreview
                src={artifact.url}
                title={artifact.title}
                animation={artifact.animation}
                active
              />
            ) : artifact.kind === 'asset-video' && artifact.url ? (
              <video
                key={artifact.id}
                className="om-sa-lightbox-video"
                src={artifact.url}
                controls
                autoPlay
                playsInline
              />
            ) : (
              <img
                key={artifact.id}
                className={`om-sa-lightbox-img${artifact.transparent ? ' motion-color-checkerboard' : ''}`}
                src={artifact.url}
                alt={artifact.title}
              />
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export type SupportingAssetsSectionProps = {
  assets: SuperAgentArtifact[];
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
};

/**
 * Tiered supporting-assets gallery below a primary project deliverable:
 * visual assets (images, 3D models, videos) render in a balanced proportional
 * gallery while audio tracks render as compact inline waveform rows. Large
 * batches collapse cleanly at rest (zero scroll hijacking) and unlock a bounded,
 * sticky-header scroll container only when explicitly expanded or filtered.
 */
export function SupportingAssetsSection({
  assets,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
}: SupportingAssetsSectionProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [activeFilter, setActiveFilter] = useState<SupportingModalityFilter>('all');
  const [lightboxAssetId, setLightboxAssetId] = useState<string | null>(null);
  const [measuredDims, setMeasuredDims] = useState<Record<string, { width: number; height: number }>>({});
  const [columnCount, setColumnCount] = useState(2);
  const [scrolling, setScrolling] = useState(false);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const galleryHostRef = useRef<HTMLDivElement | null>(null);
  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const scrollIdleTimerRef = useRef<number | null>(null);

  const counts = useMemo(() => {
    let image = 0;
    let model3d = 0;
    let video = 0;
    let audio = 0;
    for (const asset of assets) {
      const m = modalityOf(asset);
      if (m === 'image') image += 1;
      else if (m === '3d') model3d += 1;
      else if (m === 'video') video += 1;
      else audio += 1;
    }
    return { image, '3d': model3d, video, audio };
  }, [assets]);

  const filterTabs = useMemo(() => {
    const nonEmpty: Array<{ id: Exclude<SupportingModalityFilter, 'all'>; label: string; count: number }> = [];
    if (counts.image > 0) nonEmpty.push({ id: 'image', label: t('Images'), count: counts.image });
    if (counts['3d'] > 0) nonEmpty.push({ id: '3d', label: '3D', count: counts['3d'] });
    if (counts.video > 0) nonEmpty.push({ id: 'video', label: t('Videos'), count: counts.video });
    if (counts.audio > 0) nonEmpty.push({ id: 'audio', label: t('Audio'), count: counts.audio });
    return nonEmpty;
  }, [counts, t]);

  const showFilterBar = assets.length >= FILTER_BAR_MIN_TOTAL && filterTabs.length >= 2;

  useEffect(() => {
    if (activeFilter !== 'all' && !filterTabs.some(tab => tab.id === activeFilter)) {
      setActiveFilter('all');
    }
  }, [activeFilter, filterTabs]);

  const allVisual = useMemo(() => assets.filter(isVisualSupportingAsset), [assets]);
  const allAudio = useMemo(() => assets.filter(asset => asset.kind === 'asset-audio'), [assets]);

  const audioPreviewLimit = allVisual.length >= COLLAPSED_VISUAL_LIMIT ? 2 : COLLAPSED_AUDIO_LIMIT;
  const previewVisualCount = Math.min(allVisual.length, COLLAPSED_VISUAL_LIMIT);
  const previewAudioCount = Math.min(allAudio.length, allVisual.length === 0 ? 4 : audioPreviewLimit);
  const hiddenCount = (allVisual.length - previewVisualCount) + (allAudio.length - previewAudioCount);
  const canCollapse = hiddenCount >= 2;

  const isFiltered = activeFilter !== 'all';
  const filteredAssets = useMemo(
    () => (isFiltered ? assets.filter(asset => modalityOf(asset) === activeFilter) : assets),
    [activeFilter, assets, isFiltered],
  );

  const visibleVisual = useMemo(() => {
    if (isFiltered) return filteredAssets.filter(isVisualSupportingAsset);
    return !canCollapse || expanded ? allVisual : allVisual.slice(0, previewVisualCount);
  }, [allVisual, canCollapse, expanded, filteredAssets, isFiltered, previewVisualCount]);

  const visibleAudio = useMemo(() => {
    if (isFiltered) return filteredAssets.filter(asset => asset.kind === 'asset-audio');
    return !canCollapse || expanded ? allAudio : allAudio.slice(0, previewAudioCount);
  }, [allAudio, canCollapse, expanded, filteredAssets, isFiltered, previewAudioCount]);

  const isScrollableMode = (expanded && canCollapse) || (isFiltered && filteredAssets.length > 6);

  useEffect(() => {
    const el = galleryHostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const syncCols = () => {
      const w = el.clientWidth;
      if (w >= 480) setColumnCount(3);
      else setColumnCount(2);
    };
    syncCols();
    const observer = new ResizeObserver(syncCols);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visibleVisual.length]);

  const updateScrollIndicators = useCallback(() => {
    const el = scrollBoxRef.current;
    if (!el || !isScrollableMode) {
      setHasMoreBelow(false);
      return;
    }
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    setHasMoreBelow(remaining > 8);
  }, [isScrollableMode]);

  useEffect(() => {
    updateScrollIndicators();
    const el = scrollBoxRef.current;
    if (!el || !isScrollableMode || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateScrollIndicators);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isScrollableMode, updateScrollIndicators, visibleVisual.length, visibleAudio.length, activeFilter]);

  useEffect(() => () => {
    if (scrollIdleTimerRef.current !== null) window.clearTimeout(scrollIdleTimerRef.current);
  }, []);

  const handleScroll = () => {
    updateScrollIndicators();
    setScrolling(true);
    if (scrollIdleTimerRef.current !== null) window.clearTimeout(scrollIdleTimerRef.current);
    scrollIdleTimerRef.current = window.setTimeout(() => setScrolling(false), 900);
  };

  const handleMeasureDim = useCallback((id: string, width: number, height: number) => {
    setMeasuredDims(prev => {
      const existing = prev[id];
      if (existing && existing.width === width && existing.height === height) return prev;
      return { ...prev, [id]: { width, height } };
    });
  }, []);

  const handlePreviewVisual = useCallback((artifact: SuperAgentArtifact) => {
    if (artifact.url) {
      setLightboxAssetId(artifact.id);
      return;
    }
    onOpenArtifactId(artifact.id);
  }, [onOpenArtifactId]);

  const visualColumns = useMemo(() => {
    if (visibleVisual.length <= 1) return [visibleVisual];
    const targetCols = Math.min(columnCount, visibleVisual.length);
    return distributeBalancedColumns(visibleVisual, targetCols, asset => {
      const measured = measuredDims[asset.id];
      const { ratio } = clampSupportingVisualRatio(
        asset.width ?? measured?.width,
        asset.height ?? measured?.height,
        asset.kind,
        asset.transparent,
      );
      return (1 / ratio) + 0.28;
    });
  }, [columnCount, measuredDims, visibleVisual]);

  const lightboxAsset = useMemo(
    () => (lightboxAssetId ? assets.find(item => item.id === lightboxAssetId) ?? null : null),
    [assets, lightboxAssetId],
  );

  const lightboxSiblings = useMemo(() => {
    if (!lightboxAsset) return [];
    return assets.filter(item => item.kind === lightboxAsset.kind && Boolean(item.url));
  }, [assets, lightboxAsset]);

  if (!assets.length) return null;

  return (
    <div
      className="om-sa-supporting-assets"
      role="region"
      aria-label={t('Supporting assets ({count})', { count: assets.length })}
    >
      <div
        ref={scrollBoxRef}
        className="om-sa-supporting-viewport"
        data-scroll-box={isScrollableMode ? 'true' : undefined}
        data-scrolling={scrolling ? 'true' : undefined}
        onScroll={isScrollableMode ? handleScroll : undefined}
      >
        <div
          className="om-sa-supporting-head"
          data-sticky={isScrollableMode ? 'true' : undefined}
        >
          <div className="om-sa-supporting-head-row">
            <span className="om-sa-supporting-title">
              {t('Supporting assets ({count})', { count: assets.length })}
            </span>
            {canCollapse && (expanded || isFiltered) && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-supporting-collapse-btn"
                onClick={() => {
                  setExpanded(false);
                  setActiveFilter('all');
                }}
              >
                <span>{t('Collapse')}</span>
                <RemixIcon name="arrow-down-s-line" size={13} className="om-sa-chevron-up" />
              </Button>
            )}
          </div>

          {showFilterBar && (
            <div className="om-sa-supporting-filters" role="tablist" aria-label={t('Filter supporting assets')}>
              <Button
                variant="plain"
                type="button"
                role="tab"
                aria-selected={activeFilter === 'all'}
                className="om-sa-supporting-filter-pill"
                data-active={activeFilter === 'all' || undefined}
                onClick={() => setActiveFilter('all')}
              >
                <span>{t('All')}</span>
              </Button>
              {filterTabs.map(tab => (
                <Button
                  key={tab.id}
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === tab.id}
                  className="om-sa-supporting-filter-pill"
                  data-active={activeFilter === tab.id || undefined}
                  onClick={() => {
                    setActiveFilter(tab.id);
                    setExpanded(true);
                  }}
                >
                  <span>{tab.label}</span>
                  <span className="om-sa-supporting-filter-count">{tab.count}</span>
                </Button>
              ))}
            </div>
          )}
        </div>

        <div className="om-sa-supporting-body">
          {visibleVisual.length > 0 && (
            <div
              ref={galleryHostRef}
              className="om-sa-visual-gallery"
              data-columns={visibleVisual.length === 1 ? 1 : visualColumns.length}
              data-single={visibleVisual.length === 1 || undefined}
            >
              {visualColumns.map((colItems, colIdx) => (
                <div key={colIdx} className="om-sa-visual-col">
                  {colItems.map(asset => (
                    <VisualAssetCard
                      key={asset.id}
                      artifact={asset}
                      measuredDim={measuredDims[asset.id]}
                      onMeasureDim={handleMeasureDim}
                      singleLayout={visibleVisual.length === 1}
                      onPreview={handlePreviewVisual}
                      onNotify={onNotify}
                      onOpenInAssets={onOpenInAssets}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}

          {visibleAudio.length > 0 && (
            <div className="om-sa-audio-list">
              {visibleAudio.map(asset => (
                <AudioAssetRow
                  key={asset.id}
                  artifact={asset}
                  onOpenArtifactId={onOpenArtifactId}
                  onNotify={onNotify}
                  onOpenInAssets={onOpenInAssets}
                />
              ))}
            </div>
          )}
        </div>

        {isScrollableMode && hasMoreBelow && (
          <div className="om-sa-supporting-fade" aria-hidden="true" />
        )}
      </div>

      {canCollapse && !expanded && !isFiltered && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-supporting-expand-btn"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
        >
          <span>{t('Show {count} more assets', { count: hiddenCount })}</span>
          <RemixIcon name="arrow-down-s-line" size={14} />
        </Button>
      )}

      <SupportingAssetLightbox
        artifact={lightboxAsset}
        siblings={lightboxSiblings}
        measuredDims={measuredDims}
        onSelectSibling={setLightboxAssetId}
        onClose={() => setLightboxAssetId(null)}
        onOpenArtifactId={onOpenArtifactId}
        onNotify={onNotify}
        onOpenInAssets={onOpenInAssets}
      />
    </div>
  );
}
