import { Button } from 'open-design-ui/button';
import { useMemo } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { coverUrl, genreLabels } from './gameCatalog';
import {
  communityGamePlatformLabels,
  communityRegionLabels,
  formatCommunityCount,
  formatCommunityDate,
  communityFeed,
  relatedCommunityGames,
  type CommunityFeedItem,
} from './gameCommunityFeedData';
import { communityReaderFromStorage } from './gameCommunityReader';
import { rankRelatedCommunityPosts, type CommunityReader } from './gameCommunityRanking';
import { useCommunityImpressions } from './useCommunityImpressions';
import { LikeCount } from './GameCommunityFeed';
import { GameCommunityReactions } from './GameCommunityReactions';
import { useCommunityText } from './gameCommunityText';
import { reportCommunityRelatedGame, reportCommunitySourceClick } from './gameTracking';

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const typeLabels: Record<CommunityFeedItem['type'], string> = {
  earnings: 'Who earned what',
  platform: 'Platform programs',
  howto: 'Publishing how-tos',
  trend: 'Trending now',
};
const sourceTypeLabels: Record<CommunityFeedItem['sourceType'], string> = {
  primary: 'First-hand post',
  official: 'Official source',
  reported: 'Media report',
};

/**
 * One post opened inside the Community tab: its pictures, our summary and the way to the original on the left;
 * games to play right away and related posts on the right. Likes and emoji reactions are OpenGame's own.
 */
export function GameCommunityDetail({ item, items, reader, relatedImpressions, impressionScope, games, getGameTitle, liked, onBack, onOpenPost, onToggleLike, onCreate, onPlayGame, signedIn, onRequireSignIn }: {
  signedIn?: boolean;
  onRequireSignIn?: () => void;
  item: CommunityFeedItem;
  /** The reader the Community tab ranks for; read from this browser when absent. */
  reader?: CommunityReader;
  /** Related-post impressions already counted in this Community visit. */
  relatedImpressions?: Set<string>;
  /** The feed's current sort, so an impression under one sort is counted again under the other. */
  impressionScope?: string;
  /** The whole feed, for related posts. */
  items?: CommunityFeedItem[];
  /** Playable games to suggest beside the post. */
  games?: GameCard[];
  getGameTitle?: (game: GameCard) => string;
  liked: boolean;
  onBack: () => void;
  onOpenPost: (item: CommunityFeedItem) => void;
  onToggleLike: () => void;
  onCreate?: () => void;
  onPlayGame?: (game: GameCard) => void;
}) {
  const { t: translate, locale } = useI18n();
  const t = useMemo<Translate>(() => (key, vars) => translate(key, vars, 'game community'), [translate]);
  const text = useCommunityText(locale);
  // Read next: the same topic ranked by quality, then a how-to on the same platform, never what the reader has seen.
  const relatedPosts = useMemo(() => rankRelatedCommunityPosts(item, communityFeed(undefined, items), reader ?? communityReaderFromStorage()), [item, items, reader]);
  const relatedRef = useCommunityImpressions<HTMLUListElement>('related', relatedPosts, { shared: relatedImpressions, scope: impressionScope });
  const relatedGames = useMemo(() => relatedCommunityGames(item, games ?? []), [item, games]);

  const platform = communityGamePlatformLabels[item.gamePlatform];
  const region = communityRegionLabels[item.region];

  return (
    <div className="om-game-community-layout" data-community-detail={item.id}>
      <article className="om-game-community-post">
        <div className="om-game-community-post-bar">
          <Button variant="plain" type="button" className="om-game-community-action" onClick={onBack}>
            <RemixIcon name="arrow-left-line" size={14} />
            <span>{t('Back to the feed')}</span>
          </Button>
          <span className="om-game-community-origin">
            {item.sourceName} · <time dateTime={item.publishedAt}>{formatCommunityDate(item.publishedAt, locale)}</time>
          </span>
        </div>

        {item.images && item.images.length > 0 && (
          <div className="om-game-community-post-gallery" data-count={Math.min(item.images.length, 4)}>
            {item.images.slice(0, 4).map(src => (
              <span key={src} className="om-game-community-shot">
                <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                  onError={event => { event.currentTarget.parentElement?.setAttribute('data-broken', ''); }} />
              </span>
            ))}
          </div>
        )}

        <h3 className="om-game-community-post-title">{text.title(item)}</h3>
        {item.lang === 'en' && text.lang(item) !== 'en' && <p className="om-game-community-post-alt" lang="en">{item.title.en}</p>}
        <div className="om-game-community-foot">
          <span className="om-game-community-tag" data-tone="type">{t(typeLabels[item.type])}</span>
          <span className="om-game-community-tag">{platform ? t(platform) : item.gamePlatform}</span>
          <span className="om-game-community-tag">{region ? t(region) : item.region.toUpperCase()}</span>
          {item.selfReported && <span className="om-game-community-tag">{t('Self-reported')}</span>}
          <span className="om-game-community-counts">
            {item.engagement && (item.engagement.views || item.engagement.comments || item.engagement.likes) ? <span>{t('On the original')}</span> : null}
            {typeof item.engagement?.views === 'number' && item.engagement.views > 0 && <span><RemixIcon name="eye-line" size={13} />{formatCommunityCount(item.engagement.views, locale)}</span>}
            {typeof item.engagement?.comments === 'number' && item.engagement.comments > 0 && <span><RemixIcon name="chat-1-line" size={13} />{formatCommunityCount(item.engagement.comments, locale)}</span>}
            {typeof item.engagement?.likes === 'number' && item.engagement.likes > 0 && <span><RemixIcon name="thumb-up-line" size={13} />{formatCommunityCount(item.engagement.likes, locale)}</span>}
          </span>
        </div>
        <p className="om-game-community-post-body">{text.summary(item)}</p>
        {text.keyPoints(item).length > 0 && (
          <ul className="om-game-community-post-points" data-post-points>
            {text.keyPoints(item).map(point => <li key={point}>{point}</li>)}
          </ul>
        )}
        {item.excerpt?.text && (
          <figure className="om-game-community-post-quote" data-post-quote>
            <blockquote lang={item.excerpt.lang}>{item.excerpt.text}</blockquote>
            <figcaption>{t('From the original · {name}', { name: item.sourceName })}</figcaption>
          </figure>
        )}

        <a
          className="om-game-community-post-source"
          href={item.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => reportCommunitySourceClick(item, 1)}
        >
          <span>{t('Read the original')}</span>
          <span className="om-game-community-post-source-name">{t('{kind} · {name}', { kind: t(sourceTypeLabels[item.sourceType]), name: item.sourceName })}</span>
          <RemixIcon name="external-link-line" size={14} />
        </a>

        <div className="om-game-community-post-actions">
          <Button variant="plain" type="button" className="om-game-community-action om-game-community-like" aria-pressed={liked} onClick={onToggleLike}>
            <RemixIcon name="thumb-up-line" weight={liked ? 'fill' : undefined} size={13} />
            <span>{liked ? t('Liked') : t('Like')}</span>
            <LikeCount item={item} liked={liked} locale={locale} t={t} />
          </Button>
          <GameCommunityReactions item={item} t={t} locale={locale} signedIn={signedIn} onRequireSignIn={onRequireSignIn} />
          {onCreate && (
            <Button variant="plain" type="button" className="om-game-community-action" data-tone="accent" onClick={onCreate}>
              <RemixIcon name="sparkling-line" size={13} />
              <span>{t('Make one like this')}</span>
            </Button>
          )}
        </div>
      </article>

      <aside className="om-game-community-rail">
        {relatedGames.length > 0 && onPlayGame && (
          <section className="om-game-community-panel" aria-label={t('Play a related game')}>
            <header className="om-game-community-panel-head"><h3>{t('Play a related game')}</h3></header>
            <ul className="om-game-community-games">
              {relatedGames.map((game, index) => (
                <li key={game.id} className="om-game-community-game" data-related-game={game.id}>
                  <span className="om-game-community-game-cover">
                    {coverUrl(game) && <img src={coverUrl(game)!} alt="" loading="lazy" decoding="async" />}
                  </span>
                  <span className="om-game-community-game-name">
                    <strong>{getGameTitle ? getGameTitle(game) : game.title}</strong>
                    <span>{t(genreLabels[game.genre])}</span>
                  </span>
                  <Button variant="plain" type="button" className="om-game-community-follow" onClick={() => { reportCommunityRelatedGame(item, game, index + 1); onPlayGame(game); }}>
                    {t('Play now')}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {relatedPosts.length > 0 && (
          <section className="om-game-community-panel" aria-label={t('Related posts')}>
            <header className="om-game-community-panel-head"><h3>{t('Related posts')}</h3></header>
            <ul className="om-game-community-topics" ref={relatedRef}>
              {relatedPosts.map((post, index) => (
                <li key={post.id} data-impression-id={post.id} data-impression-position={index + 1}>
                  <Button variant="plain" type="button" className="om-game-community-topic" data-related-post={post.id} onClick={() => onOpenPost(post)}>
                    {post.images?.[0] ? (
                      <span className="om-game-community-topic-thumb" data-leading>
                        <img src={post.images[0]} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                          onError={event => { event.currentTarget.parentElement?.setAttribute('data-broken', ''); }} />
                      </span>
                    ) : <span className="om-game-community-topic-rank"><RemixIcon name="chat-1-line" size={14} /></span>}
                    <span className="om-game-community-topic-body">
                      <strong>{text.title(post)}</strong>
                      <span className="om-game-community-topic-meta">{post.sourceName} · {formatCommunityDate(post.publishedAt, locale)}</span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
