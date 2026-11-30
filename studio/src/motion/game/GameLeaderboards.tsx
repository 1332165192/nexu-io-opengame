import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { coverUrl, formatPlays, genreCovers } from './gameCatalog';
import { buildGameLeaderboards, type GameLeaderboard, type LeaderboardEntry, type LeaderboardId } from './gameLeaderboardData';
import { reportLeaderboardClick, reportLeaderboardShown } from './gameTracking';
import './gameLeaderboards.css';

const boardCopy: Record<LeaderboardId, { title: string; formula: string; icon: string }> = {
  new: { title: 'New games', formula: 'Most recently added first', icon: 'time-line' },
  social: { title: 'Viral on social', formula: "Views on the creator's original X post (2026-11-20)", icon: 'share-forward-line' },
  origin_earn: { title: 'Original hits', formula: 'Public chart position of the original game, not earnings on OpenGame', icon: 'bar-chart-box-line' },
  hot: { title: 'Trending', formula: 'People who remixed it in the last 7 days', icon: 'fire-line' },
  remix: { title: 'Most remixed', formula: 'Published remixes in the last 7 days', icon: 'file-copy-line' },
};

/**
 * Side-by-side ranked columns above the game templates, one per dimension (new, social views, original hits,
 * trending, remixes). Boards without real data yet show sample values and say so in the column header.
 */
export function GameLeaderboards({ games, getTitle, onOpen }: {
  games: GameCard[];
  getTitle: (game: GameCard) => string;
  onOpen: (game: GameCard) => void;
}) {
  const { t } = useI18n();
  const boards = useMemo(() => buildGameLeaderboards(games), [games]);
  if (!boards.some(board => board.entries.length)) return null;
  return <section className="om-game-boards" aria-label={t('Leaderboards')}>
    <header className="om-game-boards-header">
      <h2 className="om-title"><RemixIcon name="bar-chart-box-line" size={18} />{t('Leaderboards')}</h2>
      <p className="om-muted">{t('Ranked by different signals. Open a game to play it.')}</p>
    </header>
    <div className="om-game-boards-scroll">
      {boards.filter(board => board.entries.length).map(board =>
        <LeaderboardColumn key={board.id} board={board} getTitle={getTitle} onOpen={(entry) => { reportLeaderboardClick(board, entry.rank, entry.game); onOpen(entry.game); }} />)}
    </div>
  </section>;
}

function LeaderboardColumn({ board, getTitle, onOpen }: {
  board: GameLeaderboard;
  getTitle: (game: GameCard) => string;
  onOpen: (entry: LeaderboardEntry) => void;
}) {
  const { t } = useI18n();
  const copy = boardCopy[board.id];
  const ref = useRef<HTMLElement>(null);
  // Exposure: at least half of the column on screen for one second while the page is visible, once per visit.
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    let timer = 0, reported = false, inView = false;
    const schedule = () => {
      window.clearTimeout(timer);
      if (reported || !inView || document.visibilityState !== 'visible') return;
      timer = window.setTimeout(() => { reported = true; reportLeaderboardShown(board); observer.disconnect(); }, 1000);
    };
    // The callback also fires when the column drops back below half, so check the ratio, not just intersection.
    const observer = new IntersectionObserver(([entry]) => { inView = Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.5); schedule(); }, { threshold: 0.5 });
    observer.observe(node);
    document.addEventListener('visibilitychange', schedule);
    return () => { window.clearTimeout(timer); observer.disconnect(); document.removeEventListener('visibilitychange', schedule); };
  }, [board.id, board.data]);
  return <section ref={ref} className="om-game-board" data-board={board.id} data-data={board.data} aria-label={t(copy.title)}>
    <header className="om-game-board-header">
      <h3><RemixIcon name={copy.icon} size={16} />{t(copy.title)}</h3>
      {board.data === 'mock' && <Tooltip label={t('Sample values until real data is available. This is not a real ranking.')} wrap>
        <span className="om-game-board-mock" tabIndex={0}>{t('Sample data')}</span>
      </Tooltip>}
    </header>
    <p className="om-game-board-formula">{t(copy.formula)}</p>
    <ol className="om-game-board-list">
      {board.entries.map(entry => <li key={entry.game.id}>
        <LeaderboardRow entry={entry} title={getTitle(entry.game)} onOpen={() => onOpen(entry)} />
      </li>)}
    </ol>
  </section>;
}

function LeaderboardRow({ entry, title, onOpen }: { entry: LeaderboardEntry; title: string; onOpen: () => void }) {
  const { t, locale } = useI18n();
  const cover = coverUrl(entry.game) ?? genreCovers[entry.game.genre];
  const metric = formatMetric(entry.metric, locale, t);
  return <Button variant="plain" className="om-game-board-row" data-top={entry.rank <= 3 || undefined}
    aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${t('Play {title}', { title })} · ${metric}`} onClick={onOpen}>
    <span className="om-game-board-rank" aria-hidden="true">{entry.rank}</span>
    <span className="om-game-board-thumb" aria-hidden="true">{cover && <img src={cover} alt="" loading="lazy" decoding="async" />}</span>
    <span className="om-game-board-name">
      <strong>{title}</strong>
      <span className="om-game-board-metric" aria-hidden="true">{metric}</span>
    </span>
  </Button>;
}

export function formatMetric(metric: LeaderboardEntry['metric'], locale: string, t: (key: string, values?: Record<string, string | number>) => string) {
  switch (metric.unit) {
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
