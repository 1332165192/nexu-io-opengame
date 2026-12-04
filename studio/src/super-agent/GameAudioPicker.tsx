// Built-in WebAudio sound pack picker & custom BGM upload for every quick-remix game template.
// Swaps SFX timbre/scale and ambient BGM live via `og-audio` without reloading the game frame.
import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import {
  GAME_AUDIO_PACKS,
  ORIGINAL_SOUND_ID,
  normalizeSoundId,
  recommendedSoundPackForSkin,
  type BuiltInSoundPackId,
} from '../../../shared/game-audio-packs';
import { audioPreviewUrl, type GameSkinSelection } from '../motion/game/gameSkins';
import {
  CUSTOM_BGM_PREVIEW_ID,
  getActiveAudioPreviewId,
  playAudioPackPreview,
  playBgmPreview,
  readAudioFileAsDataUrl,
  stopAudioPreview,
  subscribeAudioPreview,
  type ReadAudioError,
} from '../motion/game/gameAudioPreview';

export function GameAudioPicker({
  gameId,
  selection,
  onChange,
}: {
  gameId: string;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
}) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [auditioning, setAuditioning] = useState<string | null>(() => getActiveAudioPreviewId());
  const [uploadError, setUploadError] = useState<ReadAudioError | null>(null);

  useEffect(() => subscribeAudioPreview(setAuditioning), []);
  useEffect(() => () => stopAudioPreview(), []);
  useEffect(() => {
    stopAudioPreview();
    setUploadError(null);
  }, [gameId]);

  const activeSoundId = normalizeSoundId(selection.soundId);
  const hasCustomBgm = Boolean(selection.bgm);
  const hasActiveAudio = activeSoundId !== ORIGINAL_SOUND_ID || hasCustomBgm;
  const bgmEnabled = selection.soundBgm !== false;
  const recommended = recommendedSoundPackForSkin(selection.skinId);
  const showRecommendation = Boolean(recommended && recommended.id !== activeSoundId);

  const pickSound = (nextId: BuiltInSoundPackId) => {
    if (nextId === activeSoundId) return;
    setUploadError(null);
    const next: GameSkinSelection = { ...selection };
    if (nextId === ORIGINAL_SOUND_ID) {
      delete next.soundId;
      if (!next.bgm) delete next.soundBgm;
    } else {
      next.soundId = nextId;
    }
    onChange(next);
  };

  const toggleBgm = () => {
    onChange({
      ...selection,
      soundBgm: !bgmEnabled,
    });
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    try {
      const { dataUrl, name } = await readAudioFileAsDataUrl(file);
      onChange({
        ...selection,
        bgm: dataUrl,
        bgmName: name,
        soundBgm: true,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'failed';
      setUploadError(code === 'too_large' || code === 'unsupported' ? code : 'failed');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const clearCustomBgm = () => {
    if (auditioning === CUSTOM_BGM_PREVIEW_ID) stopAudioPreview();
    setUploadError(null);
    const next: GameSkinSelection = { ...selection };
    delete next.bgm;
    delete next.bgmName;
    if (!next.soundId || next.soundId === ORIGINAL_SOUND_ID) delete next.soundBgm;
    onChange(next);
  };

  const errorText = uploadError === 'too_large'
    ? t('Audio file must be 3 MB or smaller.')
    : uploadError === 'unsupported'
      ? t('Please choose an MP3, WAV, OGG, M4A, or WebM file.')
      : uploadError
        ? t('Could not read that audio file. Try another one.')
        : '';

  return (
    <section className="om-remix-section" data-testid="remix-audio">
      <header>
        <RemixIcon name="music-2-line" size={15} />
        <strong>{t('Pick a sound pack')}</strong>
        {hasActiveAudio && (
          <Button
            variant="plain"
            type="button"
            className="om-remix-audio-bgm-toggle"
            data-active={bgmEnabled || undefined}
            data-testid="remix-audio-bgm-toggle"
            aria-pressed={bgmEnabled}
            title={t(bgmEnabled ? 'Mute remix BGM (keep SFX)' : 'Enable remix BGM')}
            onClick={toggleBgm}
          >
            <RemixIcon name={bgmEnabled ? 'volume-up-line' : 'volume-mute-line'} size={12} />
            <span>{t(bgmEnabled ? 'BGM on' : 'SFX only')}</span>
          </Button>
        )}
      </header>
      <p className="om-remix-hint">{t('Swaps sound effects & ambient BGM live without restarting. Tap play to audition.')}</p>

      {showRecommendation && recommended && (
        <div className="om-remix-audio-rec" data-testid="remix-audio-rec">
          <span>
            <RemixIcon name="sparkling-line" size={13} />
            <span>{t('Recommended match: {pack}', { pack: t(recommended.name) })}</span>
          </span>
          <Button
            variant="plain"
            type="button"
            className="om-remix-audio-rec-btn"
            data-testid="remix-audio-rec-apply"
            onClick={() => pickSound(recommended.id)}
          >
            {t('Apply')}
          </Button>
        </div>
      )}

      <div className="om-remix-audio-grid" role="radiogroup" aria-label={t('Pick a sound pack')}>
        {GAME_AUDIO_PACKS.map(pack => {
          const active = activeSoundId === pack.id;
          const playing = auditioning === pack.id;
          return (
            <div
              key={pack.id}
              className="om-remix-audio-card"
              data-sound={pack.id}
              data-active={active || undefined}
            >
              <Button
                variant="plain"
                type="button"
                role="radio"
                aria-checked={active}
                className="om-remix-audio-select"
                data-testid={`remix-sound-${pack.id}`}
                onClick={() => pickSound(pack.id)}
              >
                <span className="om-remix-audio-name">{t(pack.name)}</span>
                <small className="om-remix-audio-sub">{t(pack.subtitle)}</small>
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-remix-audio-play"
                data-playing={playing || undefined}
                data-testid={`remix-sound-play-${pack.id}`}
                aria-label={t(playing ? 'Stop preview' : 'Preview {pack}', { pack: t(pack.name) })}
                title={t(playing ? 'Stop preview' : 'Preview {pack}', { pack: t(pack.name) })}
                onClick={() => playAudioPackPreview(pack.id)}
              >
                <RemixIcon name={playing ? 'stop-fill' : 'play-fill'} size={12} />
              </Button>
            </div>
          );
        })}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/aac,audio/webm,.mp3,.wav,.ogg,.m4a,.webm"
        className="om-remix-sr"
        data-testid="remix-bgm-input"
        onChange={event => void handleFileChange(event.target.files?.[0])}
      />

      {hasCustomBgm && selection.bgm ? (
        <div className="om-remix-audio-bgm-chip" data-testid="remix-bgm-active">
          <RemixIcon name="music-2-line" size={13} />
          <span className="om-remix-audio-bgm-name" title={selection.bgmName || t('Custom BGM')}>
            {selection.bgmName || t('Custom BGM')}
          </span>
          <Button
            variant="plain"
            type="button"
            className="om-remix-audio-chip-btn"
            data-playing={auditioning === CUSTOM_BGM_PREVIEW_ID || undefined}
            data-testid="remix-bgm-play"
            aria-label={t(auditioning === CUSTOM_BGM_PREVIEW_ID ? 'Stop preview' : 'Preview custom BGM')}
            title={t(auditioning === CUSTOM_BGM_PREVIEW_ID ? 'Stop preview' : 'Preview custom BGM')}
            onClick={() => playBgmPreview(audioPreviewUrl(gameId, selection.bgm!))}
          >
            <RemixIcon name={auditioning === CUSTOM_BGM_PREVIEW_ID ? 'stop-fill' : 'play-fill'} size={12} />
          </Button>
          <Button
            variant="plain"
            type="button"
            className="om-remix-audio-chip-btn"
            data-testid="remix-bgm-replace"
            aria-label={t('Replace BGM')}
            title={t('Replace BGM')}
            onClick={() => fileRef.current?.click()}
          >
            <RemixIcon name="upload-2-line" size={12} />
          </Button>
          <Button
            variant="plain"
            type="button"
            className="om-remix-audio-chip-btn"
            data-testid="remix-bgm-clear"
            aria-label={t('Remove custom BGM')}
            title={t('Remove custom BGM')}
            onClick={clearCustomBgm}
          >
            <RemixIcon name="close-line" size={12} />
          </Button>
        </div>
      ) : (
        <Button
          variant="plain"
          type="button"
          className="om-remix-audio-upload"
          data-testid="remix-bgm-upload"
          onClick={() => fileRef.current?.click()}
        >
          <RemixIcon name="upload-2-line" size={13} />
          <span>{t('Upload custom BGM')}</span>
          <small>≤ 3 MB</small>
        </Button>
      )}

      {errorText && (
        <p className="om-remix-notice" data-tone="error" role="alert" data-testid="remix-bgm-error">
          {errorText}
        </p>
      )}
    </section>
  );
}
