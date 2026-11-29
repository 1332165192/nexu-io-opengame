import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { Button } from 'open-design-ui/button';
import type { GameCard } from '../../../../shared/game-contract';
import { useI18n } from '../../i18n/I18n';
import { useDeferredIframeSource } from '../../utils/useDeferredIframeSource';
import { postGameAudioState, type GameAudioPref } from './gameAudioPref';
import {
  coverUrl,
  genreCovers,
  getCachedGameFrameUrl,
  isIsolatedGameFrame,
  resolveGameFrameUrl,
} from './gameCatalog';
import type { FeedTransitionDirection } from './gameFeedEngine';

const POSTER_PROGRESS_DELAY_MS = 220;
const EXTERNAL_REVEAL_TIMEOUT_MS = 3500;
const LOCAL_REVEAL_SAFETY_MS = 8000;
const WARM_STAGE_1_FALLBACK_MS = 1200;
const WARM_STAGE_2_DELAY_MS = 450;

export interface GameFeedFramePoolProps {
  activeGame: GameCard;
  nextGame?: GameCard | null;
  nextGames?: readonly GameCard[];
  previousGame?: GameCard | null;
  transitionDirection: FeedTransitionDirection;
  audioPref: GameAudioPref;
  reloadEpochById: Record<string, number>;
  viewportOverride?: 'desktop' | 'tablet' | 'mobile';
  activeIframeRef: MutableRefObject<HTMLIFrameElement | null>;
  onActiveFrameLoad?: () => void;
}

type WarmSlotRole = 'active' | 'next' | 'next2' | 'prev';

interface WarmSlotSpec {
  game: GameCard;
  role: WarmSlotRole;
}

function canPrewarmGame(game: GameCard | null | undefined): game is GameCard {
  if (!game) return false;
  if (game.external || game.source === 'mine') return false;
  return Boolean(game.id && game.playUrl);
}

function buildSlotRawUrl(game: GameCard, reloadEpoch: number, startMuted: boolean): string {
  if (game.external?.url) return game.external.url;
  const rev = encodeURIComponent(game.updatedAt || String(reloadEpoch));
  const mutedParam = startMuted ? '&audioStartMuted=1' : '';
  return `/motion-api/games/${encodeURIComponent(game.id)}/play/index.html?rev=${rev}&r=${reloadEpoch}&gameStartup=1&omViewportGuard=1&audioBridge=1${mutedParam}`;
}

function resolveSlotOrientation(
  game: GameCard,
  viewportOverride?: 'desktop' | 'tablet' | 'mobile',
): 'portrait' | 'landscape' | 'tablet' {
  if (viewportOverride === 'tablet') return 'tablet';
  if (viewportOverride === 'mobile') return 'portrait';
  return game.orientation === 'portrait' ? 'portrait' : 'landscape';
}

interface GameFeedWarmSlotProps {
  game: GameCard;
  isActive: boolean;
  transitionDirection: FeedTransitionDirection;
  audioPref: GameAudioPref;
  reloadEpoch: number;
  viewportOverride?: 'desktop' | 'tablet' | 'mobile';
  activeIframeRef: MutableRefObject<HTMLIFrameElement | null>;
  onActiveFrameLoad?: () => void;
  onReadyChange?: (gameId: string, ready: boolean) => void;
}

function GameFeedWarmSlot({
  game,
  isActive,
  transitionDirection,
  audioPref,
  reloadEpoch,
  viewportOverride,
  activeIframeRef,
  onActiveFrameLoad,
  onReadyChange,
}: GameFeedWarmSlotProps) {
  const { t, locale } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const startMutedRef = useRef(!isActive);
  const wasActiveRef = useRef(isActive);

  const effectiveReloadEpoch = reloadEpoch + retrySeq;
  const rawUrl = useMemo(
    () => buildSlotRawUrl(game, effectiveReloadEpoch, startMutedRef.current),
    [effectiveReloadEpoch, game],
  );

  const isLocalServiceGame = !game.external;
  const [resolvedUrl, setResolvedUrl] = useState<string>(() => {
    if (!isLocalServiceGame) return rawUrl;
    return getCachedGameFrameUrl(game.id, rawUrl) ?? '';
  });

  useEffect(() => {
    if (!isLocalServiceGame) {
      setResolvedUrl(rawUrl);
      return;
    }
    const cached = getCachedGameFrameUrl(game.id, rawUrl);
    if (cached) {
      setResolvedUrl(cached);
      return;
    }
    let live = true;
    void resolveGameFrameUrl(game.id, rawUrl).then(url => {
      if (live) setResolvedUrl(url);
    });
    return () => {
      live = false;
    };
  }, [game.id, isLocalServiceGame, rawUrl]);

  const frameIdentity = `${game.id}\0${effectiveReloadEpoch}\0${resolvedUrl}`;
  const hasSource = Boolean(resolvedUrl);
  const sourceReady = useDeferredIframeSource(iframeRef, frameIdentity, hasSource);

  const [loadedIdentity, setLoadedIdentity] = useState<string | null>(null);
  const [startup, setStartup] = useState<{ frame: string; state: 'loading' | 'ready' | 'failed' } | null>(null);
  const [revealTimedOutIdentity, setRevealTimedOutIdentity] = useState<string | null>(null);
  const [showProgressIdentity, setShowProgressIdentity] = useState<string | null>(null);

  const startupState = startup?.frame === frameIdentity ? startup.state : undefined;
  const frameLoaded =
    hasSource
    && sourceReady
    && loadedIdentity === frameIdentity
    && startupState !== 'loading'
    && startupState !== 'failed';
  const revealTimedOut = hasSource && revealTimedOutIdentity === frameIdentity;
  const frameReady = frameLoaded || (Boolean(game.external) ? revealTimedOut : (loadedIdentity === frameIdentity && revealTimedOut && startupState !== 'failed'));

  useEffect(() => {
    onReadyChange?.(game.id, frameReady);
  }, [frameReady, game.id, onReadyChange]);

  useEffect(() => {
    if (!hasSource || game.external) return;
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { type?: unknown; state?: unknown } | null;
      if (data?.type !== 'opengame:startup') return;
      if (data.state === 'loading' || data.state === 'ready' || data.state === 'failed') {
        setStartup({ frame: frameIdentity, state: data.state });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameIdentity, game.external, hasSource]);

  useEffect(() => {
    if (!isActive || !hasSource || !sourceReady || frameReady || startupState === 'failed') return;
    const progressTimer = window.setTimeout(() => {
      setShowProgressIdentity(frameIdentity);
    }, POSTER_PROGRESS_DELAY_MS);
    const timeoutMs = game.external ? EXTERNAL_REVEAL_TIMEOUT_MS : LOCAL_REVEAL_SAFETY_MS;
    const revealTimer = window.setTimeout(() => {
      setRevealTimedOutIdentity(frameIdentity);
    }, timeoutMs);
    return () => {
      window.clearTimeout(progressTimer);
      window.clearTimeout(revealTimer);
    };
  }, [frameIdentity, frameReady, game.external, hasSource, isActive, sourceReady, startupState]);

  // Sync audio state: muted when warm in background, live user preference when active.
  const effectiveAudio: GameAudioPref = useMemo(
    () => (isActive ? audioPref : { muted: true, volume: 0 }),
    [audioPref, isActive],
  );

  useEffect(() => {
    postGameAudioState(iframeRef.current, effectiveAudio);
  }, [effectiveAudio, frameIdentity]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (data?.type === 'vela:game-audio-ready' || data?.type === 'om:audio-guard-ready') {
        postGameAudioState(iframeRef.current, effectiveAudio);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [effectiveAudio]);

  // Point parent's activeIframeRef at the active slot and transfer keyboard focus on promotion.
  useEffect(() => {
    if (!isActive) {
      wasActiveRef.current = false;
      return;
    }
    activeIframeRef.current = iframeRef.current;
    postGameAudioState(iframeRef.current, audioPref);
    if (!wasActiveRef.current) {
      wasActiveRef.current = true;
      const frame = iframeRef.current;
      if (frame) {
        frame.focus({ preventScroll: true });
        try {
          frame.contentWindow?.focus();
        } catch {
          /* Cross-origin frames may deny contentWindow.focus(). */
        }
      }
    }
  }, [activeIframeRef, audioPref, isActive]);

  const posterSrc = coverUrl(game) ?? genreCovers[game.genre] ?? null;
  const localizedTitle = game.i18n?.[locale]?.title || game.title;
  const sandbox = game.external
    ? 'allow-scripts allow-same-origin allow-pointer-lock allow-popups'
    : `allow-scripts allow-forms allow-pointer-lock allow-popups allow-modals${isIsolatedGameFrame(resolvedUrl) ? ' allow-same-origin' : ''}`;
  const slotViewportOverride = isActive ? viewportOverride : undefined;
  const orientation = resolveSlotOrientation(game, slotViewportOverride);
  const effectiveViewport =
    slotViewportOverride ?? (game.orientation === 'portrait' ? 'mobile' : 'desktop');

  return (
    <div
      className="om-gf-frame-card"
      data-orientation={orientation}
      data-slot-state={isActive ? 'active' : 'warm'}
      data-slot-game-id={game.id}
      data-entering={isActive && transitionDirection ? transitionDirection : undefined}
      aria-hidden={!isActive || undefined}
    >
      <div className="om-sa-iframe-stage" data-viewport={effectiveViewport}>
        <iframe
          ref={el => {
            iframeRef.current = el;
            if (isActive) activeIframeRef.current = el;
          }}
          key={`${game.id}:${effectiveReloadEpoch}:${sandbox}`}
          className="om-gf-frame-iframe"
          title={localizedTitle}
          tabIndex={isActive ? 0 : -1}
          {...(sourceReady && hasSource ? { src: resolvedUrl } : {})}
          sandbox={sandbox}
          allow="fullscreen; gamepad; autoplay; clipboard-write"
          onLoad={() => {
            if (!sourceReady) return;
            setLoadedIdentity(frameIdentity);
            postGameAudioState(iframeRef.current, isActive ? audioPref : { muted: true, volume: 0 });
            if (isActive) onActiveFrameLoad?.();
          }}
        />
      </div>

      {isActive && (!frameReady || startupState === 'failed') && (
        <div
          className="om-gf-poster-layer"
          data-hidden={frameReady && startupState !== 'failed' ? 'true' : undefined}
        >
          {posterSrc && (
            <img className="om-gf-poster-img" src={posterSrc} alt="" decoding="async" />
          )}

          {startupState === 'failed' ? (
            <div className="om-gf-poster-failed" role="alert">
              <span>{t('This game could not be loaded.')}</span>
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  setStartup(null);
                  setLoadedIdentity(null);
                  setRevealTimedOutIdentity(null);
                  setShowProgressIdentity(null);
                  setRetrySeq(v => v + 1);
                }}
              >
                {t('Retry')}
              </Button>
            </div>
          ) : (
            showProgressIdentity === frameIdentity && (
              <>
                <div className="om-gf-poster-progress" role="progressbar" aria-label={t('Loading…')}>
                  <div className="om-gf-poster-progress-bar" />
                </div>
                <div className="om-gf-poster-loading" role="status">
                  <span className="om-gf-poster-spinner" aria-hidden="true" />
                  <span>{`${localizedTitle} · ${t('Loading…')}`}</span>
                </div>
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Staggered 4-slot warm iframe deck keeping active, up to 2 upcoming games, and previous
 * local catalog games mounted in DOM while prioritizing the active game first.
 */
export function GameFeedFramePool({
  activeGame,
  nextGame,
  nextGames,
  previousGame,
  transitionDirection,
  audioPref,
  reloadEpochById,
  viewportOverride,
  activeIframeRef,
  onActiveFrameLoad,
}: GameFeedFramePoolProps) {
  const [readyById, setReadyById] = useState<Record<string, boolean>>({});
  const mountedIdsRef = useRef<Set<string>>(new Set());
  const activeReady = Boolean(readyById[activeGame.id]);

  const [warmState, setWarmState] = useState<{ activeId: string; stage: 0 | 1 | 2 }>(() => ({
    activeId: activeGame.id,
    stage: 0,
  }));

  const effectiveStage: 0 | 1 | 2 =
    warmState.activeId === activeGame.id
      ? (activeReady && warmState.stage < 1 ? 1 : warmState.stage)
      : (mountedIdsRef.current.has(activeGame.id) || activeReady ? 1 : 0);

  useEffect(() => {
    setWarmState(cur => {
      if (cur.activeId !== activeGame.id) {
        return {
          activeId: activeGame.id,
          stage: mountedIdsRef.current.has(activeGame.id) || activeReady ? 1 : 0,
        };
      }
      if (activeReady && cur.stage < 1) {
        return { activeId: activeGame.id, stage: 1 };
      }
      return cur;
    });
  }, [activeGame.id, activeReady]);

  useEffect(() => {
    if (effectiveStage >= 2) return;
    if (effectiveStage === 0) {
      const timer = window.setTimeout(() => {
        setWarmState(cur =>
          cur.activeId === activeGame.id && cur.stage < 1
            ? { activeId: activeGame.id, stage: 1 }
            : cur,
        );
      }, WARM_STAGE_1_FALLBACK_MS);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      setWarmState(cur =>
        cur.activeId === activeGame.id && cur.stage < 2
          ? { activeId: activeGame.id, stage: 2 }
          : cur,
      );
    }, WARM_STAGE_2_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [activeGame.id, effectiveStage]);

  const handleReadyChange = useMemo(
    () => (gameId: string, ready: boolean) => {
      setReadyById(prev => (prev[gameId] === ready ? prev : { ...prev, [gameId]: ready }));
    },
    [],
  );

  const slots: WarmSlotSpec[] = useMemo(() => {
    const list: WarmSlotSpec[] = [{ game: activeGame, role: 'active' }];
    const seen = new Set<string>([activeGame.id]);

    const orderedNext = nextGames && nextGames.length > 0
      ? nextGames
      : (nextGame ? [nextGame] : []);
    const next1 = orderedNext[0] ?? null;
    const next2 = orderedNext[1] ?? null;

    if (
      canPrewarmGame(next1)
      && !seen.has(next1.id)
      && (effectiveStage >= 1 || mountedIdsRef.current.has(next1.id))
    ) {
      list.push({ game: next1, role: 'next' });
      seen.add(next1.id);
    }
    if (
      canPrewarmGame(next2)
      && !seen.has(next2.id)
      && (effectiveStage >= 2 || mountedIdsRef.current.has(next2.id))
    ) {
      list.push({ game: next2, role: 'next2' });
      seen.add(next2.id);
    }
    if (
      canPrewarmGame(previousGame)
      && !seen.has(previousGame.id)
      && (effectiveStage >= 2 || mountedIdsRef.current.has(previousGame.id))
    ) {
      list.push({ game: previousGame, role: 'prev' });
      seen.add(previousGame.id);
    }
    return list;
  }, [activeGame, effectiveStage, nextGame, nextGames, previousGame]);

  useEffect(() => {
    mountedIdsRef.current = new Set(slots.map(slot => slot.game.id));
  }, [slots]);

  return (
    <>
      {slots.map(slot => (
        <GameFeedWarmSlot
          key={slot.game.id}
          game={slot.game}
          isActive={slot.role === 'active'}
          transitionDirection={transitionDirection}
          audioPref={audioPref}
          reloadEpoch={reloadEpochById[slot.game.id] ?? 0}
          viewportOverride={viewportOverride}
          activeIframeRef={activeIframeRef}
          onActiveFrameLoad={slot.role === 'active' ? onActiveFrameLoad : undefined}
          onReadyChange={handleReadyChange}
        />
      ))}
    </>
  );
}
