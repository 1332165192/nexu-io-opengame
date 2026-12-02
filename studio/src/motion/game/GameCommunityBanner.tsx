import { Button } from 'open-design-ui/button';
import { useMemo } from 'react';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { communityHotPosts, communityTitle } from './gameCommunityFeedData';
import './gameCommunityFeed.css';

/** A banner for pages outside the game studio: the three hottest community posts and a way into the Community tab. */
export function GameCommunityBanner({ onOpen }: { onOpen: () => void }) {
  const { t, locale } = useI18n();
  // Titles are editorial content written in two languages; other locales read English.
  const lang = locale === 'zh-CN' ? 'zh-CN' : 'en';
  const posts = useMemo(() => communityHotPosts(undefined, undefined, 30, 3), []);
  if (posts.length === 0) return null;
  return (
    <section className="om-game-community-banner" aria-labelledby="om-game-community-banner-title" data-game-community-banner>
      <div className="om-game-community-banner-copy">
        <h2 id="om-game-community-banner-title">{t('What people who make games are reading')}</h2>
        <p>{t('Earnings, platform programs, publishing tips and trends from around the world, updated daily.')}</p>
        <ol className="om-game-community-banner-posts">
          {posts.map((item, index) => (
            <li key={item.id}><span>{index + 1}</span><span>{communityTitle(item, lang)}</span></li>
          ))}
        </ol>
      </div>
      <Button type="button" variant="secondary" className="om-button" onClick={onOpen}>
        {t('Open the community')}
        <RemixIcon name="arrow-right-line" size={16} />
      </Button>
    </section>
  );
}
