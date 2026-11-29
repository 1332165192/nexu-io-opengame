import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { Slider } from 'open-design-ui/slider';
import type { GameCard } from '../../../../shared/game-contract';
import { MenuPanel } from '../../components/ui/MenuPanel';
import { Popover } from '../../components/ui/Popover';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  clampVolume,
  postGameAudioState,
  readGameAudioPref,
  writeGameAudioPref,
  type GameAudioPref,
} from './gameAudioPref';
import { gameApi, genreLabels, isTopEarningGame, TOP_EARNING_TAG } from './gameCatalog';
import {
  computeSeededLikeBaseline,
  formatFeedLikeCount,
  type FeedTransitionDirection,
} from './gameFeedEngine';
import {
  reactionToApiValue,
  resolveEffectiveGameReaction,
  toggleGameReaction,
  type GameReactionValue,
} from './gameReactions';
import './gameFeedStage.css';

const WHEEL_SWITCH_COOLDOWN_MS = 550;
const SWIPE_THRESHOLD_PX = 42;
const LIKE_BURST_DURATION_MS = 760;
const NEXT_TIP_SEEN_KEY = 'om.game-feed.next-tip.v1';
const LIKE_NUDGE_COUNT_KEY = 'om.game-feed.like-nudge.v1';

type LikeBurstParticle = {
  dx: string;
  dy: string;
  rot: string;
  delay: string;
  size: number;
  tone: 'danger' | 'warning' | 'accent';
};

const LIKE_BURST_PARTICLES: readonly LikeBurstParticle[] = [
  { dx: '-28px', dy: '-54px', rot: '-18deg', delay: '0ms', size: 15, tone: 'danger' },
  { dx: '-10px', dy: '-66px', rot: '12deg', delay: '45ms', size: 13, tone: 'warning' },
  { dx: '-42px', dy: '-38px', rot: '-26deg', delay: '90ms', size: 12, tone: 'accent' },
  { dx: '-20px', dy: '-44px', rot: '10deg', delay: '130ms', size: 11, tone: 'danger' },
];

function renderLikeBurstLayer(burstId: number) {
  return (
    <span
      key={burstId}
      className="om-gf-like-burst-layer"
      data-game-like-burst={burstId}
      aria-hidden="true"
    >
      <span className="om-gf-like-ring" />
      <span className="om-gf-like-plus">+1</span>
      {LIKE_BURST_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="om-gf-like-thumb-particle"
          data-tone={p.tone}
          style={{
            '--om-gf-dx': p.dx,
            '--om-gf-dy': p.dy,
            '--om-gf-rot': p.rot,
            '--om-gf-delay': p.delay,
          } as CSSProperties}
        >
          <RemixIcon name="thumb-up-fill" size={p.size} />
        </span>
      ))}
    </span>
  );
}

function readBoolStorage(key: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeBoolStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, '1');
  } catch {
    /* ignore storage errors */
  }
}

function readSessionCount(key: string): number {
  try {
    if (typeof sessionStorage === 'undefined') return 0;
    const raw = Number(sessionStorage.getItem(key) ?? '0');
    return Number.isFinite(raw) ? raw : 0;
  } catch {
    return 0;
  }
}

function bumpSessionCount(key: string): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(key, String(readSessionCount(key) + 1));
  } catch {
    /* ignore */
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export interface GameFeedStageProps {
  game: GameCard;
  totalPoolCount: number;
  transitionDirection: FeedTransitionDirection;
  cycledNotice?: boolean;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  canRemix: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onReplay: () => void;
  onRemix?: () => void;
  onShare?: () => void;
  onGameUpdated?: (game: GameCard) => void;
  children: ReactNode;
}

export function GameFeedStage({
  game,
  totalPoolCount,
  transitionDirection,
  cycledNotice = false,
  iframeRef,
  canRemix,
  onPrevious,
  onNext,
  onReplay,
  onRemix,
  onShare,
  onGameUpdated,
  children,
}: GameFeedStageProps) {
  const { t, locale } = useI18n();
  const stageRootRef = useRef<HTMLDivElement>(null);
  const wheelCooldownUntilRef = useRef(0);
  const pointerSwipeRef = useRef<{ id: number; startX: number; startY: number } | null>(null);

  const [audioPref, setAudioPref] = useState<GameAudioPref>(() => readGameAudioPref());
  const [moreOpen, setMoreOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [swipeHint, setSwipeHint] = useState<'next' | 'previous' | null>(null);
  const [likeBurst, setLikeBurst] = useState<{ id: number; surface: 'rail' | 'info' } | null>(null);
  const likeBurstSeqRef = useRef(0);
  const likeBurstTimerRef = useRef<number | null>(null);
  const [showNextTip, setShowNextTip] = useState(() => !readBoolStorage(NEXT_TIP_SEEN_KEY));
  const [showLikeNudge, setShowLikeNudge] = useState(false);

  const [reaction, setReaction] = useState<GameReactionValue>(() =>
    resolveEffectiveGameReaction(game),
  );
  const currentGameIdRef = useRef<string>(game.id);

  const clearLikeBurstTimer = useCallback(() => {
    if (likeBurstTimerRef.current !== null) {
      window.clearTimeout(likeBurstTimerRef.current);
      likeBurstTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearLikeBurstTimer, [clearLikeBurstTimer]);

  useEffect(() => {
    const resolved = resolveEffectiveGameReaction(game);
    setReaction(resolved);
    if (currentGameIdRef.current !== game.id) {
      currentGameIdRef.current = game.id;
      clearLikeBurstTimer();
      setLikeBurst(null);
      setMoreOpen(false);
      setInfoOpen(false);
      setShowLikeNudge(false);
    }
  }, [clearLikeBurstTimer, game.id, game.reaction]);

  // Show gentle Like nudge after 8s if not yet liked (max 2 times per session).
  useEffect(() => {
    if (reaction === 'like') {
      setShowLikeNudge(false);
      return;
    }
    if (readSessionCount(LIKE_NUDGE_COUNT_KEY) >= 2) return;
    const timer = window.setTimeout(() => {
      if (readSessionCount(LIKE_NUDGE_COUNT_KEY) >= 2) return;
      bumpSessionCount(LIKE_NUDGE_COUNT_KEY);
      setShowLikeNudge(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [game.id, reaction]);

  // Sync Web Audio / media volume & mute state with embedded iframe bridge.
  useEffect(() => {
    postGameAudioState(iframeRef.current, audioPref);
  }, [audioPref, game.id, iframeRef]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'vela:game-audio-ready') {
        postGameAudioState(iframeRef.current, audioPref);
      }
    };
    window.addEventListener('message', onMessage);
    const syncTimer = window.setTimeout(() => {
      postGameAudioState(iframeRef.current, audioPref);
    }, 350);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(syncTimer);
    };
  }, [audioPref, game.id, iframeRef]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRootRef.current);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const dismissNextTip = useCallback(() => {
    setShowNextTip(false);
    writeBoolStorage(NEXT_TIP_SEEN_KEY);
  }, []);

  const triggerNext = useCallback(() => {
    dismissNextTip();
    onNext();
  }, [dismissNextTip, onNext]);

  const triggerPrevious = useCallback(() => {
    dismissNextTip();
    onPrevious();
  }, [dismissNextTip, onPrevious]);

  const applyAudio = useCallback((next: GameAudioPref) => {
    const normalized: GameAudioPref = {
      muted: Boolean(next.muted) || next.volume <= 0,
      volume: clampVolume(next.volume),
    };
    setAudioPref(normalized);
    writeGameAudioPref(normalized);
  }, []);

  const toggleMute = useCallback(() => {
    setAudioPref(prev => {
      const next: GameAudioPref = prev.muted
        ? { muted: false, volume: prev.volume > 0 ? prev.volume : 0.7 }
        : { muted: true, volume: prev.volume };
      writeGameAudioPref(next);
      return next;
    });
  }, []);

  // Game-safe shortcuts: Alt+ArrowUp / Alt+ArrowDown / Alt+M + Escape for overlays.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (infoOpen) {
          event.stopPropagation();
          setInfoOpen(false);
          return;
        }
        if (moreOpen) {
          event.stopPropagation();
          setMoreOpen(false);
          return;
        }
      }
      if (isEditableElement(event.target)) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          triggerNext();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          triggerPrevious();
        } else if (event.key.toLowerCase() === 'm') {
          event.preventDefault();
          toggleMute();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [infoOpen, moreOpen, toggleMute, triggerNext, triggerPrevious]);

  const handleReact = useCallback(
    (target: 'like' | 'dislike', surface: 'rail' | 'info' = 'rail') => {
      const next = toggleGameReaction(game.id, target, reaction);
      setReaction(next);
      clearLikeBurstTimer();
      if (next === 'like') {
        setShowLikeNudge(false);
        likeBurstSeqRef.current += 1;
        setLikeBurst({ id: likeBurstSeqRef.current, surface });
        likeBurstTimerRef.current = window.setTimeout(() => {
          likeBurstTimerRef.current = null;
          setLikeBurst(null);
        }, LIKE_BURST_DURATION_MS);
      } else {
        setLikeBurst(null);
      }
      if (game.source !== 'community') {
        void gameApi
          .react(game.id, reactionToApiValue(next))
          .then(updated => {
            onGameUpdated?.(updated);
          })
          .catch(() => {
            /* localStorage persistence already succeeded offline */
          });
      }
    },
    [clearLikeBurstTimer, game.id, game.source, onGameUpdated, reaction],
  );

  const handleToggleFullscreen = useCallback(() => {
    const root = stageRootRef.current;
    if (!root) return;
    if (document.fullscreenElement === root) {
      void document.exitFullscreen?.();
    } else {
      void root.requestFullscreen?.();
    }
  }, []);

  const handleWheelSwitch = useCallback(
    (event: ReactWheelEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.om-gf-info-card, .om-gf-more-menu')) return;
      if (Math.abs(event.deltaY) < 30 || Math.abs(event.deltaY) < Math.abs(event.deltaX)) {
        return;
      }
      const now = Date.now();
      if (now < wheelCooldownUntilRef.current) return;
      wheelCooldownUntilRef.current = now + WHEEL_SWITCH_COOLDOWN_MS;
      if (event.deltaY > 0) triggerNext();
      else triggerPrevious();
    },
    [triggerNext, triggerPrevious],
  );

  // Touch & pointer swipe on rail/dock/swipe-strip (never hijacks game canvas pointer input).
  const onSwipePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') return;
    pointerSwipeRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const onSwipePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = pointerSwipeRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dy) >= 20 && Math.abs(dy) > Math.abs(dx) * 1.2) {
      setSwipeHint(dy < 0 ? 'next' : 'previous');
    } else {
      setSwipeHint(null);
    }
  };

  const onSwipePointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = pointerSwipeRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    pointerSwipeRef.current = null;
    setSwipeHint(null);
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dy) >= SWIPE_THRESHOLD_PX && Math.abs(dy) > Math.abs(dx) * 1.2) {
      if (dy < 0) triggerNext();
      else triggerPrevious();
    }
  };

  const localizedTitle = game.i18n?.[locale]?.title || game.title;
  const localizedDesc = game.i18n?.[locale]?.description || game.description;
  const localizedControls = game.i18n?.[locale]?.controls || game.controls;
  const isLiked = reaction === 'like';
  const isDisliked = reaction === 'dislike';
  const seededBaseline = useMemo(
    () => computeSeededLikeBaseline(game),
    [game.id, game.likes, game.plays, game.source, game.tags],
  );
  const serverLiked = game.reaction === 1 ? 1 : 0;
  const likeDelta = (isLiked ? 1 : 0) - serverLiked;
  const displayLikes = Math.max(0, seededBaseline + (game.likes || 0) + likeDelta);
  const formattedLikes = formatFeedLikeCount(displayLikes, locale);
  const volumePct = audioPref.muted ? 0 : Math.round(clampVolume(audioPref.volume) * 100);
  const audioIcon =
    audioPref.muted || volumePct === 0
      ? 'volume-mute-line'
      : volumePct < 50
        ? 'volume-down-line'
        : 'volume-up-line';

  return (
    <div className="om-gf-anchor">
      <div className="om-gf-container">
        <div
          ref={stageRootRef}
          className="om-gf-shell"
          data-game-feed-stage
          data-game-id={game.id}
          data-fullscreen={isFullscreen || undefined}
          onWheel={handleWheelSwitch}
        >
      <div className="om-gf-viewport">
        {cycledNotice && (
          <div className="om-gf-top-pill" role="status" aria-live="polite">
            <RemixIcon name="sparkling-fill" size={12} />
            <span>{t('New shuffled round')}</span>
          </div>
        )}

        {swipeHint && (
          <div className="om-gf-swipe-hint-pill" aria-live="polite">
            <RemixIcon
              name="arrow-down-s-line"
              size={14}
              className={swipeHint === 'previous' ? 'om-gf-chevron-up' : undefined}
            />
            <span>
              {t(swipeHint === 'next' ? 'Release for next game' : 'Release for previous game')}
            </span>
          </div>
        )}

        <div
          key={game.id}
          className="om-gf-canvas-motion"
          data-direction={transitionDirection ?? undefined}
        >
          {children}
        </div>

        {/* Non-blocking bottom edge strip for quick mobile touch swipe without interfering with canvas */}
        <div
          className="om-gf-swipe-strip"
          aria-hidden="true"
          onPointerDown={onSwipePointerDown}
          onPointerMove={onSwipePointerMove}
          onPointerUp={onSwipePointerEnd}
          onPointerCancel={onSwipePointerEnd}
        />

        {showNextTip && (
          <Button
            variant="plain"
            type="button"
            className="om-gf-stage-tip"
            data-kind="next"
            onClick={triggerNext}
          >
            <RemixIcon name="arrow-down-s-line" size={14} />
            <span>{t('Click or swipe for next game')}</span>
          </Button>
        )}

        {showLikeNudge && !isLiked && (
          <Button
            variant="plain"
            type="button"
            className="om-gf-stage-tip"
            data-kind="like"
            onClick={() => handleReact('like', 'rail')}
          >
            <RemixIcon name="thumb-up-fill" size={13} />
            <span>{t('Enjoying this game?')}</span>
          </Button>
        )}

        {infoOpen && (
          <section
            className="om-gf-info-card"
            aria-label={t('Game info')}
          >
            <div className="om-gf-info-head">
              <h3 className="om-gf-info-title">{localizedTitle}</h3>
              <IconButton
                variant="plain"
                className="om-gf-info-close"
                aria-label={t('Close')}
                onClick={() => setInfoOpen(false)}
                icon={<RemixIcon name="close-line" size={14} />}
              />
            </div>

            <div className="om-gf-info-badges">
              {isTopEarningGame(game) && (
                <span className="om-gf-info-badge" data-tone="top">
                  <RemixIcon name="sparkling-fill" size={11} />
                  <span>{TOP_EARNING_TAG}</span>
                </span>
              )}
              <span className="om-gf-info-badge">{t(genreLabels[game.genre])}</span>
              <span className="om-gf-info-badge">
                {t(game.orientation === 'portrait' ? 'Portrait' : 'Landscape')}
              </span>
              <span className="om-gf-info-badge">
                {t('{count} games in library', { count: totalPoolCount })}
              </span>
            </div>

            {localizedDesc && <p className="om-gf-info-desc">{localizedDesc}</p>}

            {localizedControls && (
              <div>
                <div className="om-gf-info-controls-label">{t('Controls')}</div>
                <p className="om-gf-info-controls">{localizedControls}</p>
              </div>
            )}

            <div className="om-gf-audio-row">
              <IconButton
                variant="plain"
                className="om-gf-audio-mute"
                aria-label={t(audioPref.muted ? 'Unmute' : 'Mute')}
                aria-pressed={audioPref.muted}
                onClick={toggleMute}
                icon={<RemixIcon name={audioIcon} size={15} />}
              />
              <Slider
                label={t('Audio volume')}
                className="om-gf-audio-slider"
                value={volumePct}
                min={0}
                max={100}
                step={5}
                onPreview={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                onCommit={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
              />
              <span className="om-gf-audio-pct">{volumePct}%</span>
            </div>

            <div className="om-gf-info-actions">
              <Button
                variant="plain"
                type="button"
                className={`om-gf-info-pill${likeBurst?.surface === 'info' ? ' om-gf-like-bursting' : ''}`}
                data-active={isLiked ? 'like' : undefined}
                aria-pressed={isLiked}
                onClick={() => handleReact('like', 'info')}
              >
                <RemixIcon
                  name={isLiked ? 'thumb-up-fill' : 'thumb-up-line'}
                  size={14}
                  className="om-gf-like-icon"
                />
                <span>{t(isLiked ? 'Liked' : 'Like')}</span>
                <span
                  className="om-gf-info-pill-count"
                  data-bouncing={likeBurst ? 'true' : undefined}
                >
                  {formattedLikes}
                </span>
                {likeBurst?.surface === 'info' && renderLikeBurstLayer(likeBurst.id)}
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-gf-info-pill"
                data-active={isDisliked ? 'dislike' : undefined}
                aria-pressed={isDisliked}
                onClick={() => handleReact('dislike', 'info')}
              >
                <RemixIcon name={isDisliked ? 'thumb-down-fill' : 'thumb-down-line'} size={14} />
                <span>{t(isDisliked ? 'Disliked' : 'Dislike')}</span>
              </Button>
            </div>

            {game.external?.postUrl && (
              <a
                className="om-gf-info-author"
                href={game.external.postUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <RemixIcon name="external-link-line" size={12} />
                <span>{t('Original author · {author}', { author: game.external.author })}</span>
              </a>
            )}
          </section>
        )}
      </div>

      <aside
        className="om-gf-rail"
        aria-label={t('Game feed controls')}
        onPointerDown={onSwipePointerDown}
        onPointerMove={onSwipePointerMove}
        onPointerUp={onSwipePointerEnd}
        onPointerCancel={onSwipePointerEnd}
      >
        <span className="om-gf-drag-handle" aria-hidden="true" />

        <div className="om-gf-nav-group">
          <div className="om-gf-rail-item" data-action="previous">
            <Tooltip label={`${t('Previous game')} (Alt+↑)`} side="left">
              <IconButton
                variant="plain"
                className="om-gf-action-btn"
                aria-label={t('Previous game')}
                onClick={triggerPrevious}
                icon={<RemixIcon name="arrow-down-s-line" size={18} className="om-gf-chevron-up" />}
              />
            </Tooltip>
          </div>

          <div className="om-gf-rail-item" data-action="next">
            <Tooltip label={`${t('Next game')} (Alt+↓)`} side="left">
              <Button
                variant="plain"
                type="button"
                className="om-gf-action-btn"
                data-variant="next"
                aria-label={t('Next game')}
                onClick={triggerNext}
              >
                <RemixIcon name="arrow-down-s-line" size={20} />
                <span className="om-gf-dock-inline-label">{t('Next game')}</span>
              </Button>
            </Tooltip>
            <span className="om-gf-rail-label" data-accent="true">{t('Next game')}</span>
          </div>
        </div>

        <span className="om-gf-rail-divider" aria-hidden="true" />

        <div className="om-gf-social-group">
          <div className="om-gf-rail-item" data-action="like">
            <Tooltip label={t(isLiked ? 'Liked' : 'Like')} side="left">
              <Button
                variant="plain"
                type="button"
                className={`om-gf-action-btn${likeBurst?.surface === 'rail' ? ' om-gf-like-bursting' : ''}`}
                data-variant="like"
                data-liked={isLiked || undefined}
                data-nudging={showLikeNudge && !isLiked ? 'true' : undefined}
                aria-label={t(isLiked ? 'Liked' : 'Like')}
                aria-pressed={isLiked}
                onClick={() => handleReact('like', 'rail')}
              >
                <RemixIcon
                  name={isLiked ? 'thumb-up-fill' : 'thumb-up-line'}
                  size={18}
                  className="om-gf-like-icon"
                />
                <span
                  className="om-gf-dock-inline-label"
                  data-bouncing={likeBurst?.surface === 'rail' ? 'true' : undefined}
                >
                  {formattedLikes}
                </span>
                {likeBurst?.surface === 'rail' && renderLikeBurstLayer(likeBurst.id)}
              </Button>
            </Tooltip>
            <span
              className="om-gf-rail-label"
              data-liked={isLiked || undefined}
              data-bouncing={likeBurst ? 'true' : undefined}
            >
              {formattedLikes}
            </span>
          </div>

          {canRemix && onRemix && (
            <div className="om-gf-rail-item" data-action="remix">
              <Tooltip label={t('Remix')} side="left">
                <Button
                  variant="plain"
                  type="button"
                  className="om-gf-action-btn"
                  data-variant="remix"
                  aria-label={t('Remix')}
                  onClick={onRemix}
                >
                  <RemixIcon name="sparkling-line" size={17} />
                  <span className="om-gf-dock-inline-label">{t('Remix')}</span>
                </Button>
              </Tooltip>
              <span className="om-gf-rail-label">{t('Remix')}</span>
            </div>
          )}

          {onShare && (
            <div className="om-gf-rail-item" data-action="share">
              <Tooltip label={t('Share')} side="left">
                <IconButton
                  variant="plain"
                  className="om-gf-action-btn"
                  aria-label={t('Share')}
                  onClick={onShare}
                  icon={<RemixIcon name="share-forward-line" size={17} />}
                />
              </Tooltip>
              <span className="om-gf-rail-label">{t('Share')}</span>
            </div>
          )}

          <div className="om-gf-rail-item" data-action="more">
            <Popover
              open={moreOpen}
              onOpenChange={setMoreOpen}
              side="left"
              align="end"
              initialFocus={false}
              aria-label={t('More actions')}
              tooltip={t('More actions')}
              renderPanel={<MenuPanel data-menu-layout="custom" />}
              className="motion-positioned-menu om-gf-more-popover"
              trigger={
                <IconButton
                  variant="plain"
                  className="om-gf-action-btn"
                  data-active={moreOpen || undefined}
                  aria-label={t('More actions')}
                  aria-expanded={moreOpen}
                  icon={<RemixIcon name="more-line" size={18} />}
                />
              }
            >
              <div className="om-gf-more-menu" role="menu" aria-label={t('More actions')}>
                <div className="om-gf-audio-row">
                  <IconButton
                    variant="plain"
                    className="om-gf-audio-mute"
                    aria-label={t(audioPref.muted ? 'Unmute' : 'Mute')}
                    aria-pressed={audioPref.muted}
                    onClick={toggleMute}
                    icon={<RemixIcon name={audioIcon} size={15} />}
                  />
                  <Slider
                    label={t('Audio volume')}
                    className="om-gf-audio-slider"
                    value={volumePct}
                    min={0}
                    max={100}
                    step={5}
                    onPreview={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                    onCommit={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                  />
                  <span className="om-gf-audio-pct">{volumePct}%</span>
                </div>

                <div className="om-gf-more-sep" role="separator" />

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onReplay();
                  }}
                >
                  <RemixIcon name="refresh-line" size={15} />
                  <span>{t('Replay')}</span>
                </Button>

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={infoOpen || undefined}
                  onClick={() => {
                    setMoreOpen(false);
                    setInfoOpen(v => !v);
                  }}
                >
                  <RemixIcon name="information-line" size={15} />
                  <span>{t('Game info')}</span>
                </Button>

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={isFullscreen || undefined}
                  onClick={() => {
                    setMoreOpen(false);
                    handleToggleFullscreen();
                  }}
                >
                  <RemixIcon name={isFullscreen ? 'fullscreen-exit-line' : 'fullscreen-line'} size={15} />
                  <span>{t(isFullscreen ? 'Exit full screen' : 'Full screen')}</span>
                </Button>

                {onShare && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    className="om-gf-menu-item om-gf-menu-item-share"
                    onClick={() => {
                      setMoreOpen(false);
                      onShare();
                    }}
                  >
                    <RemixIcon name="share-forward-line" size={15} />
                    <span>{t('Share')}</span>
                  </Button>
                )}

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={isDisliked || undefined}
                  onClick={() => {
                    handleReact('dislike');
                    setMoreOpen(false);
                  }}
                >
                  <RemixIcon name={isDisliked ? 'thumb-down-fill' : 'thumb-down-line'} size={15} />
                  <span>{t(isDisliked ? 'Disliked' : 'Dislike')}</span>
                </Button>

                {game.external?.postUrl && (
                  <>
                    <div className="om-gf-more-sep" role="separator" />
                    <a
                      role="menuitem"
                      className="om-gf-menu-item"
                      href={game.external.postUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMoreOpen(false)}
                    >
                      <RemixIcon name="external-link-line" size={15} />
                      <span>{t('Original author · {author}', { author: game.external.author })}</span>
                    </a>
                  </>
                )}
              </div>
            </Popover>
            <span className="om-gf-rail-label">{t('More')}</span>
          </div>
        </div>
      </aside>
        </div>
      </div>
    </div>
  );
}
