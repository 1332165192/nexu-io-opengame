import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { isReadyBuiltInTemplate } from '../../../shared/game-contract';
import { scenarioCover } from '../scenario/scenarioCovers';
import { ExploreGridPreview } from './ExploreGridPreview';
import { HorizontalRail } from './HorizontalRail';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { Skeleton } from '../components/ui/Skeleton';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { ModelStoryGallery, StoryCard } from './ModelStoryGallery';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import type { useMediaCatalog } from './useMediaCatalog';
import { floatingCity, storyModels, type ModelStory } from './exploreModelStories';
import { animeOpeningScenario, mcpCapabilities, mcpScenarios } from './mcpCapabilities';
import { sceneExamples } from './sceneShowcase';
import { supportsScene, type StudioDestination } from './creativeStudios';
import { archivedSkillPoster } from './skillCatalog';
import { bundledGames, communityGames, coverUrl, gameApi, genreCovers, genreLabels, isMarketGame } from './game/gameCatalog';
import { buildGameLeaderboards, LEADERBOARD_IP_EXCLUDED } from './game/gameLeaderboardData';
import { localizedGameTitle } from './game/gameSuperAgent';

const claudeExamples = [
  {
    example: animeOpeningScenario,
    labels: ['GPT Image 2.6', 'Seedance 2.5'],
    poster: floatingCity.poster,
    credit: floatingCity.credit,
    creditUrl: floatingCity.creditUrl,
  },
  {
    example: mcpCapabilities.find(capability => capability.id === 'create')!,
    labels: ['Claude Code', 'Motion Studio'],
    poster: archivedSkillPoster('premium-halo'),
  },
  {
    example: mcpScenarios.find(scenario => scenario.id === 'video-camera-control')!,
    labels: ['Claude Code', 'Cinema Studio'],
    poster: sceneExamples['video-camera-control'][0].poster,
  },
  {
    example: mcpScenarios.find(scenario => scenario.id === 'scenario-black-friday')!,
    labels: ['Claude Code', 'Workflows'],
    poster: scenarioCover('black-friday'),
  },
];

type StoryActions = {
  onNavigate: (target: StudioDestination, prompt: string) => void;
  onModel: (id: string) => void;
  onClaude: (example?: string) => void;
};

function ModelFeature({ heading, title, tone, description, integration, action, children }: {
  heading: string; title: string; tone: string; description: string; integration?: string;
  action: ReactNode; children: ReactNode;
}) {
  return <section className="om-model-feature" aria-labelledby={heading} data-tone={tone}>
    <header className="om-model-feature-copy">
      {integration && <span className="om-model-feature-integration">{integration}</span>}
      <h2 id={heading} tabIndex={-1}>{title}</h2>
      <p>{description}</p>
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
  const featured = models.find(model => supportsScene(model, story.cases[0].destination.scene))
    ?? models.find(model => story.cases.some(c => supportsScene(model, c.destination.scene)));
  const action = loading ? <Skeleton className="om-story-action-skeleton" />
    : gateway.failed ? <Button type="button" variant="secondary" className="om-button" onClick={gateway.retry}>{t('Retry loading models')}</Button>
      : <Button type="button" variant="secondary" className="om-button" onClick={featured ? () => onModel(featured.id) : openModelSettings}>{t(featured ? 'View examples' : 'Manage providers')}<RemixIcon name="arrow-right-line" size={16} /></Button>;
  return <ModelFeature heading={'explore-' + story.id} title={story.title} tone={story.modality} description={t(story.description)} action={action}>
    <ModelStoryGallery story={story} models={models} loading={loading} onNavigate={onNavigate} brandedFallback showLabels={false} preview />
  </ModelFeature>;
});

const fallbackGameCatalog = [...communityGames, ...bundledGames];
const exploreGameTabs = [
  { id: 'money', label: 'Money-making games' },
  { id: 'play', label: 'For players' },
  { id: 'make', label: 'For creators' },
] as const;
const exploreGameLimit = 8;

export const ExploreGameTemplates = memo(function ExploreGameTemplates({ onOpenGame }: { onOpenGame: (id?: string, view?: 'templates') => void }) {
  const { t, locale } = useI18n();
  const [catalog, setCatalog] = useState(fallbackGameCatalog);

  useEffect(() => {
    let active = true;
    void gameApi.catalog().then(({ games, templateSource }) => {
      if (active && (games.length || templateSource === 'prism')) {
        setCatalog([...communityGames, ...games]);
      }
    }).catch(() => {
      // The bundled and community lists are available while the local catalog is offline.
    });
    return () => { active = false; };
  }, []);

  const gamesByTab = useMemo(() => {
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
      {exploreGameTabs.map(tab => (
        <TabPanel key={tab.id} value={tab.id} className="om-route-surface">
          {!gamesByTab[tab.id].length && <p className="om-muted">{t('No games yet')}</p>}
          <ExploreGridPreview className="om-explore-cover-preview" onViewAll={() => onOpenGame(undefined, 'templates')}
            cards={gamesByTab[tab.id].map((game, index) => (
              <StoryCard key={game.id} title={localizedGameTitle(game, locale)} labels={[t(genreLabels[game.genre])]}
                featureLabel={!game.multiplayer && isReadyBuiltInTemplate(game) ? '1-Click Remix' : undefined}
                poster={coverUrl(game) ?? genreCovers[game.genre] ?? ''} rank={index < 3 ? index + 1 : undefined} coverCaption tryGame
                onClick={() => onOpenGame(game.id)} />
            ))} />
        </TabPanel>
      ))}
    </Tabs>
  </section>;
});

export const ClaudeStories = memo(function ClaudeStories({ onClaude }: Pick<StoryActions, 'onClaude'>) {
  const { t } = useI18n();
  return <ModelFeature heading="explore-claude" title="Claude Fable 5.2" tone="agent" integration="OpenMotion MCP"
    description={t('Choose Fable in Claude Code to plan shots, work with your media models and build an editable film through MCP.')}
    action={<Button type="button" variant="primary" size="lg" data-tone="brand" className="max-w-full" onClick={() => onClaude()}><RemixIcon name="plug-line" size={16} />{t('Connect Claude Code')}</Button>}>
    {claudeExamples.map(({ example, labels, ...cover }) => (
      <StoryCard key={example.id} title={example.title} labels={labels.map(label => t(label))}
        description={example.description} {...cover} coverCaption onClick={() => onClaude(example.id)} />
    ))}
  </ModelFeature>;
});
