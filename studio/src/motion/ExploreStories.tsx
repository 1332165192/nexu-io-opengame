import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { isReadyBuiltInTemplate } from '../../../shared/game-contract';
import { ExploreGridPreview } from './ExploreGridPreview';
import { HorizontalRail } from './HorizontalRail';
import { ensureLocaleNamespaces, useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { Skeleton } from '../components/ui/Skeleton';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { ModelStoryGallery, StoryCard } from './ModelStoryGallery';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import type { useMediaCatalog } from './useMediaCatalog';
import { storyModels, type ModelStory } from './exploreModelStories';
import { reportCreativeClick } from './exploreTracking';
import { supportsScene, type StudioDestination } from './creativeStudios';
import { bundledGames, communityGames, coverUrl, gameApi, genreLabels, isMarketGame } from './game/gameCatalog';
import { buildGameLeaderboards, LEADERBOARD_IP_EXCLUDED } from './game/gameLeaderboardData';
import { localizedGameTitle } from './game/gameSuperAgent';
import { FABLE_5_2_HUB_ID, getFableCollectionGames } from './model-hubs/fableCollection';

type StoryActions = {
  onNavigate: (target: StudioDestination, prompt: string) => void;
  onModel: (id: string) => void;
};

function ModelFeature({ heading, title, tone, description, action, children }: {
  heading: string; title: string; tone: string; description?: string;
  action: ReactNode; children: ReactNode;
}) {
  return <section className="om-model-feature" aria-labelledby={heading} data-tone={tone}>
    <header className="om-model-feature-copy">
      <h2 id={heading} tabIndex={-1}>{title}</h2>
      {description && <p>{description}</p>}
      {action}
    </header>
    <div className="om-model-feature-examples">{children}</div>
  </section>;
}

export const ModelCollection = memo(function ModelCollection({ story, gateway, onNavigate, onModel }: {
  story: ModelStory; gateway: ReturnType<typeof useMediaCatalog>;
} & Pick<StoryActions, 'onNavigate' | 'onModel'>) {
  const { t } = useI18n(), { openModelSettings } = useWorkspaceChrome();
  const models = storyModels(story, gateway.catalog);
  const loading = !gateway.catalog && !gateway.failed;
  const previewStory = story.wideCase ? { ...story, cases: [...story.cases, story.wideCase] } : story;
  const featured = models.find(model => supportsScene(model, story.cases[0].destination.scene))
    ?? models.find(model => story.cases.some(c => supportsScene(model, c.destination.scene)));
  const action = loading ? <Skeleton className="om-story-action-skeleton" />
    : gateway.failed ? <Button type="button" variant="secondary" className="om-button" onClick={gateway.retry}>{t('Retry loading models')}</Button>
      : featured
        ? <Button type="button" variant="ghost" size="lg" className="text-step-14" onClick={() => onModel(featured.id)}>{t('View examples')}<RemixIcon name="arrow-right-line" size={18} /></Button>
        : <Button type="button" variant="secondary" className="om-button" onClick={openModelSettings}>{t('Manage providers')}<RemixIcon name="arrow-right-line" size={16} /></Button>;
  return <ModelFeature heading={'explore-' + story.id} title={story.title} tone={story.modality} description={t(story.description)} action={action}>
    <ModelStoryGallery story={previewStory} models={models} loading={loading} onNavigate={onNavigate} brandedFallback showLabels={false} preview />
  </ModelFeature>;
});

const fallbackGameCatalog = [...communityGames, ...bundledGames.map(game => ({ ...game, cover: null }))];
const exploreGameTabs = [
  { id: 'money', label: 'Money-making games' },
  { id: 'play', label: 'For players' },
  { id: 'make', label: 'For creators' },
] as const;
const exploreGameLimit = 8;
const loadingGameCards = Array.from({ length: exploreGameLimit }, (_, index) => <CoverPlaceholder key={index} />);

export const ExploreGameTemplates = memo(function ExploreGameTemplates({ onOpenGame }: { onOpenGame: (id?: string, view?: 'templates') => void }) {
  const { t, locale } = useI18n();
  const [catalog, setCatalog] = useState<typeof fallbackGameCatalog | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (loadedRef.current) return;
    let active = true;
    void gameApi.catalog().then(({ games, templateSource }) => {
      if (active) {
        loadedRef.current = true;
        setCatalog(games.length || templateSource === 'prism' ? [...communityGames, ...games] : fallbackGameCatalog);
      }
    }).catch(() => {
      if (active) setCatalog(fallbackGameCatalog);
    });
    return () => { active = false; };
  }, []);

  const gamesByTab = useMemo(() => {
    if (!catalog) return null;
    const boards = buildGameLeaderboards(catalog);
    const gamesOn = (id: 'monetize' | 'social') =>
      (boards.find(board => board.id === id)?.entries ?? []).slice(0, exploreGameLimit).map(entry => entry.game);
    const templates = catalog.filter(game => game.source === 'template' && isMarketGame(game) && !LEADERBOARD_IP_EXCLUDED.has(game.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { money: gamesOn('monetize'), play: gamesOn('social'), make: templates.slice(0, exploreGameLimit) };
  }, [catalog]);

  return <section aria-labelledby="explore-game-templates">
    <Tabs defaultValue="money" className="om-explore-shelf">
      <header className="om-discovery-heading">
        <h2 id="explore-game-templates">{t('Game leaderboards')}</h2>
      </header>
      <HorizontalRail label="Game leaderboards" className="om-category-strip" viewportClassName="om-category-strip-viewport" plainArrows>
        <TabsList className="om-category-strip-track bg-transparent" aria-labelledby="explore-game-templates">
          {exploreGameTabs.map(tab => <Tab key={tab.id} value={tab.id} className="om-button om-filter-pill h-ctl font-medium">{t(tab.label)}</Tab>)}
        </TabsList>
      </HorizontalRail>
      {exploreGameTabs.map(tab => {
        const games = gamesByTab?.[tab.id];
        return <TabPanel key={tab.id} value={tab.id} className="om-route-surface" aria-busy={!games}>
          {games?.length === 0 && <p className="om-muted">{t('No games yet')}</p>}
          <ExploreGridPreview sectionLabel="Game templates" className="om-explore-cover-preview" onViewAll={() => onOpenGame(undefined, 'templates')}
            cards={games?.map((game, index) => (
              <StoryCard key={game.id} title={localizedGameTitle(game, locale)} labels={[t(genreLabels[game.genre])]}
                featureLabel={!game.multiplayer && isReadyBuiltInTemplate(game) ? '1-Click Remix' : undefined}
                poster={coverUrl(game) ?? ''} rank={index < 3 ? index + 1 : undefined} coverCaption tryGame
                onClick={() => onOpenGame(game.id)} />
            )) ?? loadingGameCards} />
        </TabPanel>;
      })}
    </Tabs>
  </section>;
});

const fableShowcaseGames = getFableCollectionGames({ requireModelLabel: true });
// Keep Lanternfall's darker gameplay cover after the games with clearer cropped previews.
const lanternfallIndex = fableShowcaseGames.findIndex(game => game.id === 'community-lanternfall');
if (lanternfallIndex !== -1) fableShowcaseGames.push(...fableShowcaseGames.splice(lanternfallIndex, 1));

export const ExploreFableGames = memo(function ExploreFableGames({ onOpenGame, onOpenCollection }: {
  onOpenGame: (id: string) => void;
  onOpenCollection: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const sectionRef = useRef<HTMLElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const inViewRef = useRef(true);
  const manualPauseUntilRef = useRef(0);

  useEffect(() => {
    void ensureLocaleNamespaces(locale, ['game', 'model-hub']);
  }, [locale]);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        inViewRef.current = entries.some(entry => entry.isIntersecting);
      },
      { rootMargin: '120px 0px' },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof window === 'undefined') return;
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    let frame = 0;
    let lastTime = 0;
    let carry = 0;
    const speedPxPerSec = 52;

    const tick = (now: number) => {
      if (lastTime > 0 && inViewRef.current && !hoveredRef.current && !focusedRef.current && now >= manualPauseUntilRef.current) {
        const dt = Math.min(now - lastTime, 64);
        const half = scroller.scrollWidth / 2;
        if (half > scroller.clientWidth) {
          carry += (dt / 1000) * speedPxPerSec;
          const step = Math.floor(carry);
          if (step >= 1) {
            carry -= step;
            let next = scroller.scrollLeft + step;
            if (next >= half) next -= half;
            scroller.scrollLeft = next;
          }
        }
      }
      lastTime = now;
      frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const stepCarousel = useCallback((direction: -1 | 1) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const half = scroller.scrollWidth / 2;
    const firstCard = scroller.querySelector<HTMLElement>('.om-fable-marquee-card');
    const step = (firstCard?.offsetWidth ?? 320) + 16;
    manualPauseUntilRef.current = performance.now() + 1400;
    if (half > scroller.clientWidth) {
      if (direction < 0 && scroller.scrollLeft < step) {
        scroller.scrollLeft += half;
      } else if (direction > 0 && scroller.scrollLeft + step >= half) {
        scroller.scrollLeft -= half;
      }
    }
    scroller.scrollBy?.({ left: direction * step, behavior: 'smooth' });
  }, []);

  const playLabel = t('Play', undefined, 'game');
  const openCollection = () => {
    reportCreativeClick('explore', 'explore_collection', 'open_collection', { collection: FABLE_5_2_HUB_ID });
    onOpenCollection(FABLE_5_2_HUB_ID);
  };

  const renderCard = (game: typeof fableShowcaseGames[number], clone: boolean) => {
    const poster = coverUrl(game);
    const title = localizedGameTitle(game, locale);
    return (
      <Button
        key={clone ? `${game.id}-clone` : game.id}
        type="button"
        variant="plain"
        className="om-fable-marquee-card"
        data-marquee-clone={clone ? 'true' : undefined}
        aria-hidden={clone || undefined}
        tabIndex={clone ? -1 : undefined}
        onClick={() => onOpenGame(game.id)}
      >
        <span className="om-fable-marquee-media">
          {poster ? (
            <img src={poster} alt="" loading="lazy" decoding="async" />
          ) : (
            <CoverPlaceholder className="om-fable-marquee-placeholder" />
          )}
        </span>
        <span className="om-fable-marquee-scrim" aria-hidden="true" />
        <span className="om-fable-marquee-play" aria-hidden="true">{playLabel}</span>
        <span className="om-fable-marquee-caption">
          <strong>{title}</strong>
          <span className="om-fable-marquee-chip">{t(genreLabels[game.genre])}</span>
        </span>
      </Button>
    );
  };

  return (
    <section ref={sectionRef} className="om-fable-marquee-banner" aria-labelledby="explore-claude">
      <div className="om-fable-marquee-grid-bg" aria-hidden="true" />
      <header className="om-fable-marquee-head">
        <div className="om-fable-marquee-center">
          <h2 id="explore-claude" tabIndex={-1} className="sr-only">{t('Fable 5.2 Game Showcase')}</h2>
          <div className="om-fable-marquee-emblem" lang="en" aria-hidden="true">
            <span className="om-fable-marquee-emblem-main">FABLE</span>
            <span className="om-fable-marquee-emblem-ver">5.2</span>
          </div>
          <p className="om-fable-marquee-sub">
            {t('Generate complete 3D and web games from a single prompt, or play curated Fable 5.2 creations')}
          </p>
          <Button
            type="button"
            variant="plain"
            className="om-fable-marquee-cta"
            aria-label={t('View all') + ' · ' + t('Fable 5.2 Game Showcase')}
            onClick={openCollection}
          >
            {t('Explore Fable 5.2')}
          </Button>
        </div>
      </header>

      <div
        className="om-fable-marquee-stage"
        onMouseEnter={() => { hoveredRef.current = true; }}
        onMouseLeave={() => { hoveredRef.current = false; }}
        onFocusCapture={() => { focusedRef.current = true; }}
        onBlurCapture={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focusedRef.current = false;
        }}
      >
        <Button
          type="button"
          variant="plain"
          className="om-fable-marquee-arrow om-fable-marquee-arrow-prev"
          aria-label={t('Previous')}
          onClick={() => stepCarousel(-1)}
        >
          <RemixIcon name="arrow-left-s-line" size={20} aria-hidden="true" />
        </Button>

        <div ref={scrollerRef} className="om-fable-marquee-scroller">
          <div className="om-fable-marquee-track">
            {fableShowcaseGames.map(game => renderCard(game, false))}
            {fableShowcaseGames.map(game => renderCard(game, true))}
          </div>
        </div>

        <Button
          type="button"
          variant="plain"
          className="om-fable-marquee-arrow om-fable-marquee-arrow-next"
          aria-label={t('Next')}
          onClick={() => stepCarousel(1)}
        >
          <RemixIcon name="arrow-right-s-line" size={20} aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
});
