import { Button } from 'open-design-ui/button';
import { useMemo } from 'react';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { Tab, TabPanel, Tabs, TabsList } from '../../components/ui/Tabs';
import { HorizontalRail } from '../HorizontalRail';
import { send, slugField } from '../reporting';
import {
  communityHeat,
  communityHotTopics,
  communityTitle,
  clearCommunityEntryTarget,
  communityTopics,
  formatCommunityCount,
  formatCommunityDate,
  requestCommunityPost,
  requestCommunityTab,
  requestCommunityTopic,
  type CommunityFeedItem,
} from './gameCommunityFeedData';
import { communityCover, EXPLORE_COMMUNITY_BOARDS, exploreCommunityBoard, type ExploreCommunityBoardId, type ExploreCommunityEntry } from './gameCommunityExplore';
import './gameCommunityExplore.css';

const boardLabels: Record<ExploreCommunityBoardId, string> = {
  hot: 'Hot posts',
  earnings: 'Who earned what',
  platform: 'Platform programs',
  howto: 'Publishing how-tos',
  trend: 'Trending now',
};

type Lang = 'en' | 'zh-CN';

/** A picture from the original post in a fixed-ratio slot. It loads from the source's own host; a failed load leaves the slot's neutral tone. */
function PostCover({ src }: { src: string | null }) {
  return (
    <>
      <RemixIcon className="om-explore-community-cover-mark" name="image-line" size={20} aria-hidden="true" />
      {src && (
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={event => { event.currentTarget.hidden = true; }} />
      )}
    </>
  );
}

function PostMeta({ item }: { item: CommunityFeedItem }) {
  const { locale } = useI18n();
  const heat = communityHeat(item);
  return (
    <span className="om-explore-community-meta">
      <span className="om-explore-community-source">{item.sourceName}</span>
      <span aria-hidden="true">·</span>
      <span>{formatCommunityDate(item.publishedAt, locale)}</span>
      {heat > 0 && <span className="om-explore-community-heat"><RemixIcon name="fire-line" size={13} aria-hidden="true" />{formatCommunityCount(heat, locale)}</span>}
    </span>
  );
}

type OpenPost = (entry: ExploreCommunityEntry, board: ExploreCommunityBoardId) => void;

function BoardPanel({ board, lang, onOpenPost }: { board: ExploreCommunityBoardId; lang: Lang; onOpenPost: OpenPost }) {
  const { t } = useI18n();
  const data = useMemo(() => exploreCommunityBoard(board), [board]);
  if (!data) return null;
  const { lead, rest } = data;
  return (
    <div className="om-explore-community-board">
      <Button variant="plain" type="button" className="om-scene-tile om-explore-community-lead" data-community-post={lead.item.id} onClick={() => onOpenPost(lead, board)}>
        <span className="om-scene-tile-art">
          <PostCover src={communityCover(lead.item)} />
          <span className="om-story-rank" data-rank={lead.rank}>
            <span className="om-story-rank-label" aria-hidden="true">{'TOP '}<span>{lead.rank}</span></span>
            <span className="sr-only">{t('Rank {rank}', { rank: lead.rank })}</span>
          </span>
        </span>
        <span className="om-explore-community-lead-copy">
          <strong>{communityTitle(lead.item, lang)}</strong>
          <span className="om-explore-community-summary">{lead.item.summary[lang]}</span>
          <PostMeta item={lead.item} />
        </span>
      </Button>
      <ol className="om-explore-community-list">
        {rest.map(entry => (
          <li key={entry.item.id}>
            <Button variant="plain" type="button" className="om-explore-community-row" data-community-post={entry.item.id} onClick={() => onOpenPost(entry, board)}>
              <span className="om-explore-community-rank" data-top={entry.rank <= 3 || undefined}>{entry.rank}</span>
              <span className="om-explore-community-row-copy">
                <strong>{communityTitle(entry.item, lang)}</strong>
                <PostMeta item={entry.item} />
              </span>
              {communityCover(entry.item) && <span className="om-explore-community-thumb"><PostCover src={communityCover(entry.item)} /></span>}
            </Button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The Community entry on Explore: the same tabbed shelf as the sections around it, previewing real posts. A post
 * opens its detail inside the game page's Community tab, a topic opens the tab filtered to it, and "Open the community"
 * opens the tab itself.
 */
export function GameCommunityExploreSection({ onOpen }: { onOpen: () => void }) {
  const { t, locale } = useI18n();
  // Titles and summaries are editorial content written in two languages; other locales read English.
  const lang: Lang = locale === 'zh-CN' ? 'zh-CN' : 'en';
  const boards = useMemo(() => EXPLORE_COMMUNITY_BOARDS.filter(id => exploreCommunityBoard(id)), []);
  const topics = useMemo(() => communityHotTopics(undefined, undefined, 30, 4), []);

  const openPost: OpenPost = (entry, board) => {
    send('ui_click', {
      page_name: 'explore', area: 'explore_featured', element: 'open_post', position: entry.rank,
      ...slugField('news_item_id', entry.item.id), news_type: entry.item.type, news_source_type: entry.item.sourceType, ...slugField('filter_value', board),
    });
    requestCommunityPost(entry.item.id);
    onOpen();
  };
  const openTopic = (topicId: string, position: number) => {
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_news_topic', position, ...slugField('filter_value', topicId) });
    requestCommunityTopic(topicId);
    onOpen();
  };
  const openAll = () => {
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', studio_id: 'game', nav_target: 'community' });
    clearCommunityEntryTarget();
    requestCommunityTab();
    onOpen();
  };

  if (boards.length === 0) return null;
  const viewAll = (
    <Button variant="ghost" type="button" className="om-button h-auto" data-community-view-all onClick={openAll}>
      {t('Open the community')}<RemixIcon name="arrow-right-line" size={16} />
    </Button>
  );

  return (
    <section aria-labelledby="explore-game-community" data-game-community-explore>
      <Tabs defaultValue={boards[0]} className="om-explore-shelf" onValueChange={value => {
        send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'category_select', ...slugField('filter_value', String(value)), nav_target: 'community' });
      }}>
        <header className="om-discovery-heading">
          <h2 id="explore-game-community">{t('What people who make games are reading')}</h2>
          {viewAll}
        </header>
        <HorizontalRail label="What people who make games are reading" className="om-category-strip" viewportClassName="om-category-strip-viewport" plainArrows>
          <TabsList className="om-category-strip-track bg-transparent" aria-labelledby="explore-game-community">
            {boards.map(id => <Tab key={id} value={id} className="om-button om-filter-pill h-ctl font-medium">{t(boardLabels[id])}</Tab>)}
          </TabsList>
        </HorizontalRail>
        {boards.map(id => (
          <TabPanel key={id} value={id} className="om-route-surface">
            <BoardPanel board={id} lang={lang} onOpenPost={openPost} />
          </TabPanel>
        ))}
        {topics.length > 0 && (
          <div className="om-explore-community-topics" role="group" aria-label={t('Hot topics')}>
            <span className="om-explore-community-topics-label">{t('Hot topics')}</span>
            {topics.map((topic, index) => (
              <Button key={topic.id} variant="plain" type="button" className="om-explore-community-topic" data-community-topic={topic.id} onClick={() => openTopic(topic.id, index + 1)}>
                <span aria-hidden="true">#</span>{communityTopics[topic.id][lang]}
              </Button>
            ))}
          </div>
        )}
      </Tabs>
    </section>
  );
}
