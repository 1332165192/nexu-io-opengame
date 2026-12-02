import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useState } from 'react';
import { PlatformIcon } from '../../../../packages/design-system/react/PlatformIcon';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  COMMUNITY_FEED_TYPES,
  COMMUNITY_FOLLOW_KEY,
  communityFeed,
  communityFeedFacet,
  communityFeedTypeCounts,
  communityGamePlatformLabels,
  communityHeat,
  communityHotPosts,
  communityHotTopics,
  communityList,
  communityRegionLabels,
  communityTopics,
  formatCommunityCount,
  formatCommunityDate,
  formatCommunityDay,
  newCommunityItemIds,
  newestCommunityAddedAt,
  readCommunitySeenIds,
  readFollowedCommunities,
  writeCommunitySeenIds,
  writeFollowedCommunities,
  type CommunityFeedGamePlatform,
  type CommunityFeedItem,
  type CommunityFeedType,
} from './gameCommunityFeedData';
import {
  reportCommunityCreateClick,
  reportCommunityFilter,
  reportCommunityFollow,
  reportCommunityShowMore,
  reportCommunityShown,
  reportCommunitySourceClick,
  reportCommunityTopicClick,
} from './gameTracking';
import './gameCommunityFeed.css';

const typeCopy: Record<CommunityFeedType, { label: string; icon: string }> = {
  earnings: { label: 'Who earned what', icon: 'money-cny-circle-line' },
  platform: { label: 'Platform programs', icon: 'gamepad-line' },
  howto: { label: 'Publishing how-tos', icon: 'book-open-line' },
  trend: { label: 'Trending now', icon: 'fire-line' },
};
const sourceTypeLabels: Record<CommunityFeedItem['sourceType'], string> = {
  primary: 'First-hand post',
  official: 'Official source',
  reported: 'Media report',
};
// Platform artwork the design system ships; the others show their initial on a neutral tile.
const platformArtwork: Partial<Record<CommunityFeedGamePlatform, 'wechat-minigame' | 'douyin' | 'telegram'>> = {
  wechat: 'wechat-minigame',
  douyin: 'douyin',
  telegram: 'telegram',
};

const PAGE_SIZE = 10;

type Scope = 'all' | 'following';
type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** What the composer is seeded with when a reader wants to make a game from an item. */
export type CommunityCreateRequest = { item: CommunityFeedItem; prompt: string };

/**
 * The Community tab of Discover templates. A strip of communities (the game platforms posts are about) sits above
 * a single-column feed of sourced posts with their pictures; beside the feed are the hot topics and the communities
 * a reader can follow. Each post is our own short summary linking to the original, with one action that starts a
 * new game from it.
 */
export function GameCommunityFeed({ onCreate, items: source }: {
  onCreate?: (request: CommunityCreateRequest) => void;
  /** Items to show instead of the bundled list (the future API response, and tests). */
  items?: CommunityFeedItem[];
}) {
  const { t: translate, locale } = useI18n();
  // Labels shared with other screens (Community, Region, Global, China) read differently here, so every string
  // asks for this placement first and falls back to the shared entry.
  const t = useMemo<Translate>(() => (key, vars) => translate(key, vars, 'game community'), [translate]);
  // Titles, summaries and topic names are editorial content written in two languages; other locales read English.
  const lang = locale === 'zh-CN' ? 'zh-CN' : 'en';

  const [scope, setScope] = useState<Scope>('all');
  const [type, setType] = useState<CommunityFeedType | 'all'>('all');
  const [community, setCommunity] = useState('all');
  const [region, setRegion] = useState('all');
  const [topicId, setTopicId] = useState('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [following, setFollowing] = useState(() => readFollowedCommunities());
  const [board, setBoard] = useState<'posts' | 'topics'>('posts');
  const [boardDays, setBoardDays] = useState<7 | 30>(30);

  const items = useMemo(
    () => communityFeed({ type, gamePlatform: community, region, topicId, following: scope === 'following' ? following : null }, source),
    [type, community, region, topicId, scope, following, source],
  );
  const typeCounts = useMemo(() => communityFeedTypeCounts(source), [source]);
  const communities = useMemo(() => communityList(source), [source]);
  const hotTopics = useMemo(() => communityHotTopics(source, undefined, boardDays), [source, boardDays]);
  const hotPosts = useMemo(() => communityHotPosts(source, undefined, boardDays), [source, boardDays]);
  const shown = items.slice(0, visibleCount);

  // What was new is fixed when the tab opens, so the marks stay put while the reader scrolls and filters.
  const [seenIds] = useState(() => readCommunitySeenIds());
  const newIds = useMemo(() => newCommunityItemIds(seenIds, source), [seenIds, source]);
  const newestAddedAt = useMemo(() => newestCommunityAddedAt(source), [source]);

  useEffect(() => {
    reportCommunityShown(typeCounts.all, newIds.size);
    writeCommunitySeenIds(source);
  }, [typeCounts.all, newIds.size, source]);

  // Follows changed in another tab show up here without a reload.
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === null || event.key === COMMUNITY_FOLLOW_KEY) setFollowing(readFollowedCommunities()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const regionOptions = useMemo<SelectOption[]>(() => [
    { value: 'all', label: t('All regions') },
    ...communityFeedFacet('region', source).map(value => ({ value, label: regionLabel(value, t) })),
  ], [t, source]);

  const resetPage = () => setVisibleCount(PAGE_SIZE);
  const pickCommunity = (id: string) => { setCommunity(id); resetPage(); reportCommunityFilter('platform', id); };
  const pickType = (next: CommunityFeedType | 'all') => { setType(next); resetPage(); reportCommunityFilter('type', next); };
  const pickScope = (next: Scope) => { setScope(next); resetPage(); reportCommunityFilter('scope', next); };
  const pickTopic = (id: string, position: number) => {
    setTopicId(current => (current === id ? 'all' : id));
    resetPage();
    reportCommunityTopicClick(id, position);
  };
  const clearFilters = () => {
    setScope('all'); setType('all'); setCommunity('all'); setRegion('all'); setTopicId('all'); resetPage();
    reportCommunityFilter('type', 'reset');
  };
  const toggleFollow = (id: string) => {
    // Apply the one change to what is stored now, so a follow made in another tab is not overwritten.
    const next = readFollowedCommunities();
    const follow = !following.has(id);
    if (follow) next.add(id); else next.delete(id);
    setFollowing(next);
    writeFollowedCommunities(next);
    reportCommunityFollow(id, follow);
  };

  const create = (item: CommunityFeedItem, position: number) => {
    reportCommunityCreateClick(item, position);
    const title = item.title[lang];
    const platform = platformName(item.gamePlatform, t);
    const prompt = item.type === 'platform' || item.type === 'howto'
      ? t('Make an original mini game that is ready to publish on {platform}. Context I just read: {title}', { platform, title })
      : t('Make an original mini game inspired by this: {title}. Use your own art, names and levels.', { title });
    onCreate?.({ item, prompt });
  };

  const emptyFollowing = scope === 'following' && following.size === 0;

  return (
    <section className="om-game-community" aria-label={t('Community')} data-game-community>
      <div className="om-game-community-strip" role="group" aria-label={t('Communities')}>
        <Button variant="plain" type="button" className="om-game-community-strip-item" aria-pressed={community === 'all'} onClick={() => pickCommunity('all')}>
          <span className="om-game-community-avatar" data-size="lg" aria-hidden="true"><RemixIcon name="group-line" size={20} /></span>
          <span className="om-game-community-strip-name">{t('All')}</span>
        </Button>
        {communities.map(entry => (
          <Button
            key={entry.id}
            variant="plain"
            type="button"
            className="om-game-community-strip-item"
            aria-pressed={community === entry.id}
            onClick={() => pickCommunity(entry.id)}
          >
            <CommunityAvatar platform={entry.id} label={platformName(entry.id, t)} size="lg" />
            <span className="om-game-community-strip-name">{platformName(entry.id, t)}</span>
          </Button>
        ))}
      </div>

      <div className="om-game-community-layout">
        <div className="om-game-community-main">
          <div className="om-game-community-toolbar">
            <div className="om-game-community-chips" role="group" aria-label={t('Content type')}>
              <Button variant="plain" type="button" className="om-game-community-chip" aria-pressed={scope === 'all' && type === 'all'}
                onClick={() => { if (scope !== 'all') pickScope('all'); if (type !== 'all') pickType('all'); }}>
                <span>{t('For you')}</span>
              </Button>
              <Button variant="plain" type="button" className="om-game-community-chip" aria-pressed={scope === 'following'} onClick={() => pickScope(scope === 'following' ? 'all' : 'following')}>
                <span>{t('Following')}</span>
                {following.size > 0 && <span className="om-game-community-chip-count">{following.size}</span>}
              </Button>
              {COMMUNITY_FEED_TYPES.filter(entry => typeCounts[entry] > 0).map(entry => (
                <Button key={entry} variant="plain" type="button" className="om-game-community-chip" aria-pressed={type === entry} onClick={() => pickType(type === entry ? 'all' : entry)}>
                  <RemixIcon name={typeCopy[entry].icon} size={14} />
                  <span>{t(typeCopy[entry].label)}</span>
                </Button>
              ))}
            </div>
            <Select
              label={t('Region')}
              value={region}
              options={regionOptions}
              className="om-game-community-select"
              onCommit={next => { setRegion(next); resetPage(); reportCommunityFilter('region', next); }}
            />
          </div>

          {(topicId !== 'all' || newIds.size > 0 || newestAddedAt) && (
            <p className="om-game-community-fresh">
              {topicId !== 'all' && communityTopics[topicId] && (
                <Button variant="plain" type="button" className="om-game-community-topic-chip" onClick={() => { setTopicId('all'); resetPage(); reportCommunityFilter('topic', 'all'); }}>
                  <span># {communityTopics[topicId][lang]}</span>
                  <RemixIcon name="close-line" size={12} />
                </Button>
              )}
              {newestAddedAt && <span>{t('Updated {date}', { date: formatCommunityDay(newestAddedAt, locale) })}</span>}
              {newIds.size > 0 && <span className="om-game-community-tag" data-tone="new">{t('New since your last visit: {count}', { count: newIds.size })}</span>}
            </p>
          )}

          {items.length === 0 ? (
            <div className="om-game-community-empty">
              <p>{emptyFollowing ? t('Follow a community to build your own feed.') : t('Nothing matches these filters yet.')}</p>
              <Button variant="plain" type="button" className="om-game-community-action" onClick={clearFilters}>
                {emptyFollowing ? t('See all posts') : t('Clear filters')}
              </Button>
            </div>
          ) : (
            <ol className="om-game-community-list">
              {shown.map((item, index) => (
                <li key={item.id} className="om-game-community-card" data-community-item={item.id} data-type={item.type}>
                  <h3 className="om-game-community-title">
                    {/* The title link stretches over the whole card, so a click anywhere on it opens the original. */}
                    <a
                      className="om-game-community-open"
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => reportCommunitySourceClick(item, index + 1)}
                    >
                      {item.title[lang]}
                    </a>
                    {newIds.has(item.id) && <span className="om-game-community-tag" data-tone="new">{t('New')}</span>}
                  </h3>
                  <p className="om-game-community-summary">{item.summary[lang]}</p>
                  {item.images && item.images.length > 0 && (
                    <a
                      className="om-game-community-gallery"
                      data-count={Math.min(item.images.length, 3)}
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('Open the original post')}
                      onClick={() => reportCommunitySourceClick(item, index + 1)}
                    >
                      {item.images.slice(0, 3).map((src, imageIndex) => (
                        <span key={src} className="om-game-community-shot">
                          <img
                            src={src}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={event => { event.currentTarget.parentElement?.setAttribute('data-broken', ''); }}
                          />
                          {imageIndex === 2 && item.images!.length > 3 && <span className="om-game-community-shot-more">+{item.images!.length - 3}</span>}
                        </span>
                      ))}
                    </a>
                  )}
                  <div className="om-game-community-foot">
                    <span className="om-game-community-tag" data-tone="type">
                      <RemixIcon name={typeCopy[item.type].icon} size={12} />
                      {t(typeCopy[item.type].label)}
                    </span>
                    <span className="om-game-community-tag">{platformName(item.gamePlatform, t)}</span>
                    <span className="om-game-community-tag">{regionLabel(item.region, t)}</span>
                    {item.selfReported && <span className="om-game-community-tag" data-tone="caution">{t('Self-reported')}</span>}
                    <span className="om-game-community-origin">
                      {item.sourceName} · <time dateTime={item.publishedAt}>{formatCommunityDate(item.publishedAt, locale)}</time>
                    </span>
                    <span className="om-game-community-counts" title={item.engagement ? t('Read on the original on {date}', { date: item.engagement.readAt }) : undefined}>
                      {typeof item.engagement?.views === 'number' && item.engagement.views > 0 && (
                        <span><RemixIcon name="eye-line" size={13} />{formatCommunityCount(item.engagement.views, locale)}</span>
                      )}
                      {typeof item.engagement?.comments === 'number' && item.engagement.comments > 0 && (
                        <span><RemixIcon name="chat-1-line" size={13} />{formatCommunityCount(item.engagement.comments, locale)}</span>
                      )}
                      {typeof item.engagement?.likes === 'number' && item.engagement.likes > 0 && (
                        <span><RemixIcon name="thumb-up-line" size={13} />{formatCommunityCount(item.engagement.likes, locale)}</span>
                      )}
                    </span>
                  </div>
                  <div className="om-game-community-actions">
                    <a
                      className="om-game-community-source"
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => reportCommunitySourceClick(item, index + 1)}
                    >
                      <RemixIcon name="external-link-line" size={12} />
                      <span>{t('{kind} · {name}', { kind: t(sourceTypeLabels[item.sourceType]), name: item.sourceName })}</span>
                    </a>
                    {onCreate && (
                      <Button variant="plain" type="button" className="om-game-community-action" data-tone="accent" onClick={() => create(item, index + 1)}>
                        <RemixIcon name="sparkling-line" size={13} />
                        <span>{t('Make one like this')}</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {items.length > shown.length && (
            <div className="om-game-community-more">
              <Button variant="plain" type="button" className="om-game-community-action" onClick={() => { setVisibleCount(count => count + PAGE_SIZE); reportCommunityShowMore(); }}>
                {t('Show more ({count})', { count: items.length - shown.length })}
              </Button>
            </div>
          )}

          {items.length > 0 && (
            <p className="om-game-community-note">
              {t('Summaries are written by OpenGame and link to the original post. Pictures load from the original source. Amounts marked self-reported are the author’s own claim, not verified income and not a promise of earnings.')}
            </p>
          )}
        </div>

        <aside className="om-game-community-rail">
          <section className="om-game-community-panel" aria-label={t('Leaderboards')}>
            <header className="om-game-community-board-head">
              <div className="om-game-community-board-tabs" role="tablist">
                {(['posts', 'topics'] as const).map(id => (
                  <Button key={id} variant="plain" type="button" role="tab" className="om-game-community-board-tab" aria-selected={board === id}
                    onClick={() => { setBoard(id); reportCommunityFilter('board', id); }}>
                    {t(id === 'posts' ? 'Hot posts' : 'Hot topics')}
                  </Button>
                ))}
              </div>
              <div className="om-game-community-board-ranges" role="group" aria-label={t('Time range')}>
                {([7, 30] as const).map(days => (
                  <Button key={days} variant="plain" type="button" className="om-game-community-board-range" aria-pressed={boardDays === days}
                    onClick={() => { setBoardDays(days); reportCommunityFilter('range', String(days)); }}>
                    {t(days === 7 ? 'Last 7 days' : 'Last 30 days')}
                  </Button>
                ))}
              </div>
            </header>
            {board === 'posts' ? (
              hotPosts.length === 0 ? <p className="om-game-community-board-empty">{t('Nothing on this board yet.')}</p> : (
                <ol className="om-game-community-topics">
                  {hotPosts.map((item, index) => (
                    <li key={item.id}>
                      <a
                        className="om-game-community-topic"
                        data-top={index < 3 || undefined}
                        data-board-post={item.id}
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => reportCommunitySourceClick(item, index + 1)}
                      >
                        <span className="om-game-community-topic-rank">{index + 1}</span>
                        <span className="om-game-community-topic-body">
                          <strong>{item.title[lang]}</strong>
                          <span className="om-game-community-topic-meta">
                            {item.sourceName} · {formatCommunityDate(item.publishedAt, locale)}
                          </span>
                        </span>
                        <span className="om-game-community-topic-heat"><RemixIcon name="fire-line" size={12} />{formatCommunityCount(communityHeat(item), locale)}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              )
            ) : hotTopics.length === 0 ? <p className="om-game-community-board-empty">{t('Nothing on this board yet.')}</p> : (
              <ol className="om-game-community-topics">
                {hotTopics.map((topic, index) => (
                  <li key={topic.id}>
                    <Button
                      variant="plain"
                      type="button"
                      className="om-game-community-topic"
                      data-top={index < 3 || undefined}
                      aria-pressed={topicId === topic.id}
                      onClick={() => pickTopic(topic.id, index + 1)}
                    >
                      <span className="om-game-community-topic-rank">{index + 1}</span>
                      <span className="om-game-community-topic-body">
                        <strong># {communityTopics[topic.id][lang]}</strong>
                        <span className="om-game-community-topic-lead">{topic.lead.title[lang]}</span>
                        <span className="om-game-community-topic-meta">
                          {newIds.has(topic.lead.id) && <em>{t('New')}</em>}
                          {t('{count} posts', { count: topic.count })} · {platformName(topic.lead.gamePlatform, t)}
                        </span>
                      </span>
                      {topic.image && (
                        <span className="om-game-community-topic-thumb">
                          <img src={topic.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                            onError={event => { event.currentTarget.parentElement?.setAttribute('data-broken', ''); }} />
                        </span>
                      )}
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            <p className="om-game-community-board-note">{t('Ranked by engagement on the original posts.')}</p>
          </section>

          <section className="om-game-community-panel" aria-label={t('Communities')}>
            <header className="om-game-community-panel-head">
              <h3>{t('Communities')}</h3>
              <span>{t('Follow the platforms you publish on')}</span>
            </header>
            <ul className="om-game-community-follow-list">
              {communities.map(entry => {
                const followed = following.has(entry.id);
                return (
                  <li key={entry.id} className="om-game-community-follow-row">
                    <Button variant="plain" type="button" className="om-game-community-follow-main" onClick={() => pickCommunity(entry.id)}>
                      <CommunityAvatar platform={entry.id} label={platformName(entry.id, t)} />
                      <span className="om-game-community-follow-name">
                        <strong>{platformName(entry.id, t)}</strong>
                        <span>{t('{count} posts', { count: entry.count })}</span>
                      </span>
                    </Button>
                    <Button variant="plain" type="button" className="om-game-community-follow" aria-pressed={followed} onClick={() => toggleFollow(entry.id)}>
                      {followed ? t('Following') : t('Follow')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </section>
  );
}

function CommunityAvatar({ platform, label, size }: { platform: CommunityFeedGamePlatform; label: string; size?: 'lg' }) {
  const artwork = platformArtwork[platform];
  if (artwork) return <span className="om-game-community-avatar" data-size={size} data-artwork><PlatformIcon platform={artwork} /></span>;
  return <span className="om-game-community-avatar" data-size={size} aria-hidden="true">{[...label.trim()][0]?.toUpperCase() ?? '?'}</span>;
}

function platformName(platform: CommunityFeedGamePlatform, t: Translate): string {
  const label = communityGamePlatformLabels[platform];
  if (!label) return platform;
  return platform === 'multi' || platform === 'mobile' || platform === 'web' ? t(label) : label;
}

function regionLabel(region: string, t: Translate): string {
  const label = communityRegionLabels[region];
  return label ? t(label) : region.toUpperCase();
}
