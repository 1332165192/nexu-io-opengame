import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { coverUrl, formatPlays, genreCovers, genreLabels } from './gameCatalog';
import { buildGameLeaderboards, leaderboardAuthor, type GameLeaderboard, type LeaderboardEntry, type LeaderboardId } from './gameLeaderboardData';
import { reportLeaderboardChipClick, reportLeaderboardClick, reportLeaderboardShown, reportLeaderboardTabShown } from './gameTracking';
import './gameLeaderboards.css';

const boardCopy: Record<LeaderboardId, { title: string; formula: string; icon: string }> = {
  monetize: { title: 'WeChat Mini Game earners', formula: 'Portrait money-making templates suited to WeChat Mini Games, in recommended order', icon: 'gamepad-line' },
  new: { title: 'New games', formula: 'Most recently added first', icon: 'time-line' },
  social: { title: 'Viral on social', formula: "Views on the creator's original X post (2026-11-20)", icon: 'share-forward-line' },
  origin_earn: { title: 'Original hits', formula: 'Public chart position of the original game, not earnings on OpenGame', icon: 'bar-chart-box-line' },
  hot: { title: 'Trending', formula: 'People who remixed it in the last 7 days', icon: 'fire-line' },
  remix: { title: 'Most remixed', formula: 'Published remixes in the last 7 days', icon: 'file-copy-line' },
};

/** Boards shown in the first release, in display order; trending and remix boards wait for cloud remix data. */
const firstReleaseBoards: LeaderboardId[] = ['monetize', 'origin_earn', 'social', 'new'];

/**
 * The Leaderboards tab of Discover templates: a row of board chips above wide side-by-side ranked cards, one per
 * dimension. Boards without real data yet show sample values and say so in the card header.
 */
export function GameLeaderboards({ games, getTitle, onOpen }: {
  games: GameCard[];
  getTitle: (game: GameCard) => string;
  onOpen: (game: GameCard) => void;
}) {
  const { t } = useI18n();
  const boards = useMemo(() => buildGameLeaderboards(games).filter(board => firstReleaseBoards.includes(board.id) && board.entries.length)
    .sort((a, b) => firstReleaseBoards.indexOf(a.id) - firstReleaseBoards.indexOf(b.id)), [games]);
  const scroller = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<LeaderboardId | null>(null);
  // The tab mounts this component, so mounting is one tab view.
  useEffect(() => { reportLeaderboardTabShown(); }, []);
  // Chips jump to a board; on narrow screens only one board is visible at a time.
  const jump = (id: LeaderboardId) => {
    setCurrent(id);
    const node = scroller.current?.querySelector<HTMLElement>(`[data-board="${id}"]`);
    if (node && scroller.current) scroller.current.scrollTo({ left: node.offsetLeft - scroller.current.offsetLeft, behavior: 'smooth' });
  };
  if (!boards.length) return null;
  const active = current ?? boards[0].id;
  return <section className="om-game-boards" aria-label={t('Leaderboards')}>
    <div className="om-game-boards-chips" role="group" aria-label={t('Leaderboards')}>
      {boards.map(board => <Button key={board.id} variant="plain" type="button" className="om-game-boards-chip" aria-pressed={active === board.id} onClick={() => { reportLeaderboardChipClick(board); jump(board.id); }}>{t(boardCopy[board.id].title)}</Button>)}
    </div>
    <div ref={scroller} className="om-game-boards-scroll">
      {boards.map(board =>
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
  // Exposure: the board's header fully on screen for one second while the page is visible, once per visit. A whole
  // board is taller than short windows, so the header stands in for it.
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    let timer = 0, reported = false, inView = false;
    const schedule = () => {
      window.clearTimeout(timer);
      if (reported || !inView || document.visibilityState !== 'visible') return;
      timer = window.setTimeout(() => { reported = true; reportLeaderboardShown(board); observer.disconnect(); }, 1000);
    };
    // The callback also fires when the header leaves the screen, so check the ratio, not just intersection.
    const observer = new IntersectionObserver(([entry]) => { inView = Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.99); schedule(); }, { threshold: [0, 0.99] });
    observer.observe(node);
    document.addEventListener('visibilitychange', schedule);
    return () => { window.clearTimeout(timer); observer.disconnect(); document.removeEventListener('visibilitychange', schedule); };
  }, [board.id, board.data]);
  return <section className="om-game-board" data-board={board.id} data-data={board.data} aria-label={t(copy.title)}>
    <header ref={ref} className="om-game-board-header">
      <h3><RemixIcon name="sparkling-line" size={14} />{t(copy.title)}<RemixIcon name="sparkling-line" size={14} /></h3>
    </header>
    <ol className="om-game-board-list">
      {board.entries.map(entry => <li key={entry.game.id}>
        <LeaderboardRow entry={entry} title={getTitle(entry.game)} onOpen={() => onOpen(entry)} />
      </li>)}
    </ol>
    <p className="om-game-board-formula">{t(copy.formula)}</p>
  </section>;
}

function LeaderboardRow({ entry, title, onOpen }: { entry: LeaderboardEntry; title: string; onOpen: () => void }) {
  const { t, locale } = useI18n();
  const cover = coverUrl(entry.game) ?? genreCovers[entry.game.genre];
  const metric = formatMetric(entry.metric, locale, t);
  const author = leaderboardAuthor(entry.game);
  return <Button variant="plain" className="om-game-board-row" data-top={entry.rank <= 3 || undefined}
    aria-label={`${t('Rank {rank}', { rank: entry.rank })} · ${t('Play {title}', { title })} · ${metric}`} onClick={onOpen}>
    <span className="om-game-board-rank" aria-hidden="true">{entry.rank}</span>
    <span className="om-game-board-thumb" aria-hidden="true">{cover && <img src={cover} alt="" loading="lazy" decoding="async" />}</span>
    <span className="om-game-board-name">
      <strong>{title}</strong>
      <span className="om-game-board-metric" aria-hidden="true">{metric}</span>
      {/* The creator. Template creators are sample handles until the rankings API returns real authors. */}
      <span className="om-game-board-author" data-mock={author.mock || undefined} aria-hidden="true">{author.handle}</span>
    </span>
  </Button>;
}

export function formatMetric(metric: LeaderboardEntry['metric'], locale: string, t: (key: string, values?: Record<string, string | number>) => string) {
  switch (metric.unit) {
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
