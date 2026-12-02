import { Button } from 'open-design-ui/button';
import { useMemo, useRef, useState } from 'react';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useCardImpressions } from '../useTemplateImpressions';
import { formatPlays } from './gameCatalog';
import { MECHANIC_DESCRIPTORS } from './gameMarketTrends';
import { reportTrendBoardShown } from './gameTracking';
import {
  DEFAULT_TREND_BOARD_PAGE_SIZE,
  filterAndPaginateTrendBoard,
  formatTrendPlatformLabel,
  resolveTrendBoardMechanicId,
  TREND_BOARD_GENRE_LABELS,
  TREND_BOARD_REGION_LABELS,
  TREND_BOARD_REGION_OPTIONS,
  TREND_BOARD_TIERS,
  trendBoardItemToOpportunity,
  type ProductTrendBoardCatalog,
  type ProductTrendBoardItem,
  type ProductTrendBoardTier,
  type TrendBoardLoadStatus,
  type TrendBoardRegionFilter,
} from './gameTrendBoard';
import type { OpportunitySelection } from './GameLeaderboards';
import './marketTrendBoard.css';

interface MarketTrendBoardSectionProps {
  catalog: ProductTrendBoardCatalog;
  status: TrendBoardLoadStatus;
  onCreate?: (opportunity: OpportunitySelection, rank: number) => void;
  pageSize?: number;
  showEmptyFallback?: boolean;
  region?: TrendBoardRegionFilter;
  onResetRegion?: () => void;
}

export function MarketTrendBoardSection({
  catalog,
  status,
  onCreate,
  pageSize = DEFAULT_TREND_BOARD_PAGE_SIZE,
  showEmptyFallback = false,
  region: controlledRegion,
  onResetRegion,
}: MarketTrendBoardSectionProps) {
  const { t, locale } = useI18n();
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [tier, setTier] = useState<ProductTrendBoardTier | 'all'>('all');
  const [localRegion, setLocalRegion] = useState<TrendBoardRegionFilter>('all');
  const [query, setQuery] = useState('');
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: 'all|all|', page: 1 });

  const region = controlledRegion ?? localRegion;
  const filterKey = `${tier}|${region}|${query}`;
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (nextPage: number) => setPageState({ key: filterKey, page: nextPage });

  const hasItems = catalog.items.length > 0;
  useCardImpressions(
    headerRef,
    'trend_board',
    hasItems,
    'live',
    () => {
      reportTrendBoardShown();
      return true;
    },
    'data-leaderboard-id',
  );

  const pageData = useMemo(
    () => filterAndPaginateTrendBoard(catalog.items, { tier, region, query, page, pageSize }),
    [catalog.items, page, pageSize, query, region, tier],
  );

  const regionOptions = useMemo<SelectOption[]>(
    () => TREND_BOARD_REGION_OPTIONS.map(option => {
      const count = pageData.regionCounts[option];
      const label = t(TREND_BOARD_REGION_LABELS[option]);
      return {
        value: option,
        label: count > 0 ? `${label} (${formatPlays(count, locale)})` : label,
        icon: <RemixIcon name="global-line" size={13} />,
      };
    }),
    [locale, pageData.regionCounts, t],
  );

  if (status === 'loading' && !hasItems) {
    return (
      <section
        className="om-trend-board"
        aria-label={t('Live global trend board')}
        aria-busy="true"
        data-trend-board-status="loading"
      >
        <div className="om-trend-board-head">
          <div className="om-trend-board-title-group">
            <h3 className="om-trend-board-title">
              <RemixIcon name="fire-line" size={16} />
              <span>{t('Live global trend board')}</span>
            </h3>
            <p className="om-trend-board-subtitle">
              {t('Multi-platform games ranked by 7-day trend momentum — pick any direction to build a 100% original game')}
            </p>
          </div>
        </div>
        <div className="om-trend-board-grid" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="om-trend-board-skeleton-row" />
          ))}
        </div>
      </section>
    );
  }

  if (!hasItems) {
    if (!showEmptyFallback) return null;
    return (
      <section
        id="om-live-trend-board"
        className="om-trend-board"
        aria-label={t('Live global trend board')}
        data-board="trend_board"
        data-trend-board-status={status}
      >
        <div className="om-trend-board-empty" role="status">
          <span>{t('Live trend board is unavailable offline.')}</span>
        </div>
      </section>
    );
  }

  const goToPage = (nextPage: number) => {
    setPage(nextPage);
    const node = sectionRef.current;
    if (!node || typeof node.scrollIntoView !== 'function') return;
    const reduced = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
  };

  const resetFilters = () => {
    setTier('all');
    if (controlledRegion === undefined) {
      setLocalRegion('all');
    } else if (controlledRegion !== 'all') {
      onResetRegion?.();
    }
    setQuery('');
    setPageState({ key: 'all|all|', page: 1 });
  };

  const tierChoices: Array<{ value: ProductTrendBoardTier | 'all'; label: string }> = [
    { value: 'all', label: t('All') },
    ...TREND_BOARD_TIERS.map(value => ({ value, label: value })),
  ];

  return (
    <section
      ref={sectionRef}
      id="om-live-trend-board"
      className="om-trend-board"
      aria-label={t('Live global trend board')}
      data-board="trend_board"
      data-trend-board-status="ready"
    >
      <header ref={headerRef} className="om-trend-board-head" data-leaderboard-id="trend_board">
        <div className="om-trend-board-title-group">
          <h3 className="om-trend-board-title">
            <RemixIcon name="fire-line" size={16} />
            <span>{t('Live global trend board')}</span>
            <span className="om-trend-board-count">
              {formatPlays(pageData.tierCounts.all, locale)}
            </span>
          </h3>
          <p className="om-trend-board-subtitle">
            {t('Multi-platform games ranked by 7-day trend momentum — pick any direction to build a 100% original game')}
          </p>
        </div>
        {catalog.snapshotDate && (
          <span className="om-trend-board-snapshot">
            {t('Updated {date}', { date: catalog.snapshotDate })}
          </span>
        )}
      </header>

      <div className="om-trend-board-controls">
        <div className="om-trend-board-tiers" role="group" aria-label={t('Filter by tier')}>
          {tierChoices.map(choice => (
            <Button
              key={choice.value}
              variant="plain"
              type="button"
              className="om-trend-board-tier-chip"
              data-tier-filter={choice.value}
              aria-pressed={tier === choice.value}
              onClick={() => {
                setTier(choice.value);
              }}
            >
              <span>{choice.label}</span>
              <span className="om-trend-board-chip-num">{pageData.tierCounts[choice.value]}</span>
            </Button>
          ))}
        </div>

        <div className="om-trend-board-filters">
          {controlledRegion === undefined && (
            <Select
              label={t('Filter trend board by region')}
              value={region}
              options={regionOptions}
              className="om-trend-board-region-select"
              onCommit={next => {
                setLocalRegion(next as TrendBoardRegionFilter);
              }}
            />
          )}
          <div className="om-trend-board-search">
            <RemixIcon name="search-line" size={14} />
            <input
              type="search"
              data-panel-search-input
              value={query}
              placeholder={t('Search games, platforms, or genres')}
              aria-label={t('Search trend board')}
              onChange={event => {
                setQuery(event.target.value);
              }}
            />
            {query && (
              <Button
                variant="plain"
                type="button"
                className="om-trend-board-search-clear"
                aria-label={t('Clear search')}
                onClick={() => {
                  setQuery('');
                }}
              >
                <RemixIcon name="close-line" size={13} />
              </Button>
            )}
          </div>
        </div>
      </div>

      {pageData.items.length === 0 ? (
        <div className="om-trend-board-empty" role="status">
          <span>{t('No games match the current filters.')}</span>
          <Button
            variant="plain"
            type="button"
            className="om-trend-board-reset"
            onClick={resetFilters}
          >
            {t('Reset filters')}
          </Button>
        </div>
      ) : (
        <ol className="om-trend-board-grid" start={pageData.items[0]?.rank ?? 1}>
          {pageData.items.map(({ rank, item }) => (
            <li key={item.canonicalId} value={rank}>
              <TrendBoardRow
                rank={rank}
                item={item}
                onCreate={onCreate
                  ? () => {
                      const opp = trendBoardItemToOpportunity(item, locale);
                      onCreate({ ...opp, title: t(opp.title) }, rank);
                    }
                  : undefined}
              />
            </li>
          ))}
        </ol>
      )}

      <footer className="om-trend-board-footer">
        <span className="om-trend-board-range">
          {pageData.filteredCount === 0
            ? t('0 games')
            : t('Showing {start}–{end} of {total}', {
                start: pageData.startIndex + 1,
                end: pageData.endIndex,
                total: pageData.filteredCount,
              })}
        </span>
        {pageData.totalPages > 1 && (
          <nav className="om-trend-board-pager" aria-label={t('Trend board pagination')}>
            <Button
              variant="plain"
              type="button"
              className="om-trend-board-page-btn"
              data-pager="prev"
              disabled={pageData.page <= 1}
              onClick={() => goToPage(pageData.page - 1)}
            >
              <RemixIcon name="arrow-left-s-line" size={14} />
              <span>{t('Previous')}</span>
            </Button>
            <span className="om-trend-board-page-label">
              {t('Page {page} of {total}', { page: pageData.page, total: pageData.totalPages })}
            </span>
            <Button
              variant="plain"
              type="button"
              className="om-trend-board-page-btn"
              data-pager="next"
              disabled={pageData.page >= pageData.totalPages}
              onClick={() => goToPage(pageData.page + 1)}
            >
              <span>{t('Next')}</span>
              <RemixIcon name="arrow-right-s-line" size={14} />
            </Button>
          </nav>
        )}
      </footer>
    </section>
  );
}

function TrendBoardRow({
  rank,
  item,
  onCreate,
}: {
  rank: number;
  item: ProductTrendBoardItem;
  onCreate?: () => void;
}) {
  const { t } = useI18n();
  const [failedIconUrl, setFailedIconUrl] = useState<string | null>(null);
  const showIcon = Boolean(item.iconUrl && failedIconUrl !== item.iconUrl);
  const mechanicId = resolveTrendBoardMechanicId(item);
  const genreLabel = t(TREND_BOARD_GENRE_LABELS[mechanicId] ?? MECHANIC_DESCRIPTORS[mechanicId]?.title ?? mechanicId);
  const platformLabel = formatTrendPlatformLabel(item.primaryPlatform);
  const monogram = item.title.trim().charAt(0).toUpperCase() || '?';

  return (
    <div
      className="om-trend-board-row"
      data-trend-item={item.canonicalId}
      data-tier={item.tier}
      data-top={rank <= 3 || undefined}
    >
      <span className="om-trend-board-rank" aria-hidden="true">
        {rank}
      </span>
      <span className="om-trend-board-thumb" aria-hidden="true">
        {showIcon ? (
          <img
            src={item.iconUrl!}
            alt=""
            width={44}
            height={44}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailedIconUrl(item.iconUrl)}
          />
        ) : (
          <span>{monogram}</span>
        )}
      </span>
      <div className="om-trend-board-info">
        <div className="om-trend-board-name-line">
          <span className="om-trend-board-tier" data-tier={item.tier}>
            {item.tier}
          </span>
          <strong className="om-trend-board-name" title={item.title}>
            {item.title}
          </strong>
          {item.isNewEntry ? (
            <span className="om-trend-board-delta" data-kind="new">
              {t('New')}
            </span>
          ) : item.rankDelta7d !== null && item.rankDelta7d > 0 ? (
            <span className="om-trend-board-delta" data-kind="up">
              +{item.rankDelta7d}
            </span>
          ) : null}
        </div>
        <div className="om-trend-board-meta">
          <span className="om-trend-board-meta-item">{genreLabel}</span>
          <span className="om-trend-board-meta-sep" aria-hidden="true">·</span>
          <span className="om-trend-board-meta-item">{platformLabel}</span>
          <span className="om-trend-board-meta-sep" aria-hidden="true">·</span>
          <span className="om-trend-board-meta-item">
            {t('7D {score}', { score: item.trendScore7d.toFixed(1) })}
          </span>
        </div>
      </div>
      {onCreate && (
        <Button
          variant="plain"
          type="button"
          className="om-trend-board-cta"
          title={`${t('Create original')}: ${genreLabel}`}
          aria-label={`${t('Rank {rank}', { rank })} · ${t('Create original')}: ${genreLabel} (${item.title})`}
          onClick={onCreate}
        >
          <RemixIcon name="flashlight-line" size={12} />
          <span>{t('Create original')}</span>
        </Button>
      )}
    </div>
  );
}
