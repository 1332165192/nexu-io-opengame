import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PlatformIcon } from '../../../../packages/design-system/react/PlatformIcon';
import type { GameCard } from '../../../../shared/game-contract';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  COMMUNITY_ENTRY_EVENT,
  COMMUNITY_FEED_TYPES,
  clearCommunityEntryTarget,
  consumeCommunityEntryTarget,
  COMMUNITY_FOLLOW_KEY,
  communityFeed,
  communityFeedFacet,
  communityFeedTypeCounts,
  communityGamePlatformLabels,
  communityHeat,
  communityLikeBase,
  communityList,
  communityRegionLabels,
  communitySourceIcon,
  communityTopics,
  formatCommunityCount,
  formatCommunityDate,
  newCommunityItemIds,
  readCommunitySeenIds,
  readFollowedCommunities,
  readFollowedTopics,
  readLikedCommunityItems,
  writeCommunitySeenIds,
  writeFollowedCommunities,
  writeFollowedTopics,
  writeLikedCommunityItems,
  type CommunityFeedGamePlatform,
  type CommunityFeedItem,
  type CommunityFeedType,
} from './gameCommunityFeedData';
import {
  reportCommunityCreateClick,
  reportCommunityFilter,
  reportCommunityFollow,
  reportCommunityLike,
  reportCommunityPostOpen,
  reportCommunityShowMore,
  reportCommunityShown,
  reportCommunitySourceClick,
  reportCommunityTopicClick,
  setCommunitySort,
  type CommunitySort,
} from './gameTracking';
import { communityReaderFromStorage } from './gameCommunityReader';
import { rankCommunityFeed, rankCommunityHotPosts, rankCommunityHotTopics } from './gameCommunityRanking';
import { useCommunityImpressions } from './useCommunityImpressions';
import { GameCommunityDetail } from './GameCommunityDetail';
import { GameCommunityReactions } from './GameCommunityReactions';
import { useCommunityText } from './gameCommunityText';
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

// The platform's own site icon, loaded from its host like post pictures are; a failed load falls back to a glyph.
const platformSiteIcons: Partial<Record<CommunityFeedGamePlatform, string>> = {
  steam: 'https://store.steampowered.com/favicon.ico',
  roblox: 'https://www.roblox.com/favicon.ico',
  poki: 'https://poki.com/favicon.ico',
  taptap: 'https://www.taptap.cn/favicon.ico',
  youtube: 'https://www.youtube.com/favicon.ico',
};
const platformGlyphs: Record<CommunityFeedGamePlatform, string> = {
  wechat: 'gamepad-line', douyin: 'gamepad-line', taptap: 'gamepad-line', telegram: 'gamepad-line', itch: 'gamepad-line', steam: 'gamepad-line',
  web: 'global-line', roblox: 'gamepad-line', poki: 'gamepad-line', crazygames: 'gamepad-line', youtube: 'gamepad-line', discord: 'gamepad-line',
  mobile: 'smartphone-line', multi: 'gamepad-line',
};

const PAGE_SIZE = 10;

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** What the composer is seeded with when a reader wants to make a game from an item. */
export type CommunityCreateRequest = { item: CommunityFeedItem; prompt: string };

/**
 * The Community tab of Discover templates. A strip of communities (the game platforms posts are about) sits above
 * a single-column feed of sourced posts with their pictures; beside the feed are the hot topics and the communities
 * a reader can follow. Each post is our own short summary linking to the original, with one action that starts a
 * new game from it.
 */
export function GameCommunityFeed({ onCreate, items: source, games, getGameTitle, onPlayGame, signedIn, onRequireSignIn }: {
  /** Whether the reader is signed in; `false` sends a like or reaction to sign-in first. Unknown is treated as signed in. */
  signedIn?: boolean;
  onRequireSignIn?: () => void;
  onCreate?: (request: CommunityCreateRequest) => void;
  /** Playable games offered beside an opened post, with how to title and open them. */
  games?: GameCard[];
  getGameTitle?: (game: GameCard) => string;
  onPlayGame?: (game: GameCard) => void;
  /** Items to show instead of the bundled list (the future API response, and tests). */
  items?: CommunityFeedItem[];
}) {
  const { t: translate, locale } = useI18n();
  // Labels shared with other screens (Community, Region, Global, China) read differently here, so every string
  // asks for this placement first and falls back to the shared entry.
  const t = useMemo<Translate>(() => (key, vars) => translate(key, vars, 'game community'), [translate]);
  // Titles, summaries and topic names are editorial content written in two languages; other locales read English.
  const text = useCommunityText(locale);

  const [type, setType] = useState<CommunityFeedType | 'all'>('all');
  const [community, setCommunity] = useState('all');
  const [region, setRegion] = useState('all');
  // An entry elsewhere (the Explore section) may ask to open on one post or one topic.
  const [entryTarget] = useState(() => consumeCommunityEntryTarget());
  const [topicId, setTopicId] = useState(() => (entryTarget && 'topicId' in entryTarget ? entryTarget.topicId : 'all'));
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [following, setFollowing] = useState(() => readFollowedCommunities());
  const [liked, setLiked] = useState(() => readLikedCommunityItems());
  const [followedTopics, setFollowedTopics] = useState(() => readFollowedTopics());
  const moreRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const [openId, setOpenId] = useState<string | null>(() => (entryTarget && 'postId' in entryTarget ? entryTarget.postId : null));
  // A feed kept mounted while the reader is elsewhere follows each new entry: a post, a topic, or the plain list.
  useEffect(() => {
    const follow = () => {
      const target = consumeCommunityEntryTarget();
      setOpenId(target && 'postId' in target ? target.postId : null);
      setTopicId(target && 'topicId' in target ? target.topicId : 'all');
      setVisibleCount(PAGE_SIZE);
    };
    window.addEventListener(COMMUNITY_ENTRY_EVENT, follow);
    return () => window.removeEventListener(COMMUNITY_ENTRY_EVENT, follow);
  }, []);
  const [board, setBoard] = useState<'posts' | 'topics'>('posts');
  const [boardDays, setBoardDays] = useState<7 | 30>(30);
  // Recommended (scored) is the default order; Latest keeps the plain publish-date order.
  const [sort, setSort] = useState<CommunitySort>('recommended');
  useEffect(() => { setCommunitySort(sort); }, [sort]);
  // What was new is fixed when the tab opens, so the marks stay put while the reader scrolls and filters.
  const [seenIds] = useState(() => readCommunitySeenIds());
  // The reader the ranking scores for: region from the time zone, follows, and what was already in the feed on the
  // previous visit (marked when the tab opens; it works as a boost for posts that are new since then).
  const reader = useMemo(
    () => communityReaderFromStorage({ followedPlatforms: following, followedTopics, seen: seenIds }),
    [following, followedTopics, seenIds],
  );
  const displayable = useMemo(() => communityFeed(undefined, source), [source]);

  const items = useMemo(() => {
    if (sort === 'latest') return communityFeed({ type, gamePlatform: community, region, topicId, following: null }, source);
    // Every type goes to the ranking so the site-wide pin is chosen before the type tab narrows the list.
    const allTypes = communityFeed({ type: 'all', gamePlatform: community, region, topicId, following: null }, source);
    return rankCommunityFeed(allTypes, reader, { typeFilter: type === 'all' ? null : type });
  }, [type, community, region, topicId, source, sort, reader]);
  const typeCounts = useMemo(() => communityFeedTypeCounts(source), [source]);
  const communities = useMemo(() => communityList(source), [source]);
  const hotTopics = useMemo(() => rankCommunityHotTopics(displayable, reader, boardDays, 6), [displayable, reader, boardDays]);
  const hotPosts = useMemo(() => rankCommunityHotPosts(displayable, reader, boardDays, 8), [displayable, reader, boardDays]);
  const shown = items.slice(0, visibleCount);
  const feedRef = useCommunityImpressions<HTMLOListElement>('feed', shown, { scope: sort });
  // Related posts are counted once per Community visit, across every post opened in it.
  const [relatedImpressions] = useState(() => new Set<string>());
  const hotPostsRef = useCommunityImpressions<HTMLOListElement>('hot_posts', hotPosts, { scope: sort });
  const newIds = useMemo(() => newCommunityItemIds(seenIds, source), [seenIds, source]);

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
  const pickTopic = (id: string, position: number) => {
    setTopicId(current => (current === id ? 'all' : id));
    resetPage();
    reportCommunityTopicClick(id, position);
  };
  const clearFilters = () => {
    setType('all'); setCommunity('all'); setRegion('all'); setTopicId('all'); resetPage();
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

  const toggleTopicFollow = (id: string) => {
    const next = readFollowedTopics();
    const follow = !followedTopics.has(id);
    if (follow) next.add(id); else next.delete(id);
    setFollowedTopics(next);
    writeFollowedTopics(next);
    reportCommunityFollow(`topic-${id}`, follow);
  };

  const openPost = (item: CommunityFeedItem, position: number) => {
    reportCommunityPostOpen(item, position);
    setOpenId(item.id);
    rootRef.current?.scrollIntoView?.({ block: 'start' });
  };
  const openItem = useMemo(() => (openId ? displayable.find(item => item.id === openId) ?? null : null), [openId, displayable]);

  const toggleLike = (item: CommunityFeedItem, position: number) => {
    // Liking is an account action: a signed-out reader is taken to sign-in and the like is not recorded.
    if (signedIn === false && onRequireSignIn) { onRequireSignIn(); return; }
    const next = readLikedCommunityItems();
    const like = !liked.has(item.id);
    if (like) next.add(item.id); else next.delete(item.id);
    setLiked(next);
    writeLikedCommunityItems(next);
    reportCommunityLike(item, position, like);
  };

  // The next page loads by itself a little before the reader reaches the end of the list.
  const hasMore = items.length > visibleCount;
  useEffect(() => {
    const node = moreRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisibleCount(count => count + PAGE_SIZE);
        reportCommunityShowMore();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  // The list unmounts while a post is open, so the observer is rebound to the new sentinel when it returns.
  }, [hasMore, visibleCount, openId]);

  const create = (item: CommunityFeedItem, position: number) => {
    reportCommunityCreateClick(item, position);
    const title = text.title(item);
    const platform = platformName(item.gamePlatform, t);
    const prompt = item.type === 'platform' || item.type === 'howto'
      ? t('Make an original mini game that is ready to publish on {platform}. Context I just read: {title}', { platform, title })
      : t('Make an original mini game inspired by this: {title}. Use your own art, names and levels.', { title });
    onCreate?.({ item, prompt: `${prompt}\n${t('Original post: {url}', { url: item.sourceUrl })}` });
  };


  return (
    <section ref={rootRef} className="om-game-community" aria-label={t('Community')} data-game-community>
      {openItem ? (
        <GameCommunityDetail
          key={openItem.id}
          item={openItem}
          items={source}
          reader={reader}
          relatedImpressions={relatedImpressions}
          impressionScope={sort}
          games={games}
          getGameTitle={getGameTitle}
          liked={liked.has(openItem.id)}
          onBack={() => { clearCommunityEntryTarget(); setOpenId(null); }}
          onOpenPost={post => openPost(post, 1)}
          onToggleLike={() => toggleLike(openItem, 1)}
          onCreate={onCreate ? () => create(openItem, 1) : undefined}
          onPlayGame={onPlayGame}
          signedIn={signedIn}
          onRequireSignIn={onRequireSignIn}
        />
      ) : (
      <div className="om-game-community-layout">
        <div className="om-game-community-main">
          <div className="om-game-community-toolbar">
            <div className="om-game-community-chips" role="group" aria-label={t('Content type')}>
              <Button variant="plain" type="button" className="om-game-community-chip" aria-pressed={type === 'all'}
                onClick={() => { if (type !== 'all') pickType('all'); }}>
                <span>{t('For you')}</span>
              </Button>
              {COMMUNITY_FEED_TYPES.filter(entry => typeCounts[entry] > 0).map(entry => (
                <Button key={entry} variant="plain" type="button" className="om-game-community-chip" aria-pressed={type === entry} onClick={() => pickType(type === entry ? 'all' : entry)}>
                  <RemixIcon name={typeCopy[entry].icon} size={14} />
                  <span>{t(typeCopy[entry].label)}</span>
                </Button>
              ))}
            </div>
            <Select
              label={t('Sort')}
              value={sort}
              options={[{ value: 'recommended', label: t('Recommended') }, { value: 'latest', label: t('Latest') }]}
              className="om-game-community-select"
              onCommit={next => { setSort(next as CommunitySort); resetPage(); reportCommunityFilter('sort', next); }}
            />
            <Select
              label={t('Region')}
              value={region}
              options={regionOptions}
              className="om-game-community-select"
              onCommit={next => { setRegion(next); resetPage(); reportCommunityFilter('region', next); }}
            />
          </div>

          {(topicId !== 'all' || community !== 'all') && (
            <p className="om-game-community-fresh">
              {topicId !== 'all' && communityTopics[topicId] && (
                <Button variant="plain" type="button" className="om-game-community-topic-chip" onClick={() => { clearCommunityEntryTarget(); setTopicId('all'); resetPage(); reportCommunityFilter('topic', 'all'); }}>
                  <span># {text.topic(topicId)}</span>
                  <RemixIcon name="close-line" size={12} />
                </Button>
              )}
              {topicId !== 'all' && communityTopics[topicId] && (
                <Button variant="plain" type="button" className="om-game-community-follow" data-follow-topic aria-pressed={followedTopics.has(topicId)} onClick={() => toggleTopicFollow(topicId)}>
                  {followedTopics.has(topicId) ? t('Following') : t('Follow')}
                </Button>
              )}
              {community !== 'all' && (
                <Button variant="plain" type="button" className="om-game-community-topic-chip" data-community-chip onClick={() => pickCommunity('all')}>
                  <span>{platformName(community as CommunityFeedGamePlatform, t)}</span>
                  <RemixIcon name="close-line" size={12} />
                </Button>
              )}
            </p>
          )}

          {items.length === 0 ? (
            <div className="om-game-community-empty">
              <p>{t('Nothing matches these filters yet.')}</p>
              <Button variant="plain" type="button" className="om-game-community-action" onClick={clearFilters}>
                {t('Clear filters')}
              </Button>
            </div>
          ) : (
            <ol className="om-game-community-list" ref={feedRef}>
              {shown.map((item, index) => (
                <li key={item.id} className="om-game-community-card" data-community-item={item.id} data-type={item.type}
                  data-impression-id={item.id} data-impression-position={index + 1}>
                  <div className="om-game-community-byline">
                    <SourceAvatar item={item} />
                    <span className="om-game-community-author">{item.sourceName}</span>
                    <time className="om-game-community-date" dateTime={item.publishedAt}>{formatCommunityDate(item.publishedAt, locale)}</time>
                  </div>
                  <div className="om-game-community-body">
                    <div className="om-game-community-text">
                      <h3 className="om-game-community-title">
                        {/* The title link stretches over the whole card, so a click anywhere on it opens the post. */}
                        <a
                          className="om-game-community-open"
                          href={item.sourceUrl}
                          onClick={event => {
                            // A plain click opens the post here; a modified click keeps the browser's own behaviour.
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                            event.preventDefault();
                            openPost(item, index + 1);
                          }}
                        >
                          {text.title(item)}
                        </a>
                      </h3>
                      <p className="om-game-community-summary">{text.summary(item)}</p>
                      {item.topicId && communityTopics[item.topicId] && (
                        <Button variant="plain" type="button" className="om-game-community-hashtag" data-hashtag={item.topicId}
                          onClick={() => { setTopicId(item.topicId!); resetPage(); reportCommunityTopicClick(item.topicId!, index + 1); }}>
                          #{text.topic(item.topicId)}
                        </Button>
                      )}
                    </div>
                    <a
                      className="om-game-community-thumb"
                      href={item.sourceUrl}
                      aria-label={t('Open the post')}
                      onClick={event => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                        event.preventDefault();
                        openPost(item, index + 1);
                      }}
                    >
                      <CardCover item={item} />
                    </a>
                  </div>
                  <div className="om-game-community-foot">
                    <span className="om-game-community-tag" data-tone="type">
                      <RemixIcon name={typeCopy[item.type].icon} size={12} />
                      {t(typeCopy[item.type].label)}
                    </span>
                    <span className="om-game-community-tag">{platformName(item.gamePlatform, t)}</span>
                    <span className="om-game-community-tag">{regionLabel(item.region, t)}</span>
                    {item.selfReported && <span className="om-game-community-tag">{t('Self-reported')}</span>}
                    <span className="om-game-community-counts" title={item.engagement ? t('Read on the original on {date}', { date: item.engagement.readAt }) : undefined}>
                      {item.engagement && (item.engagement.views || item.engagement.comments || item.engagement.likes) ? <span>{t('On the original')}</span> : null}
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
                    <GameCommunityReactions item={item} t={t} locale={locale} signedIn={signedIn} onRequireSignIn={onRequireSignIn} compact />
                    <Button
                      variant="plain"
                      type="button"
                      className="om-game-community-action om-game-community-like"
                      aria-pressed={liked.has(item.id)}
                      aria-label={liked.has(item.id) ? t('Liked') : t('Like')}
                      onClick={() => toggleLike(item, index + 1)}
                    >
                      <RemixIcon name="thumb-up-line" weight={liked.has(item.id) ? 'fill' : undefined} size={14} />
                      <LikeCount item={item} liked={liked.has(item.id)} locale={locale} t={t} />
                    </Button>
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

          {hasMore && (
            <div ref={moreRef} className="om-game-community-more" data-community-more>
              {typeof IntersectionObserver === 'undefined' && (
                <Button variant="plain" type="button" className="om-game-community-action" onClick={() => { setVisibleCount(count => count + PAGE_SIZE); reportCommunityShowMore(); }}>
                  {t('Show more ({count})', { count: items.length - shown.length })}
                </Button>
              )}
            </div>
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
                <ol className="om-game-community-topics" ref={hotPostsRef}>
                  {hotPosts.map((item, index) => (
                    <li key={item.id} data-impression-id={item.id} data-impression-position={index + 1}>
                      <a
                        className="om-game-community-topic"
                        data-top={index < 3 || undefined}
                        data-board-post={item.id}
                        href={item.sourceUrl}
                        onClick={event => {
                          // The same post as in the feed: a plain click opens its detail here.
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                          event.preventDefault();
                          openPost(item, index + 1);
                        }}
                      >
                        <span className="om-game-community-topic-rank">{index + 1}</span>
                        <span className="om-game-community-topic-body">
                          <strong>{text.title(item)}</strong>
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
                        <strong># {text.topic(topic.id)}</strong>
                        <span className="om-game-community-topic-lead">{text.title(topic.lead)}</span>
                        <span className="om-game-community-topic-meta">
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
              <span>{t('Posts grouped by game platform. Follow the ones you publish on.')}</span>
            </header>
            <ul className="om-game-community-follow-list">
              {communities.map(entry => {
                const followed = following.has(entry.id);
                return (
                  <li key={entry.id} className="om-game-community-follow-row">
                    <Button variant="plain" type="button" className="om-game-community-follow-main" aria-pressed={community === entry.id}
                      onClick={() => pickCommunity(community === entry.id ? 'all' : entry.id)}>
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
      )}
    </section>
  );
}

/**
 * The picture on a card: the first picture of the original post (with a count of the rest), or — for posts that
 * carry none — a tile with the platform's mark, so every card keeps the same shape.
 */
function CardCover({ item }: { item: CommunityFeedItem }) {
  const [broken, setBroken] = useState(false);
  const first = item.images?.[0];
  if (first && !broken) {
    return (
      <span className="om-game-community-cover">
        <img src={first} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        {item.images!.length > 1 && <span className="om-game-community-shot-more">+{item.images!.length - 1}</span>}
      </span>
    );
  }
  return (
    <span className="om-game-community-cover" data-placeholder data-platform={item.gamePlatform}>
      <CommunityAvatar platform={item.gamePlatform} label={item.sourceName} size="lg" />
    </span>
  );
}

/** The source's face on a card: its site icon when the host serves one, otherwise its initial. */
function SourceAvatar({ item }: { item: CommunityFeedItem }) {
  const [failed, setFailed] = useState(false);
  const icon = communitySourceIcon(item);
  if (icon && !failed) {
    return (
      <span className="om-game-community-avatar" data-shape="round" data-site-icon aria-hidden="true">
        <img src={icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </span>
    );
  }
  return <CommunityAvatar platform={item.gamePlatform} label={item.sourceName} round />;
}

/** The Like count on every post: the original post's likes plus this reader's own, zero when there are none. */
export function LikeCount({ item, liked, locale, t }: { item: CommunityFeedItem; liked: boolean; locale: string; t: Translate }) {
  const base = communityLikeBase(item);
  const total = base + (liked ? 1 : 0);
  return (
    <span className="om-game-community-like-count" title={base > 0 && item.engagement?.likes ? t('Includes {count} likes from the original post', { count: base }) : undefined}>
      {formatCommunityCount(total, locale)}
    </span>
  );
}

function CommunityAvatar({ platform, size, round }: { platform: CommunityFeedGamePlatform; label: string; size?: 'lg'; round?: boolean }) {
  const shape = round ? 'round' : undefined;
  const artwork = platformArtwork[platform];
  const [failed, setFailed] = useState(false);
  if (artwork) return <span className="om-game-community-avatar" data-size={size} data-shape={shape} data-artwork><PlatformIcon platform={artwork} /></span>;
  const siteIcon = platformSiteIcons[platform];
  if (siteIcon && !failed) {
    return (
      <span className="om-game-community-avatar" data-size={size} data-shape={shape} data-site-icon aria-hidden="true">
        <img src={siteIcon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </span>
    );
  }
  const glyph = platformGlyphs[platform];
  if (glyph) return <span className="om-game-community-avatar" data-size={size} aria-hidden="true"><RemixIcon name={glyph} size={16} /></span>;
  return <span className="om-game-community-avatar" data-size={size} data-shape={shape} aria-hidden="true"><RemixIcon name={platformGlyphs[platform] ?? 'gamepad-line'} size={14} /></span>;
}

function platformName(platform: CommunityFeedGamePlatform, t: Translate): string {
  const label = communityGamePlatformLabels[platform];
  if (!label) return platform;
  return t(label);
}

function regionLabel(region: string, t: Translate): string {
  const label = communityRegionLabels[region];
  return label ? t(label) : region.toUpperCase();
}
