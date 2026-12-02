import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { isAllowedExternalCoverUrl } from '../../../../shared/external-playable-feed';
import type { GameCard, GameGenre } from '../../../../shared/game-contract';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useCardImpressions } from '../useTemplateImpressions';
import {
  externalCoverProxyUrl,
  getExternalPlayableMetaById,
  isExternalEmbedRemixBlocked,
  reportExternalCoverOriginFailure,
  reportExternalCoverOriginSuccess,
  useExternalCoverOriginHealth,
  warmExternalGameOrigins,
} from './externalPlayableGames';
import { coverUrl, formatPlays, genreCovers, genreLabels, settingCovers } from './gameCatalog';
import {
  buildGameLeaderboards,
  leaderboardAuthor,
  type GameLeaderboard,
  type LeaderboardEntry,
} from './gameLeaderboardData';
import {
  bundledMarketTrendsSnapshot,
  detectDefaultTrendRegion,
  MARKET_TREND_REGIONS,
  MECHANIC_DESCRIPTORS,
  REGION_LABELS,
  type MarketTrendRegion,
  type MarketTrendsSnapshot,
  type MechanicId,
} from './gameMarketTrends';
import {
  reportLeaderboardChipClick,
  reportLeaderboardClick,
  reportLeaderboardRegionChange,
  reportLeaderboardRemix,
  reportLeaderboardShown,
  reportLeaderboardTabShown,
  reportTrendBoardCreateClick,
} from './gameTracking';
import {
  canAutoFetchProductTrendBoard,
  itemMatchesRegionFilter,
  mapMarketRegionToTrendBoardRegion,
  useLiveMarketTrendsSnapshot,
  useProductTrendBoardCatalog,
  type ProductTrendBoardCatalog,
} from './gameTrendBoard';
import { MarketTrendBoardSection } from './MarketTrendBoardSection';
import './gameLeaderboards.css';

export interface OpportunitySelection {
  mechanicId: MechanicId;
  title: string;
  gameGenre: GameGenre;
  orientation: 'portrait' | 'landscape';
  prompt: string;
  seoKeywords: string[];
}

export type LeaderboardViewId = 'trend_board' | 'h5_playable' | 'studio_templates';
type StudioTemplateSortId = 'market_trends' | 'social' | 'monetize' | 'new';

const STUDIO_TEMPLATE_SORT_META: Record<StudioTemplateSortId, { label: string }> = {
  market_trends: { label: 'Regional gameplay trends' },
  social: { label: 'Viral on social' },
  monetize: { label: 'WeChat Mini Game earners' },
  new: { label: 'New games' },
};

const STUDIO_TEMPLATE_SORT_ORDER_DEFAULT: StudioTemplateSortId[] = ['market_trends', 'social', 'new', 'monetize'];
const STUDIO_TEMPLATE_SORT_ORDER_CN: StudioTemplateSortId[] = ['market_trends', 'monetize', 'social', 'new'];

/**
 * Streamlined Leaderboards tab with 3 clear, non-overlapping views:
 * 1. Live global trend board (303 multi-platform games from R2 with tier/region/search/pagination + Create original)
 * 2. Playable H5 (verified embedded external H5 games ready to play instantly)
 * 3. Studio templates (OpenGame's own playable & remixable templates with compact sort/region switching)
 */
export function GameLeaderboards({
  games,
  externalGames,
  getTitle,
  onOpen,
  onRemix,
  remixingGameId = null,
  onCreateFromTrend,
  trendsSnapshot,
  trendBoardCatalog,
  defaultRegion,
  defaultView,
}: {
  games: GameCard[];
  externalGames?: GameCard[];
  getTitle: (game: GameCard) => string;
  onOpen: (game: GameCard) => void;
  onRemix?: (game: GameCard) => void;
  remixingGameId?: string | null;
  onCreateFromTrend?: (opportunity: OpportunitySelection) => void;
  trendsSnapshot?: MarketTrendsSnapshot;
  trendBoardCatalog?: ProductTrendBoardCatalog;
  defaultRegion?: MarketTrendRegion;
  defaultView?: LeaderboardViewId;
}) {
  const { t, locale } = useI18n();
  const activeTrendsSnapshot = useLiveMarketTrendsSnapshot(
    trendsSnapshot ?? bundledMarketTrendsSnapshot,
    trendsSnapshot === undefined,
  );
  const liveTrendBoard = useProductTrendBoardCatalog(trendBoardCatalog === undefined);
  const resolvedTrendBoard = trendBoardCatalog
    ? { catalog: trendBoardCatalog, status: 'ready' as const }
    : liveTrendBoard;

  const [manualRegion, setManualRegion] = useState<MarketTrendRegion | null>(null);
  const detectedRegion = useMemo(
    () => defaultRegion ?? detectDefaultTrendRegion(locale),
    [defaultRegion, locale],
  );
  const hasTrendBoardItems = resolvedTrendBoard.catalog.items.length > 0;
  // Avoid auto-landing on an empty trend board if the detected locale region currently has 0 items.
  const effectiveDefaultRegion = useMemo<MarketTrendRegion>(() => {
    if (defaultRegion || !hasTrendBoardItems || detectedRegion === 'global') return detectedRegion;
    const mapped = mapMarketRegionToTrendBoardRegion(detectedRegion);
    const hasMatch = resolvedTrendBoard.catalog.items.some(item => itemMatchesRegionFilter(item, mapped));
    return hasMatch ? detectedRegion : 'global';
  }, [defaultRegion, detectedRegion, hasTrendBoardItems, resolvedTrendBoard.catalog.items]);
  const region = manualRegion ?? effectiveDefaultRegion;
  const trendBoardRegion = mapMarketRegionToTrendBoardRegion(region);
  const trendBoardRegionCount = useMemo(
    () => (trendBoardRegion === 'all'
      ? resolvedTrendBoard.catalog.items.length
      : resolvedTrendBoard.catalog.items.filter(item => itemMatchesRegionFilter(item, trendBoardRegion)).length),
    [resolvedTrendBoard.catalog.items, trendBoardRegion],
  );

  const [manualView, setManualView] = useState<LeaderboardViewId | null>(defaultView ?? null);
  const [templateSort, setTemplateSort] = useState<StudioTemplateSortId>('market_trends');

  const remixPendingRef = useRef(false);
  const remixCooldownTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!remixingGameId && remixCooldownTimerRef.current === null) {
      remixPendingRef.current = false;
    }
  }, [remixingGameId]);
  useEffect(() => () => {
    if (remixCooldownTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(remixCooldownTimerRef.current);
      remixCooldownTimerRef.current = null;
    }
  }, []);

  const gameBoards = useMemo(
    () => buildGameLeaderboards(games, { region, snapshot: activeTrendsSnapshot, externalGames }),
    [activeTrendsSnapshot, externalGames, games, region],
  );

  const boardsById = useMemo(
    () => new Map<GameLeaderboard['id'], GameLeaderboard>(gameBoards.map(board => [board.id, board])),
    [gameBoards],
  );

  const h5Board = boardsById.get('h5_playable') ?? null;
  const availableTemplateSorts = useMemo(() => {
    const order = region === 'cn' ? STUDIO_TEMPLATE_SORT_ORDER_CN : STUDIO_TEMPLATE_SORT_ORDER_DEFAULT;
    return order.filter(id => (boardsById.get(id)?.entries.length ?? 0) > 0);
  }, [boardsById, region]);

  const activeTemplateSort: StudioTemplateSortId = availableTemplateSorts.includes(templateSort)
    ? templateSort
    : (availableTemplateSorts[0] ?? 'market_trends');
  const activeTemplateBoard = boardsById.get(activeTemplateSort) ?? null;

  const trendBoardPendingFetch = !trendBoardCatalog
    && resolvedTrendBoard.status === 'idle'
    && canAutoFetchProductTrendBoard();
  const effectiveTrendBoardStatus = trendBoardPendingFetch ? 'loading' : resolvedTrendBoard.status;

  const hasTrendBoard = resolvedTrendBoard.catalog.items.length > 0 || effectiveTrendBoardStatus === 'loading';
  const hasH5 = Boolean(h5Board && h5Board.entries.length > 0);
  const hasStudioTemplates = Boolean(activeTemplateBoard && activeTemplateBoard.entries.length > 0);

  const availableViews = useMemo<LeaderboardViewId[]>(() => {
    const views: LeaderboardViewId[] = [];
    if (hasTrendBoard) views.push('trend_board');
    if (hasH5) views.push('h5_playable');
    if (hasStudioTemplates) views.push('studio_templates');
    return views;
  }, [hasH5, hasStudioTemplates, hasTrendBoard]);

  // If the trend board fetch settles unavailable/empty and the user lands on a fallback tab,
  // lock that view so a background retry does not yank the UI away while reading.
  useEffect(() => {
    if (manualView !== null) return;
    if (hasTrendBoard) return;
    if (effectiveTrendBoardStatus !== 'error' && effectiveTrendBoardStatus !== 'ready') return;
    const fallback = availableViews[0];
    if (fallback && fallback !== 'trend_board') {
      setManualView(fallback);
    }
  }, [availableViews, effectiveTrendBoardStatus, hasTrendBoard, manualView]);

  const activeView: LeaderboardViewId = (manualView && availableViews.includes(manualView))
    ? manualView
    : (availableViews[0] ?? 'studio_templates');

  const tabRefs = useRef<Partial<Record<LeaderboardViewId, HTMLButtonElement | null>>>({});

  const regionOptions = useMemo<SelectOption[]>(() => MARKET_TREND_REGIONS.map(id => ({
    value: id,
    label: t(REGION_LABELS[id]),
    icon: <RemixIcon name="global-line" size={13} />,
  })), [t]);

  const hasRegionSamples = (activeTrendsSnapshot.regionSamples?.[region] ?? 0) > 0;

  // The tab mounts this component, so mounting is one tab view.
  useEffect(() => { reportLeaderboardTabShown(); }, []);

  // Warm DNS + TLS connections to external H5 hosts before the user clicks a row.
  useEffect(() => {
    for (const game of externalGames ?? []) {
      if (game.external?.embeddable) warmExternalGameOrigins(game.external.url);
    }
  }, [externalGames]);

  if (!hasTrendBoard && !hasH5 && !hasStudioTemplates) return null;

  const handleRemix = onRemix
    ? (board: GameLeaderboard, entry: LeaderboardEntry) => {
        if (isExternalEmbedRemixBlocked(entry.game.id)) return;
        if (remixingGameId || remixPendingRef.current) return;
        remixPendingRef.current = true;
        reportLeaderboardRemix(board, entry.rank, entry.game);
        onRemix(entry.game);
        if (typeof window !== 'undefined') {
          if (remixCooldownTimerRef.current !== null) window.clearTimeout(remixCooldownTimerRef.current);
          remixCooldownTimerRef.current = window.setTimeout(() => {
            remixCooldownTimerRef.current = null;
            remixPendingRef.current = false;
          }, 700);
        } else {
          remixPendingRef.current = false;
        }
      }
    : undefined;

  const primaryTabs: Array<{
    id: LeaderboardViewId;
    label: string;
    icon: string;
    count: number | null;
    visible: boolean;
  }> = [
    {
      id: 'trend_board',
      label: t('Live global trend board'),
      icon: 'fire-line',
      count: resolvedTrendBoard.catalog.items.length > 0 ? trendBoardRegionCount : null,
      visible: hasTrendBoard || activeView === 'trend_board',
    },
    {
      id: 'h5_playable',
      label: t('Playable H5'),
      icon: 'gamepad-line',
      count: h5Board?.entries.length ?? null,
      visible: hasH5,
    },
    {
      id: 'studio_templates',
      label: t('Studio templates'),
      icon: 'sparkling-line',
      count: activeTemplateBoard?.entries.length ?? null,
      visible: hasStudioTemplates,
    },
  ];

  const handleSelectTab = (tabId: LeaderboardViewId) => {
    setManualView(tabId);
    if (tabId === 'trend_board') {
      reportLeaderboardChipClick({ id: 'trend_board', data: 'live' });
    } else if (tabId === 'h5_playable' && h5Board) {
      reportLeaderboardChipClick(h5Board);
    } else if (tabId === 'studio_templates' && activeTemplateBoard) {
      reportLeaderboardChipClick(activeTemplateBoard);
    }
  };

  const visibleTabs = primaryTabs.filter(tab => tab.visible);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (visibleTabs.length < 2) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % visibleTabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = visibleTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = visibleTabs[nextIndex];
    if (!nextTab) return;
    handleSelectTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <section className="om-game-boards" aria-label={t('Leaderboards')}>
      <div className="om-game-boards-toolbar">
        <div className="om-game-boards-tabs" role="tablist" aria-label={t('Leaderboards')}>
          {visibleTabs.map((tab, index) => (
            <Button
              key={tab.id}
              ref={node => { tabRefs.current[tab.id] = node; }}
              id={`om-game-boards-tab-${tab.id}`}
              variant="plain"
              type="button"
              role="tab"
              tabIndex={activeView === tab.id ? 0 : -1}
              aria-selected={activeView === tab.id}
              aria-controls={`om-game-boards-panel-${tab.id}`}
              className="om-game-boards-tab"
              data-view-tab={tab.id}
              onClick={() => handleSelectTab(tab.id)}
              onKeyDown={event => handleTabKeyDown(event, index)}
            >
              <RemixIcon name={tab.icon} size={14} />
              <span>{tab.label}</span>
              {tab.count !== null && (
                <span className="om-game-boards-tab-count">{formatPlays(tab.count, locale)}</span>
              )}
            </Button>
          ))}
        </div>
        <div className="om-game-boards-region">
          <Select
            label={t('Trend region')}
            value={region}
            options={regionOptions}
            className="om-game-region-select"
            onCommit={next => {
              const nextRegion = next as MarketTrendRegion;
              setManualRegion(nextRegion);
              reportLeaderboardRegionChange(nextRegion);
            }}
          />
        </div>
      </div>

      {activeView === 'trend_board' && (
        <div
          id="om-game-boards-panel-trend_board"
          role="tabpanel"
          aria-labelledby="om-game-boards-tab-trend_board"
        >
          <MarketTrendBoardSection
            catalog={resolvedTrendBoard.catalog}
            status={effectiveTrendBoardStatus}
            showEmptyFallback
            region={trendBoardRegion}
            onResetRegion={() => {
              setManualRegion('global');
              reportLeaderboardRegionChange('global');
            }}
            onCreate={onCreateFromTrend
              ? (opportunity, rank) => {
                  reportTrendBoardCreateClick(opportunity.mechanicId, rank);
                  onCreateFromTrend(opportunity);
                }
              : undefined}
          />
        </div>
      )}

      {activeView === 'h5_playable' && h5Board && (
        <div
          id="om-game-boards-panel-h5_playable"
          role="tabpanel"
          aria-labelledby="om-game-boards-tab-h5_playable"
        >
          <GameBoardPanel
            board={h5Board}
            title={t('Playable H5')}
            subtitle={t('Curated H5 games ready to play instantly in-frame')}
            icon="gamepad-line"
            getTitle={getTitle}
            remixingGameId={remixingGameId}
            onOpen={entry => {
              reportLeaderboardClick(h5Board, entry.rank, entry.game);
              onOpen(entry.game);
            }}
          />
        </div>
      )}

      {activeView === 'studio_templates' && activeTemplateBoard && (
        <div
          id="om-game-boards-panel-studio_templates"
          role="tabpanel"
          aria-labelledby="om-game-boards-tab-studio_templates"
        >
          <GameBoardPanel
            board={activeTemplateBoard}
            title={t('Studio templates')}
            subtitle={t('Original OpenGame templates — click to play or remix in one click')}
            icon="sparkling-line"
            getTitle={getTitle}
            remixingGameId={remixingGameId}
            controls={
              <div className="om-game-board-controls">
                <div className="om-game-board-subtabs" role="group" aria-label={t('Sort studio templates')}>
                  {availableTemplateSorts.map(sortId => (
                    <Button
                      key={sortId}
                      variant="plain"
                      type="button"
                      className="om-game-boards-chip"
                      data-template-sort={sortId}
                      aria-pressed={activeTemplateSort === sortId}
                      onClick={() => {
                        setTemplateSort(sortId);
                        const nextBoard = boardsById.get(sortId);
                        if (nextBoard) reportLeaderboardChipClick(nextBoard);
                      }}
                    >
                      {t(STUDIO_TEMPLATE_SORT_META[sortId].label)}
                    </Button>
                  ))}
                </div>
              </div>
            }
            footnote={activeTemplateSort === 'market_trends' && hasRegionSamples
              ? t('Based on public chart samples')
              : undefined}
            onOpen={entry => {
              reportLeaderboardClick(activeTemplateBoard, entry.rank, entry.game);
              onOpen(entry.game);
            }}
            onRemix={handleRemix ? entry => handleRemix(activeTemplateBoard, entry) : undefined}
          />
        </div>
      )}
    </section>
  );
}

function GameBoardPanel({
  board,
  title,
  subtitle,
  icon,
  getTitle,
  remixingGameId,
  controls,
  footnote,
  onOpen,
  onRemix,
}: {
  board: GameLeaderboard;
  title: string;
  subtitle: string;
  icon: string;
  getTitle: (game: GameCard) => string;
  remixingGameId: string | null;
  controls?: React.ReactNode;
  footnote?: string;
  onOpen: (entry: LeaderboardEntry) => void;
  onRemix?: (entry: LeaderboardEntry) => void;
}) {
  const { locale } = useI18n();
  const ref = useRef<HTMLElement>(null);
  useCardImpressions(
    ref,
    board.id,
    true,
    board.data,
    () => {
      reportLeaderboardShown(board);
      return true;
    },
    'data-leaderboard-id',
  );

  return (
    <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={title}>
      <header ref={ref} className="om-game-board-header" data-leaderboard-id={board.id}>
        <div className="om-game-board-title-group">
          <h3>
            <RemixIcon name={icon} size={16} />
            <span>{title}</span>
            <span className="om-game-board-count">{formatPlays(board.entries.length, locale)}</span>
          </h3>
          <p className="om-game-board-subtitle">{subtitle}</p>
        </div>
      </header>
      {controls}
      <ol className="om-game-board-list">
        {board.entries.map(entry => (
          <li key={entry.game.id} value={entry.rank}>
            <LeaderboardRow
              entry={entry}
              title={getTitle(entry.game)}
              remixing={remixingGameId === entry.game.id}
              remixBusy={Boolean(remixingGameId)}
              onOpen={() => onOpen(entry)}
              onRemix={onRemix ? () => onRemix(entry) : undefined}
            />
          </li>
        ))}
      </ol>
      {footnote && <p className="om-game-boards-footnote">{footnote}</p>}
    </section>
  );
}

const distinctFallbackCoverPool: string[] = Array.from(
  new Set(
    [...Object.values(genreCovers), ...Object.values(settingCovers)].filter((url): url is string => Boolean(url)),
  ),
);

function fallbackCoverForGame(game: GameCard): string | null {
  if (!game.external?.embeddable || distinctFallbackCoverPool.length === 0) {
    return genreCovers[game.genre] ?? null;
  }
  let hash = 2166136261;
  for (const ch of game.id) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return distinctFallbackCoverPool[(hash >>> 0) % distinctFallbackCoverPool.length];
}

function LeaderboardRow({
  entry,
  title,
  remixing,
  remixBusy,
  onOpen,
  onRemix,
}: {
  entry: LeaderboardEntry;
  title: string;
  remixing: boolean;
  remixBusy: boolean;
  onOpen: () => void;
  onRemix?: () => void;
}) {
  const { t, locale } = useI18n();
  const externalMeta = getExternalPlayableMetaById(entry.game.id);
  const fallbackCover = fallbackCoverForGame(entry.game);
  const resolvedCover = coverUrl(entry.game);
  const directRemoteCover =
    externalMeta && isAllowedExternalCoverUrl(externalMeta.coverUrl, externalMeta.provider)
      ? externalMeta.coverUrl
      : resolvedCover && /^https:\/\//i.test(resolvedCover)
        ? resolvedCover
        : null;
  const coverKey = directRemoteCover ?? resolvedCover;
  const { directDegraded, proxyDegraded } = useExternalCoverOriginHealth(directRemoteCover);
  const proxyCover =
    externalMeta && isAllowedExternalCoverUrl(externalMeta.coverUrl, externalMeta.provider)
      ? externalCoverProxyUrl(entry.game.id)
      : null;
  const coverCandidates = useMemo(() => {
    const list: string[] = [];
    if (directRemoteCover && !directDegraded) list.push(directRemoteCover);
    if (proxyCover && !proxyDegraded) list.push(proxyCover);
    if (!directRemoteCover && !proxyCover && resolvedCover) list.push(resolvedCover);
    if (fallbackCover && !list.includes(fallbackCover)) list.push(fallbackCover);
    return list;
  }, [directDegraded, directRemoteCover, fallbackCover, proxyCover, proxyDegraded, resolvedCover]);
  const [coverFailures, setCoverFailures] = useState<{ key: string | null; failed: string[] }>({
    key: coverKey,
    failed: [],
  });
  const failedCovers = coverFailures.key === coverKey ? coverFailures.failed : [];
  const cover = coverCandidates.find(candidate => !failedCovers.includes(candidate)) ?? fallbackCover ?? null;
  const isRemoteCover = Boolean(cover && directRemoteCover && cover === directRemoteCover);
  const isProxyCover = Boolean(cover && proxyCover && cover === proxyCover);
  const eagerThumb = entry.rank <= 6;
  const highPriorityThumb = entry.rank <= 4;
  const metric = formatMetric(entry.metric, locale, t, entry.trendMeta);
  const remixBlocked = isExternalEmbedRemixBlocked(entry.game.id);
  const subtitle = entry.trendMeta
    ? `${t(MECHANIC_DESCRIPTORS[entry.trendMeta.mechanicId]?.title ?? entry.trendMeta.mechanicId)} · ${t('{value} chart hits', { value: entry.trendMeta.marketHits })}`
    : externalMeta
      ? externalMeta.providerLabel
      : leaderboardAuthor(entry.game).handle;
  const warmExternalOrigin = () => {
    if (entry.game.external?.embeddable) warmExternalGameOrigins(entry.game.external.url);
  };

  return (
    <div
      className="om-game-board-row"
      data-top={entry.rank <= 3 || undefined}
      data-provider={externalMeta?.provider}
      onPointerEnter={warmExternalOrigin}
    >
      <Button
        variant="plain"
        type="button"
        className="om-game-board-main"
        aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${t('Play {title}', { title })} · ${metric}`}
        onFocus={warmExternalOrigin}
        onClick={onOpen}
      >
        <span className="om-game-board-rank" aria-hidden="true">{entry.rank}</span>
        <span className="om-game-board-thumb" aria-hidden="true">
          {cover && (
            <img
              src={cover}
              alt=""
              width={52}
              height={52}
              loading={eagerThumb ? 'eager' : 'lazy'}
              fetchPriority={highPriorityThumb ? 'high' : undefined}
              decoding="async"
              referrerPolicy={isRemoteCover ? 'no-referrer' : undefined}
              onLoad={() => {
                if (isRemoteCover) reportExternalCoverOriginSuccess(directRemoteCover, 'direct');
                else if (isProxyCover) reportExternalCoverOriginSuccess(directRemoteCover, 'proxy');
              }}
              onError={() => {
                if (isRemoteCover) reportExternalCoverOriginFailure(directRemoteCover, 'direct');
                else if (isProxyCover) reportExternalCoverOriginFailure(directRemoteCover, 'proxy');
                if (cover) {
                  setCoverFailures(prev => {
                    const base = prev.key === coverKey ? prev.failed : [];
                    return base.includes(cover) ? prev : { key: coverKey, failed: [...base, cover] };
                  });
                }
              }}
            />
          )}
          <span className="om-game-board-thumb-badge" data-kind="game">
            <RemixIcon name="gamepad-line" size={11} />
          </span>
        </span>
        <span className="om-game-board-name">
          <strong>{title}</strong>
          <span className="om-game-board-metric" aria-hidden="true">{metric}</span>
          <span className="om-game-board-author" aria-hidden="true">{subtitle}</span>
        </span>
      </Button>
      {remixBlocked ? (
        <span className="om-game-board-action-wrap">
          <Button
            variant="plain"
            type="button"
            className="om-game-board-action"
            data-action="play"
            title={t('Play {title}', { title })}
            aria-label={t('Play {title}', { title })}
            onClick={onOpen}
          >
            <RemixIcon name="play-fill" size={12} />
            <span>{t('Play now')}</span>
          </Button>
        </span>
      ) : onRemix && !entry.game.multiplayer && (
        <span className="om-game-board-action-wrap">
          <Button
            variant="plain"
            type="button"
            className="om-game-board-action"
            data-action="remix"
            data-composer-source
            data-busy={remixing || undefined}
            disabled={remixBusy}
            title={`${t('Remix')}: ${title}`}
            aria-label={`${t('Remix')}: ${title}`}
            onClick={onRemix}
          >
            <RemixIcon name={remixing ? 'loader-4-line' : 'sparkling-line'} size={12} />
            <span>{t('Remix')}</span>
          </Button>
        </span>
      )}
    </div>
  );
}

export function formatMetric(
  metric: LeaderboardEntry['metric'],
  locale: string,
  t: (key: string, values?: Record<string, string | number>) => string,
  trendMeta?: LeaderboardEntry['trendMeta'],
) {
  switch (metric.unit) {
    case 'h5_source': return t(genreLabels[metric.value as keyof typeof genreLabels] ?? String(metric.value));
    case 'trend_heat': {
      const regionName = trendMeta ? t(REGION_LABELS[trendMeta.region]) : t('All regions');
      return t('{region} heat {value}', { region: regionName, value: metric.value });
    }
    case 'opportunity_gap': return t('Opportunity {value}', { value: metric.value });
    case 'genre': return t('Portrait · {genre}', { genre: t(genreLabels[metric.value as keyof typeof genreLabels] ?? String(metric.value)) });
    case 'date': {
      const date = new Date(String(metric.value));
      const label = Number.isNaN(date.getTime()) ? String(metric.value)
        : new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
      return t('Added {date}', { date: label });
    }
    case 'views': return t('{value} views', { value: formatPlays(Number(metric.value), locale) });
    case 'chart_rank': return t('Chart #{value}', { value: metric.value });
    case 'remixers': return t('{value} remixers', { value: formatPlays(Number(metric.value), locale) });
    case 'remixes': return t('{value} remixes', { value: formatPlays(Number(metric.value), locale) });
  }
}
