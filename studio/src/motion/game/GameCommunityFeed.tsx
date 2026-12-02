import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useState } from 'react';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  COMMUNITY_FEED_TYPES,
  communityEngagement,
  communityFeed,
  communityFeedFacet,
  communityFeedTypeCounts,
  communityGamePlatformLabels,
  communityRegionLabels,
  defaultCommunityFilters,
  formatCommunityCount,
  formatCommunityDay,
  groupCommunityFeedByDay,
  newCommunityItemIds,
  newestCommunityAddedAt,
  readCommunitySeenIds,
  writeCommunitySeenIds,
  type CommunityFeedFilters,
  type CommunityFeedGamePlatform,
  type CommunityFeedItem,
  type CommunityFeedType,
} from './gameCommunityFeedData';
import {
  reportCommunityCreateClick,
  reportCommunityFilter,
  reportCommunityShowMore,
  reportCommunityShown,
  reportCommunitySourceClick,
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
const engagementTemplates = { views: '{count} views', likes: '{count} likes', comments: '{count} comments' } as const;
const engagementIcons = { views: 'eye-line', likes: 'thumb-up-line', comments: 'chat-1-line' } as const;

const PAGE_SIZE = 12;

/** What the composer is seeded with when a reader wants to make a game from an item. */
export type CommunityCreateRequest = { item: CommunityFeedItem; prompt: string };

/**
 * The Community tab of Discover templates: a dated feed of public posts people who make games follow.
 * Each card is our own short summary with a link to the original and one action that starts a new game from it.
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
  // Titles and summaries are editorial content written in two languages; other locales read the English text.
  const lang = locale === 'zh-CN' ? 'zh-CN' : 'en';
  const [filters, setFilters] = useState<CommunityFeedFilters>(defaultCommunityFilters);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const items = useMemo(() => communityFeed(filters, source), [filters, source]);
  const typeCounts = useMemo(() => communityFeedTypeCounts(source), [source]);
  const shown = items.slice(0, visibleCount);
  const groups = useMemo(() => groupCommunityFeedByDay(shown), [shown]);

  // What was new is fixed when the tab opens, so the marks stay put while the reader scrolls and filters.
  const [seenIds] = useState(() => readCommunitySeenIds());
  const newIds = useMemo(() => newCommunityItemIds(seenIds, source), [seenIds, source]);
  const newestAddedAt = useMemo(() => newestCommunityAddedAt(source), [source]);

  useEffect(() => {
    reportCommunityShown(typeCounts.all, newIds.size);
    writeCommunitySeenIds(source);
  }, [typeCounts.all, newIds.size, source]);

  const platformOptions = useMemo<SelectOption[]>(() => [
    { value: 'all', label: t('All platforms') },
    ...communityFeedFacet('gamePlatform', source).map(value => ({
      value,
      label: value === 'multi' || value === 'mobile' || value === 'web'
        ? t(communityGamePlatformLabels[value as CommunityFeedGamePlatform])
        : communityGamePlatformLabels[value as CommunityFeedGamePlatform] ?? value,
    })),
  ], [t, source]);
  const regionOptions = useMemo<SelectOption[]>(() => [
    { value: 'all', label: t('All regions') },
    ...communityFeedFacet('region', source).map(value => ({ value, label: regionLabel(value, t) })),
  ], [t, source]);

  const change = (patch: Partial<CommunityFeedFilters>, kind: 'type' | 'platform' | 'region', value: string) => {
    setFilters(current => ({ ...current, ...patch }));
    setVisibleCount(PAGE_SIZE);
    reportCommunityFilter(kind, value);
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

  return (
    <section className="om-game-community" aria-label={t('Community')} data-game-community>
      <header className="om-game-community-intro">
        <p>{t('What people who make games are reading: earnings, platform programs, publishing tips and trends. Every card links to the original.')}</p>
        {(newestAddedAt || newIds.size > 0) && (
          <p className="om-game-community-fresh">
            {newestAddedAt && <span>{t('Updated {date}', { date: formatCommunityDay(newestAddedAt, locale) })}</span>}
            {newIds.size > 0 && <span className="om-game-community-tag" data-tone="new">{t('New since your last visit: {count}', { count: newIds.size })}</span>}
          </p>
        )}
      </header>

      <div className="om-game-community-toolbar">
        <div className="om-game-community-chips" role="group" aria-label={t('Content type')}>
          <Button
            variant="plain"
            type="button"
            className="om-game-community-chip"
            aria-pressed={filters.type === 'all'}
            onClick={() => change({ type: 'all' }, 'type', 'all')}
          >
            <span>{t('All')}</span>
            <span className="om-game-community-chip-count">{typeCounts.all}</span>
          </Button>
          {COMMUNITY_FEED_TYPES.filter(type => typeCounts[type] > 0).map(type => (
            <Button
              key={type}
              variant="plain"
              type="button"
              className="om-game-community-chip"
              aria-pressed={filters.type === type}
              onClick={() => change({ type }, 'type', type)}
            >
              <RemixIcon name={typeCopy[type].icon} size={14} />
              <span>{t(typeCopy[type].label)}</span>
              <span className="om-game-community-chip-count">{typeCounts[type]}</span>
            </Button>
          ))}
        </div>
        <div className="om-game-community-selects">
          <Select
            label={t('Game platform')}
            value={filters.gamePlatform}
            options={platformOptions}
            className="om-game-community-select"
            onCommit={next => change({ gamePlatform: next }, 'platform', next)}
          />
          <Select
            label={t('Region')}
            value={filters.region}
            options={regionOptions}
            className="om-game-community-select"
            onCommit={next => change({ region: next }, 'region', next)}
          />
        </div>
      </div>

      {items.length === 0 ? (
        <div className="om-game-community-empty">
          <p>{t('Nothing matches these filters yet.')}</p>
          <Button
            variant="plain"
            type="button"
            className="om-game-community-action"
            onClick={() => { setFilters(defaultCommunityFilters); setVisibleCount(PAGE_SIZE); reportCommunityFilter('type', 'reset'); }}
          >
            {t('Clear filters')}
          </Button>
        </div>
      ) : (
        <ol className="om-game-community-timeline">
          {groups.map(group => (
            <li key={group.date} className="om-game-community-day">
              <time className="om-game-community-day-label" dateTime={group.date}>{formatCommunityDay(group.date, locale)}</time>
              <ol className="om-game-community-list">
                {group.items.map(item => {
                  const index = shown.indexOf(item);
                  const engagement = communityEngagement(item);
                  return (
                    <li key={item.id} className="om-game-community-card" data-community-item={item.id} data-type={item.type}>
                      <div className="om-game-community-meta">
                        <span className="om-game-community-tag" data-tone="type">
                          <RemixIcon name={typeCopy[item.type].icon} size={12} />
                          {t(typeCopy[item.type].label)}
                        </span>
                        <span className="om-game-community-tag">{platformName(item.gamePlatform, t)}</span>
                        <span className="om-game-community-tag">{regionLabel(item.region, t)}</span>
                        {item.selfReported && <span className="om-game-community-tag" data-tone="caution">{t('Self-reported')}</span>}
                        {newIds.has(item.id) && <span className="om-game-community-tag" data-tone="new">{t('New')}</span>}
                      </div>
                      <h3 className="om-game-community-title">{item.title[lang]}</h3>
                      <p className="om-game-community-summary">{item.summary[lang]}</p>
                      <div className="om-game-community-foot">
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
                        {engagement && (
                          <span className="om-game-community-engagement" title={t('Read on the original on {date}', { date: item.engagement?.readAt ?? '' })}>
                            <RemixIcon name={engagementIcons[engagement.kind]} size={12} />
                            {t(engagementTemplates[engagement.kind], { count: formatCommunityCount(engagement.value, locale) })}
                          </span>
                        )}
                        {onCreate && (
                          <Button variant="plain" type="button" className="om-game-community-action" data-tone="accent" onClick={() => create(item, index + 1)}>
                            <RemixIcon name="sparkling-line" size={13} />
                            <span>{t('Make one like this')}</span>
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </li>
          ))}
        </ol>
      )}

      {items.length > shown.length && (
        <div className="om-game-community-more">
          <Button
            variant="plain"
            type="button"
            className="om-game-community-action"
            onClick={() => { setVisibleCount(count => count + PAGE_SIZE); reportCommunityShowMore(); }}
          >
            {t('Show more ({count})', { count: items.length - shown.length })}
          </Button>
        </div>
      )}

      {items.length > 0 && (
        <p className="om-game-community-note">
          {t('Summaries are written by OpenGame and link to the original post. Amounts marked self-reported are the author’s own claim, not verified income and not a promise of earnings.')}
        </p>
      )}
    </section>
  );
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

function platformName(platform: CommunityFeedGamePlatform, t: Translate): string {
  const label = communityGamePlatformLabels[platform];
  if (!label) return platform;
  return platform === 'multi' || platform === 'mobile' || platform === 'web' ? t(label) : label;
}

function regionLabel(region: string, t: Translate): string {
  const label = communityRegionLabels[region];
  return label ? t(label) : region.toUpperCase();
}
