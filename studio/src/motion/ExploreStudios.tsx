import { Button } from 'open-design-ui/button';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { HorizontalRail } from './HorizontalRail';
import { collectionFacet, industryCollection } from './templateCollections';
import { TemplateIndustryMenu } from './TemplateIndustryMenu';
import { SkillSubmissionLink } from './SkillSubmissionLink';
import { templateContributionUrl } from './templateContribution';
import { MotionIcon } from './icons';
import { memo, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { exploreCommunities, findMediaStudio, findTechniqueStudio, type CreativeStudio, type ExploreCommunity, type MediaStudio } from '../../../shared/studio-catalog';
import type { GalleryTemplate, TemplatePage } from '../../../shared/catalog';
import type { ExploreFilters, TemplateCollection } from './workspacePageRouting';
import { languages, useI18n, type Locale } from '../i18n/I18n';
import { Select } from '../components/ui/Select';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { ExploreCoverImage } from './ExploreCoverImage';
import { ExploreGridPreview } from './ExploreGridPreview';
import { RemixIcon } from '../icons/RemixIcons';
import { discord } from './CommunityLink';
import { GITHUB_REPOSITORY } from './githubRepository';
import { clickOption, trackStudioClick } from './editorTracking';
import { creativeStudios, mediaEditorDestination, mediaLabels, motionStudio, sceneDestination, scenesForStudio, studioScenes, type StudioDestination } from './creativeStudios';
import { sceneExamples, type SceneExample } from './sceneShowcase';
import { editingPresets, motionSkills, skillCategories, type SkillCategory, type MotionSkill } from './skillCatalog';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import { ExploreActionLabel, ExploreTemplateCard, TemplatePromptAction, useExploreTemplates, useExploreTemplateShelf, type ExploreTemplateFilter } from './ExploreTemplates';
import { ExploreFableGames, ExploreGameTemplates, ModelCollection } from './ExploreStories';
import { GameCommunityExploreSection } from './game/GameCommunityExploreSection';
import { StoryCard } from './ModelStoryGallery';
import { gptImageStory, seedanceStory } from './exploreModelStories';
import { ExploreSpotlight, featuredSceneIds } from './ExploreSpotlight';
import { ExploreBlackFridayHero } from './ExploreBlackFridayHero';
import { NewsColumn } from './HomeNews';
import { MotionTemplateShelf } from './MotionTemplateShelf';
import { HomeGameShelf } from './HomeGameShelf';
import { HOME_COMMUNITY_PATH } from './homeRoutes';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { useInRouterContext, useLocation } from 'react-router';
import { ExploreBlackFridaySpotlight } from './ExploreBlackFridaySpotlight';
import type { ExploreCampaign } from './campaignAttribution';
import { SkillMedia } from './SkillMedia';
import { ExploreShelf } from './ExploreShelf';
import { TemplateCoverArrow, TemplateGalleryCard, TemplatePoster, TopBrandsLabel } from './TemplateGalleryCard';
import { generationMenuModels, imageScene } from './imageMenuModels';
import { openDesignModels } from '../../../shared/opendesign-models';
import { openDesignVideoModels } from '../../../shared/video-features';
import { useMediaCatalog } from './useMediaCatalog';
import { destinationTarget, reportCreativeClick, type CreativeTarget } from './exploreTracking';
import { skillCategoryId } from './pageTracking';
import { optionId, send, slugField } from './reporting';
import { ExploreDesignSection } from '../design/scenes/ExploreDesignSection';
import type { DesignTabId } from '../design/scenes/DesignSceneTabs';
import { scenarioDefinitions, type ScenarioId } from '../../../shared/scenarios';
import { communityGames, coverUrl, genreLabels } from './game/gameCatalog';
import { localizedGameTitle } from './game/gameSuperAgent';
import '../../../packages/design-system/studio/discovery.css';
import './sceneDiscovery.css';

// Home-only blocks load with the page that shows them, keeping model-hub catalogs and the game feed out of Explore's static graph.
const HomeLanding = lazyWithChunkReload(() => import('./HomeLanding').then(m => ({ default: m.HomeLanding })));
const HomeCommunity = lazyWithChunkReload(() => import('./HomeCommunity').then(m => ({ default: m.HomeCommunity })));

type ExploreArea = Parameters<typeof reportCreativeClick>[1];
const track = (area: ExploreArea, element: Parameters<typeof reportCreativeClick>[2], target: CreativeTarget = {}) => reportCreativeClick('explore', area, element, target);
/** Feed cards in the main feed report as explore_feed; cards inside a Studio section report that section as the collection. */
const cardArea = (section: string): { area: ExploreArea; collection?: string } => section === 'feed' ? { area: 'explore_feed' } : { area: 'explore_collection', collection: section };

function templateShelfTarget(value: ExploreTemplateFilter | null) {
  if (!value || value === 'all') return { collection_id: 'all' };
  const selectedFacet = collectionFacet(value);
  return {
    ...slugField('collection_id', value),
    ...(selectedFacet ? { filter_group: selectedFacet.key, ...optionId(selectedFacet.value) } : {}),
  };
}

const templateVideoDestination = mediaEditorDestination('text-to-video');
const discoveryStudios = [motionStudio, ...creativeStudios.filter(studio => studio.surface !== 'editor' && studio.id !== 'game')];
const mediaCollections = {
  image: { title: 'Image creation', description: 'Create an image from a description or edit a reference image.' },
  video: { title: 'Cinematic shots', description: 'Create a video shot from text or bring a still frame to life.' },
  audio: { title: 'Music and voiceover', description: 'Set a mood with music or turn a script into voiceover.' },
} as const;
const featuredStudios = [
  ['game', findTechniqueStudio('game')!],
  ['motion', motionStudio],
  ['cinema', findMediaStudio('cinema')!],
] as const;
const featuredGames = [
  'community-brushwild', 'community-crosstown', 'community-cloud-stunt-3d',
  'community-voidlight-depths', 'community-er-6-terrain-explorer', 'community-cinderwatch',
]
  .flatMap(id => communityGames.filter(game => game.id === id));
const featuredMotion = [
  'openmotion-isometric-card-flight', 'openmotion-nova-intro', 'openmotion-cinematic-logo',
  'openmotion-surreal-3d-poster', 'openmotion-bubble-field', 'openmotion-storybook-myth',
]
  .flatMap(id => motionSkills.filter(skill => skill.id === id));
const featuredCinema = ['text-to-video', 'video-camera-control', 'video-multi-shot', 'image-to-video'] as const;

const templatePreviewLimit = 8;
const skillFilters = [['all', 'All'], ...skillCategories.map(category => [category, category] as const)] as const;
/** Round-robin covered Skills across categories so the four-column preview fills two complete rows. */
const coveredByCategory = skillCategories.map(category => motionSkills.filter(skill => skill.category === category && skill.cover?.poster));
const featuredSkills = Array.from({ length: Math.max(...coveredByCategory.map(list => list.length)) }, (_, round) =>
  coveredByCategory.flatMap(list => list[round] ?? [])).flat().slice(0, templatePreviewLimit);

type ExploreProps = {
  campaign: ExploreCampaign;
  initialTemplateCollection?: TemplateCollection | null;
  onSkill: (id: string) => void;
  onChooseStudio: (studio: CreativeStudio) => void;
  onOpenMotionEditor: () => void;
  motionEditorDisabled: boolean;
  onNavigate: (target: StudioDestination, prompt?: string) => void;
  onModel: (id: string) => void;
  onModelHub: (id: string) => void;
  onCreators: (trigger: HTMLElement) => void;
  onOpenBlackFriday: (trigger: HTMLButtonElement) => void;
  onBrandKit: () => void;
  onMcp: (client?: 'claude') => void;
  onSelectDesignScene?: (scene: DesignTabId) => void;
  onOpenDesignProject?: (projectId: string) => void;
  onStartScenario: (id: ScenarioId) => void;
  onOpenScenarioHub?: () => void;
  onOpenGameStudio?: (gameId?: string, view?: 'templates') => void;
  onBuildGameInSuperAgent?: () => void;
  /** Opens a new Super Agent chat in its default mode. */
  onOpenAgent?: () => void;
  /** Owner-provided checkout-return marker so the hero stays covered while Explore is inside `<Activity>`. */
  onMarkHeroCheckoutReturn?: (entryId: string) => void;
  active: boolean;
  filters: ExploreFilters;
};

const FeedCard = memo(function FeedCard({ title, action, badge, studioLabel, description, poster, posterPosition, credit, onClick, sceneId, skillId, coverArrow, children }: {
  title: string; action?: 'Use this prompt' | 'Use Skill'; badge?: string; studioLabel?: string; description: string; poster?: string; posterPosition?: string; credit?: string; onClick: () => void; sceneId?: string;
  children?: ReactNode; skillId?: string; coverArrow?: boolean;
}) {
  const summary = <span className="om-feed-card-description">{description}</span>;
  return <Button variant="plain" className="om-scene-tile" data-scene={sceneId} data-skill-id={skillId} onClick={onClick}>
    <span className="om-scene-tile-art">
      {sceneId && <ExploreCoverImage src={poster} position={posterPosition} />}{children}
      {coverArrow && <span className="om-gallery-card-bottom om-feed-cover-arrow"><TemplateCoverArrow /></span>}
    </span>
    <span className="om-feed-template-copy">
      {credit && <small className="om-explore-credit">{credit}</small>}
      <span className="om-feed-card-title">
        <strong>{title}</strong>
        {badge && <span className="om-feed-skill-badge">{badge}</span>}
      </span>
      {studioLabel ? <span className="om-feed-card-meta"><span className="om-feed-card-label">{studioLabel}</span>{summary}</span> : summary}
      {action && <span className="om-nav-item om-feed-prompt-action"><ExploreActionLabel label={action} /></span>}
    </span>
  </Button>;
});

const SceneFeedCard = memo(function SceneFeedCard({ target, example, section, onNavigate, community, compact }: {
  target: StudioDestination; example: SceneExample; section: string; onNavigate: ExploreProps['onNavigate']; community?: string; compact?: boolean;
}) {
  const { t } = useI18n();
  const { scene, studio } = target;
  const handleClick = useCallback(() => {
    const { area, collection } = cardArea(section);
    track(area, 'open_scene', { ...destinationTarget(target), collection, community });
    onNavigate(target, t(example.prompt));
  }, [community, example.prompt, onNavigate, section, t, target]);
  // Name the top tab the card opens, matching the navigation it highlights.
  const destinationLabel = target.landing || target.mediaTab ? t(mediaLabels[studio.surface === 'media' ? studio.primaryModality : scene.modality]) : t(studio.title);
  return <FeedCard sceneId={scene.id} action={compact ? undefined : 'Use this prompt'} title={t(example.title)} coverArrow={compact && section === 'feed'}
    studioLabel={['cinema', 'design', 'feed'].includes(section) ? undefined : destinationLabel + ' · ' + t(scene.label)}
    description={t(scene.hint)} poster={example.poster} posterPosition={example.posterPosition} credit={example.credit}
    onClick={handleClick} />;
});

const threeDCardDescriptions: Partial<Record<string, string>> = {
  'three-js': 'Rotate a globe or product and show it from different camera angles.',
  'babylon-js': 'Light a product turntable and move the camera smoothly.',
  lume: 'Float cards or objects in 3D with lighting and camera movement.',
  blender: 'Animate a character with anticipation and follow-through.',
  'openmotion-isometric-card-flight': 'Fly in tilted UI cards, then straighten and enlarge the main screen.',
  'openmotion-surreal-3d-poster': 'Reveal a product among drifting clay shapes with oversized type behind it.',
};

const SkillFeedCard = memo(function SkillFeedCard({ skill, section, onSkill, community }: {
  skill: MotionSkill; section: string; onSkill: ExploreProps['onSkill']; community?: string;
}) {
  const { t } = useI18n();
  const onSkillsShelf = section === 'skills';
  const description = section === '3d' ? threeDCardDescriptions[skill.id] ?? skill.tagline : skill.tagline;
  const handleClick = useCallback(() => {
    const { area, collection } = cardArea(section);
    track(area, 'open_skill', { skill: skill.id, collection, community });
    onSkill(skill.id);
  }, [community, onSkill, section, skill.id]);
  return <FeedCard title={t(skill.title)} badge={onSkillsShelf ? undefined : 'Skill'} action={section === 'feed' ? 'Use Skill' : undefined} description={t(description)}
    skillId={skill.id} onClick={handleClick}>
    <SkillMedia skill={skill} brandedFallback />
  </FeedCard>;
});

const ShelfTemplateCard = memo(function ShelfTemplateCard({
  template,
  brandCredit,
  onSelect,
}: {
  template: GalleryTemplate;
  brandCredit: boolean;
  onSelect: (template: GalleryTemplate, trigger: HTMLButtonElement) => void;
}) {
  return <TemplateGalleryCard template={template} brandedFallback
    brandCredit={brandCredit} creditAboveTitle onSelect={onSelect} />;
});

function CommunitySpotlight({ community, skill, onChooseStudio }: {
  community: ExploreCommunity; skill: MotionSkill | undefined; onChooseStudio: ExploreProps['onChooseStudio'];
}) {
  const { t } = useI18n();
  const lead = creativeStudios.find(studio => studio.id === community.studios[0])!;
  return <section className="om-discovery-hero" aria-label={t(community.label)}>
    <div className="om-community-hero-art"><ExploreCoverImage src={skill?.cover?.poster} eager /></div>
    <div className="om-discovery-hero-copy"><span>{t('Communities')}</span><h2>{t(community.label)}</h2>
      <p>{t(community.description)}</p><Button variant="ghost" className="om-button h-auto" data-primary="media" onClick={() => { track('explore_spotlight', 'open_studio', { studio: lead.id, community: community.id }); onChooseStudio(lead); }}>{t(lead.title)}<RemixIcon name="arrow-right-line" size={16} /></Button>
    </div>
  </section>;
}

const TemplateSpotlight = memo(function TemplateSpotlight({ item, onTry }: { item: GalleryTemplate; onTry: (prompt: string) => void }) {
  const { t } = useI18n(), { openLibrary } = useWorkspaceChrome();
  const credit = item.authorName || item.author || item.brand;
  return <article className="om-featured-template"><Button variant="plain" className="om-featured-open" aria-label={t('Preview template {title}', { title: item.title })}
    onClick={event => { track('explore_featured', 'open_template', { template: item.id }); openLibrary(event.currentTarget, item); }}>
    <div className="om-featured-cover"><TemplatePoster key={item.id} template={item} eager brandedFallback /></div>
    <div className="om-featured-caption"><span className="om-feed-card-label">{t('Community template')}</span>
      {credit && <small className="om-explore-credit">{credit}</small>}
      <strong>{item.title}<RemixIcon name="arrow-right-up-line" size={22} /></strong>
    </div>
  </Button><TemplatePromptAction item={item} onTry={prompt => { track('explore_featured', 'try_prompt', { template: item.id }); onTry(prompt); }} /></article>;
});

const StudioCollection = memo(function StudioCollection({ active, studio, medium, homePreview, onChooseStudio, onSkill, onNavigate, onSelectDesignScene, onOpenDesignProject }: {
  active: boolean; studio: CreativeStudio; medium: ExploreFilters['medium']; homePreview: boolean;
} & Pick<ExploreProps, 'onChooseStudio' | 'onSkill' | 'onNavigate' | 'onSelectDesignScene' | 'onOpenDesignProject'>) {
  const { t } = useI18n();
  const community = exploreCommunities.find(item => item.studios[0] === studio.id);
  let description: string;
  let cards: ReactNode[];
  let title: string;
  if (studio.surface === 'media') {
    const collection = mediaCollections[studio.primaryModality];
    title = collection.title;
    description = collection.description;
    cards = scenesForStudio(studio).filter(scene => !medium || medium === scene.modality).flatMap(scene => {
      const target = mediaEditorDestination(scene);
      const examples = studio.id === 'design' ? sceneExamples[scene.id] : sceneExamples[scene.id].slice(0, 1);
      return examples.map(example => <SceneFeedCard key={scene.id + '/' + example.title} section={studio.id}
        target={target} example={example} onNavigate={onNavigate} compact={homePreview} />);
    });
  } else {
    if (medium && medium !== 'video') return null;
    title = community?.label ?? studio.title;
    description = studio.surface === 'editor' ? 'Animate type and shapes, then edit their timing on the timeline.' : community?.description ?? studio.briefHint;
    const techniques = studio.surface === 'techniques' ? studio.techniques : community?.source === 'templates' ? community.skills : [];
    cards = techniques.slice(0, templatePreviewLimit).flatMap(id => {
      const skill = motionSkills.find(item => item.id === id);
      return skill ? [<SkillFeedCard key={id} section={studio.id} skill={skill} onSkill={onSkill} />] : [];
    });
  }
  if (!cards.length) return null;
  // Image generation opens the unified Image editor; HTML design work keeps Design Studio as its own collection.
  const imageEditor = studio.id === 'design' ? mediaEditorDestination('text-to-image') : null;
  const openCollection = () => {
    if (imageEditor) {
      track('explore_collection', 'open_scene', { ...destinationTarget(imageEditor), collection: 'image' });
      onNavigate(imageEditor);
      return;
    }
    track('explore_collection', 'open_studio', { studio: studio.id, collection: studio.id });
    onChooseStudio(studio);
  };
  const collection = <section className="om-studio-collection" aria-label={t(title)} data-studio={imageEditor ? 'image' : studio.id}>
    <header className="om-discovery-heading"><div><h2>{t(title)}</h2><p className="om-muted">{t(description)}</p></div>
      {!homePreview && <Button variant="ghost" className="om-button h-auto" onClick={openCollection}>{t(imageEditor ? mediaLabels.image : studio.title)}<RemixIcon name="arrow-right-line" size={16} /></Button>}
    </header>
    {homePreview ? <ExploreGridPreview cards={cards} sectionLabel={title} onViewAll={openCollection} />
      : <HorizontalRail label={title} viewportClassName={imageEditor ? 'om-image-creation-cards' : 'om-studio-collection-cards'}>{cards}</HorizontalRail>}
  </section>;
  if (!imageEditor || !onSelectDesignScene || !onOpenDesignProject) return collection;
  return <>{collection}
    <section className="om-studio-collection" aria-label={t(studio.title)} data-studio={studio.id}>
      <header className="om-discovery-heading"><div><h2>{t(studio.title)}</h2></div>
        <Button variant="ghost" className="om-button h-auto" onClick={() => { track('explore_collection', 'open_studio', { studio: studio.id, collection: studio.id }); onChooseStudio(studio); }}>{t(studio.title)}<RemixIcon name="arrow-right-line" size={16} /></Button>
      </header>
      <ExploreDesignSection active={active} onSelectDesignScene={onSelectDesignScene} onOpenProject={onOpenDesignProject} />
    </section>
  </>;
});

function FeaturedStudios({ onOpenGame, onSkill, onNavigate, onChooseStudio }: {
  onOpenGame: (id: string) => void;
} & Pick<ExploreProps, 'onSkill' | 'onNavigate' | 'onChooseStudio'>) {
  const { t, locale } = useI18n();
  const cards = {
    game: featuredGames.map(game => <StoryCard key={game.id}
      title={localizedGameTitle(game, locale)} poster={coverUrl(game) ?? ''} labels={[t(genreLabels[game.genre])]} coverCaption tryGame
      onClick={() => onOpenGame(game.id)} />),
    motion: featuredMotion.map(skill => <StoryCard key={skill.id}
      title={skill.title} poster={skill.cover?.poster ?? ''} labels={[t(skill.category)]} coverCaption onClick={() => {
        track('explore_collection', 'open_skill', { skill: skill.id, collection: 'featured_studios' });
        onSkill(skill.id);
      }} />),
    cinema: featuredCinema.map(scene => {
      const target = mediaEditorDestination(scene);
      const example = sceneExamples[scene][0];
      return <StoryCard key={scene} title={example.title} poster={example.poster} position={example.posterPosition}
        credit={example.credit} creditUrl={example.creditUrl} labels={[t(target.scene.label)]} coverCaption onClick={() => {
          track('explore_collection', 'open_scene', { ...destinationTarget(target), collection: 'featured_studios' });
          onNavigate(target, t(example.prompt));
        }} />;
    }),
  };

  return <section aria-labelledby="explore-featured-studios">
    <Tabs defaultValue="game" className="om-explore-shelf">
      <header className="om-discovery-heading"><h2 id="explore-featured-studios">{t('Featured studios')}</h2></header>
      <HorizontalRail label="Featured studios" className="om-category-strip" viewportClassName="om-category-strip-viewport" plainArrows>
        <TabsList className="om-category-strip-track bg-transparent" aria-labelledby="explore-featured-studios">
          {featuredStudios.map(([id, studio]) => <Tab key={id} value={id} className="om-button om-filter-pill h-ctl font-medium">{t(studio.title)}</Tab>)}
        </TabsList>
      </HorizontalRail>
      {featuredStudios.map(([id, studio]) => <TabPanel key={id} value={id} className="om-route-surface">
        <ExploreGridPreview cards={cards[id]} sectionLabel={studio.title} className="om-explore-cover-preview om-explore-studio-preview" onViewAll={() => {
          track('explore_collection', 'open_studio', { studio: studio.id, collection: 'featured_studios' });
          onChooseStudio(studio);
        }} />
      </TabPanel>)}
    </Tabs>
  </section>;
}

const OPEN_DESIGN_SITE = 'https://open-design.ai';
const openDesignSiteLocalePrefix: Partial<Record<Locale, string>> = {
  'zh-CN': '/zh',
  ja: '/ja',
  ko: '/ko',
  de: '/de',
  fr: '/fr',
  ru: '/ru',
  es: '/es',
  'pt-BR': '/pt-br',
  it: '/it',
  tr: '/tr',
};
const openDesignSiteUrl = (locale: Locale, path: string) => `${OPEN_DESIGN_SITE}${openDesignSiteLocalePrefix[locale] ?? ''}${path}`;
type FooterSocialIcon = 'x' | 'discord' | 'github' | 'youtube';
const footerSocialLinks: ReadonlyArray<{ id: FooterSocialIcon; label: string; href: string }> = [
  { id: 'x', label: 'X', href: 'https://x.com/OpenDesignHQ' },
  { id: 'discord', label: discord.platform, href: discord.href },
  { id: 'github', label: 'GitHub', href: GITHUB_REPOSITORY },
  { id: 'youtube', label: 'YouTube', href: 'https://www.youtube.com/@Open-Design-ai' },
];
const footerWorkspaceExternalLinks = [
  { label: 'Documentation', href: `${GITHUB_REPOSITORY}/tree/main/docs` },
] as const;
const footerCompanyLinks: ReadonlyArray<{ label: string; path?: string; href?: string }> = [
  { label: 'About', path: '/about/' },
  { label: 'Careers', path: '/careers/' },
  { label: 'Terms of Service', path: '/terms/' },
  { label: 'Privacy Policy', path: '/privacy/' },
  { label: 'Refund Policy', path: '/refund-policy/' },
  { label: 'FAQ', path: '/faq/' },
  { label: 'Report an issue', href: `${GITHUB_REPOSITORY}/issues/new/choose` },
];
const footerBarLegalLinks = [
  { label: 'Privacy Policy', path: '/privacy/' },
  { label: 'Terms of Service', path: '/terms/' },
  { label: 'Refund Policy', path: '/refund-policy/' },
] as const;
const footerStudioOrder: ReadonlyArray<{ id: CreativeStudio['id']; label: string }> = [
  { id: 'game', label: 'Game Studio' },
  { id: 'motion', label: 'Motion Studio' },
  { id: 'design', label: 'Design Studio' },
  { id: 'ads', label: 'Ad Studio' },
];
const footerVideoScene = studioScenes.find(scene => scene.id === 'text-to-video')!;
const fallbackFooterImageModels = openDesignModels
  .filter(model => model.modality === 'image')
  .map(model => ({ key: `image:${model.modelId}`, label: model.label, modelId: `opendesign:${model.modelId}` }));
const fallbackFooterVideoModels = openDesignVideoModels
  .map(model => ({ key: `video:${model.modelId}`, label: model.label, modelId: `opendesign:${model.modelId}` }));

function FooterSocialGlyph({ id }: { id: FooterSocialIcon }) {
  switch (id) {
    case 'x':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.65l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25h6.815l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z" /></svg>;
    case 'discord':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.6 12.6 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127c-.598.349-1.22.645-1.873.891a.076.076 0 0 0-.04.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.056c.5-5.177-.838-9.674-3.549-13.66a.06.06 0 0 0-.031-.028zM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" /></svg>;
    case 'github':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.5 11.5 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222 0 1.606-.014 2.898-.014 3.293 0 .322.216.694.825.576C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg>;
    case 'youtube':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" /></svg>;
  }
}

const CapabilityIndex = memo(function CapabilityIndex({ active, onNavigate, onChooseStudio, onBrandKit, onMcp, onStartScenario, onOpenScenarioHub }: Pick<ExploreProps, 'active' | 'onModel' | 'onNavigate' | 'onChooseStudio' | 'onBrandKit' | 'onMcp' | 'onSkill' | 'onStartScenario' | 'onOpenScenarioHub'>) {
  const { t, locale, setLocale } = useI18n(), { openAssets, openModelSettings, openLibrary, openSkills } = useWorkspaceChrome();
  const gateway = useMediaCatalog(active);
  const catalogModels = gateway.catalog?.models ?? [];
  const catalogProviders = gateway.catalog?.status.providers ?? [];
  const liveImageModels = generationMenuModels(catalogModels, catalogProviders, imageScene).slice(0, 6);
  const liveVideoModels = generationMenuModels(catalogModels, catalogProviders, footerVideoScene).slice(0, 6);
  const imageModels = liveImageModels.length > 0
    ? liveImageModels.map(family => ({ key: family.key, label: family.label, modelId: family.representative.id }))
    : fallbackFooterImageModels;
  const videoModels = liveVideoModels.length > 0
    ? liveVideoModels.map(family => ({ key: family.key, label: family.label, modelId: family.representative.id }))
    : fallbackFooterVideoModels;
  const featuredStudios = footerStudioOrder
    .map(entry => ({ ...entry, studio: creativeStudios.find(studio => studio.id === entry.id) }))
    .filter((entry): entry is { id: CreativeStudio['id']; label: string; studio: CreativeStudio } => Boolean(entry.studio));

  return <footer className="om-capability-index" aria-label={t('Capability index')}><div className="om-capability-inner">
    <div className="om-capability-main">
      <div className="om-capability-brand">
        <h2 className="om-capability-sr-heading" lang="en">Open Design</h2>
        <a className="om-capability-brand-link" href={openDesignSiteUrl(locale, '/')} target="_blank" rel="noopener noreferrer" aria-label="OpenDesign">
          <BrandLogo variant="editor" />
        </a>
        <nav className="om-capability-social" aria-label={t('Social channels')}>
          {footerSocialLinks.map(link => (
            <a key={link.id} href={link.href} target="_blank" rel="noopener noreferrer" aria-label={link.label} title={link.label}>
              <FooterSocialGlyph id={link.id} />
            </a>
          ))}
        </nav>
        <div className="om-capability-locale">
          <Select
            label={t('Language')}
            value={locale}
            className="om-capability-locale-trigger"
            onCommit={value => {
              if (value !== locale) trackStudioClick('settings', 'language_change', undefined, undefined, clickOption(value));
              setLocale(value as Locale);
            }}
            options={languages.map(item => ({
              value: item.locale,
              label: item.label,
              icon: <RemixIcon name="global-line" size={16} />,
            }))}
          />
        </div>
      </div>
      <div className="om-capability-columns">
        {/* Column 1: Studios + Workflows */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Studios')}</h3>
            <div className="om-capability-list">
              {featuredStudios.map(({ id, label, studio }) => (
                <Button variant="plain" className="om-nav-item" key={id} onClick={() => {
                  track('capability_index', 'open_studio', { studio: studio.id });
                  onChooseStudio(studio);
                }}>{t(label)}</Button>
              ))}
            </div>
          </div>
          {onStartScenario && <div className="om-capability-section">
            <h3>{t('Workflows')}</h3>
            <div className="om-capability-list">
              {scenarioDefinitions.map(scenario => <Button variant="plain" className="om-nav-item" key={scenario.id} onClick={() => {
                track('capability_index', 'select_scene', { navTarget: 'workflows', studio: scenario.id });
                onStartScenario(scenario.id);
              }}>{t(scenario.title)}</Button>)}
              {onOpenScenarioHub && <Button variant="plain" className="om-nav-item om-capability-all-link" onClick={() => {
                track('capability_index', 'open_studio', { navTarget: 'workflows' });
                onOpenScenarioHub();
              }}>{t('All workflows')}<span aria-hidden="true"> →</span></Button>}
            </div>
          </div>}
        </div>

        {/* Column 2: Image models + Video models */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Image models')}</h3>
            <div className="om-capability-list">
              {imageModels.map(model => (
                <Button variant="plain" className="om-nav-item" key={model.key} onClick={() => {
                  const target = sceneDestination(imageScene, null, model.modelId);
                  track('capability_index', 'select_model', { medium: 'image', model: model.modelId, ...destinationTarget(target) });
                  onNavigate(target);
                }}>{model.label}</Button>
              ))}
            </div>
          </div>
          <div className="om-capability-section">
            <h3>{t('Video models')}</h3>
            <div className="om-capability-list">
              {videoModels.map(model => (
                <Button variant="plain" className="om-nav-item" key={model.key} onClick={() => {
                  const target = sceneDestination(footerVideoScene, null, model.modelId);
                  track('capability_index', 'select_model', { medium: 'video', model: model.modelId, ...destinationTarget(target) });
                  onNavigate(target);
                }}>{model.label}</Button>
              ))}
            </div>
          </div>
        </div>

        {/* Column 3: Generation (full column) */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Generation')}</h3>
            <div className="om-capability-list">
              {studioScenes.map(scene => (
                <Button variant="plain" className="om-nav-item" key={scene.id} onClick={() => {
                  const target = mediaEditorDestination(scene);
                  track('capability_index', 'select_scene', destinationTarget(target));
                  onNavigate(target);
                }}>{t(scene.label)}</Button>
              ))}
            </div>
          </div>
        </div>

        {/* Column 4: Workspace + Company */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Workspace')}</h3>
            <div className="om-capability-list">
              <Button variant="plain" className="om-nav-item" onClick={event => { track('capability_index', 'template_library'); openLibrary(event.currentTarget); }}>{t('Template library')}</Button>
              <Button variant="plain" className="om-nav-item" onClick={() => { track('capability_index', 'open_brand_kit'); onBrandKit(); }}>{t('Brand Kit')}</Button>
              <Button variant="plain" className="om-nav-item" onClick={() => { track('capability_index', 'open_assets'); openAssets(); }}>{t('Workspace assets')}</Button>
              <Button variant="plain" className="om-nav-item" onClick={() => { track('capability_index', 'open_providers'); openModelSettings(); }}>{t('Model providers')}</Button>
              <Button variant="plain" className="om-nav-item" onClick={() => { track('capability_index', 'open_mcp'); onMcp(); }}>{t('MCP · Connect Agent')}</Button>
              <div className="om-index-skills">
                <div className="om-subtitle">
                  <Button variant="plain" className="om-nav-item" onClick={event => {
                    track('capability_index', 'open_skills');
                    openSkills(null, event.currentTarget);
                  }}>{t('Skills')}<span aria-hidden="true"> →</span></Button>
                </div>
              </div>
              {footerWorkspaceExternalLinks.map(link => (
                <a key={link.label} className="om-capability-ext-link" href={link.href} target="_blank" rel="noopener noreferrer">{t(link.label)}</a>
              ))}
            </div>
          </div>
          <div className="om-capability-section">
            <h3>{t('Company')}</h3>
            <nav className="om-capability-list" aria-label={t('Company')}>
              {footerCompanyLinks.map(link => (
                <a key={link.label} className="om-capability-ext-link" href={link.href ?? openDesignSiteUrl(locale, link.path!)} target="_blank" rel="noopener noreferrer">{t(link.label)}</a>
              ))}
            </nav>
          </div>
        </div>
      </div>
    </div>
    <div className="om-capability-legal">
      <p className="om-capability-copyright" lang="en">
        <span>© 2026 Powerformer, Inc.</span>
        <span className="om-capability-dot" aria-hidden="true"> · </span>
        <a href={`${GITHUB_REPOSITORY}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer">Apache-2.0</a>
      </p>
      <nav className="om-capability-legal-links" aria-label={t('Legal and policy links')}>
        {footerBarLegalLinks.map((link, index) => (
          <span className="om-capability-legal-item" key={link.label}>
            {index > 0 && <span className="om-capability-dot" aria-hidden="true">·</span>}
            <a href={openDesignSiteUrl(locale, link.path)} target="_blank" rel="noopener noreferrer">{t(link.label)}</a>
          </span>
        ))}
      </nav>
    </div>
  </div></footer>;
});

function ExploreCollection({ community, firstPages, blackFridayHero, ...props }: ExploreProps & { firstPages: Map<string, TemplatePage>; community?: ExploreCommunity; blackFridayHero: boolean }) {
  const { t, locale } = useI18n();
  const { active, onNavigate, onChooseStudio, onSkill, filters, onOpenGameStudio, onBuildGameInSuperAgent } = props;
  const { openLibrary, openSkills } = useWorkspaceChrome();
  const [templateFilter, setTemplateFilter] = useState<ExploreTemplateFilter>(props.initialTemplateCollection ?? 'all');
  const [skillFilter, setSkillFilter] = useState<SkillCategory | 'all'>('all');
  const shelfSkills = (skillFilter === 'all' ? featuredSkills : motionSkills.filter(skill => skill.category === skillFilter)).slice(0, templatePreviewLimit);
  const specialty = community?.source === 'techniques' ? findTechniqueStudio(community.studio) : undefined;
  const skillIds = specialty?.techniques ?? (community?.source === 'templates' ? community.skills : undefined);
  const skills = skillIds ? skillIds.flatMap(id => motionSkills.filter(skill => skill.id === id)) : editingPresets;
  const medium = community ? null : filters.medium;
  const home = !community && !medium;
  const showTemplateSpotlight = Boolean(community) && !blackFridayHero;
  const showModelStories = !community && medium !== 'audio';
  const gateway = useMediaCatalog(active && showModelStories);
  const scenes = studioScenes.filter(scene => (!medium || scene.modality === medium) && (!community ||
    (community.source === 'templates' && community.scenes.some(id => id === scene.id))));
  const showMotion = !medium || medium === 'video';
  const showTemplates = showMotion && !specialty;
  const shelfPreviewLimit = home ? 12 : templatePreviewLimit;
  const firstPageLimit = home ? shelfPreviewLimit : community ? templatePreviewLimit : templatePreviewLimit + 2;
  const templates = useExploreTemplates(community?.source === 'techniques' ? undefined : community?.category ?? 'all', locale, '', firstPageLimit, firstPages);
  const showShelves = !community && showMotion;
  const shelf = useExploreTemplateShelf(templateFilter, locale, showShelves, active, templates, shelfPreviewLimit);
  const shelfItems = shelf.items;
  const facet = collectionFacet(shelf.collection);
  const firstTemplatePage = templates.pages[0];
  const firstPage = firstTemplatePage?.items ?? [];
  const featuredTemplate = medium ? undefined : firstPage[0];
  const initialTemplateError = templates.error && !firstTemplatePage;
  const communityId = community?.id;
  const viewCommunityTemplates = (trigger: HTMLButtonElement) => {
    track('explore_feed', 'view_all_templates', { community: communityId });
    openLibrary(trigger);
  };
  const tryVideoPrompt = useCallback((prompt: string) => onNavigate(templateVideoDestination, prompt), [onNavigate]);
  const handleCommunityTemplateOpen = useCallback((item: GalleryTemplate) => {
    track('explore_feed', 'open_template', { template: item.id, community: communityId });
  }, [communityId]);
  const handleCommunityTemplateTry = useCallback((prompt: string, item?: GalleryTemplate) => {
    track('explore_feed', 'try_prompt', { template: item?.id, community: communityId });
    tryVideoPrompt(prompt);
  }, [communityId, tryVideoPrompt]);
  const shelfCollection = shelf.collection;
  const handleSelectShelfTemplate = useCallback((template: GalleryTemplate, trigger: HTMLButtonElement) => {
    send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'open_template', ...slugField('template_id', template.id), ...(shelfCollection ? templateShelfTarget(shelfCollection) : {}) });
    openLibrary(trigger, template);
  }, [openLibrary, shelfCollection]);
  const sceneCards = scenes.filter(scene => community || medium || !featuredSceneIds.includes(scene.id)).map(scene => {
    return <SceneFeedCard key={scene.id} section="feed" target={mediaEditorDestination(scene)} example={sceneExamples[scene.id][0]}
      onNavigate={onNavigate} community={communityId} compact={home} />;
  });
  const skillCards = community && showMotion ? skills.map(skill => <SkillFeedCard key={skill.id} section="feed" skill={skill}
    onSkill={onSkill} community={communityId} />) : [];
  const templateCard = (item: GalleryTemplate) => <ExploreTemplateCard key={item.id} item={item}
    onOpen={handleCommunityTemplateOpen} onTry={home ? undefined : handleCommunityTemplateTry} />;
  const feedStart = showTemplateSpotlight && featuredTemplate ? 1 : 0;
  const firstTemplates = showTemplates ? firstPage.slice(feedStart).map(templateCard) : [];

  // Reserve the template slots so the scene and Skill beside each one stay in place on first load.
  if (showTemplates && templates.loading && !firstTemplatePage) {
    for (let i = 0; i < Math.max(sceneCards.length, skillCards.length, 1); i++) {
      firstTemplates.push(<div key={'pending-' + i} className="om-gallery-card" aria-hidden="true"><CoverPlaceholder className="om-feed-template-placeholder" /></div>);
    }
  }
  const firstGroup: ReactNode[] = [];
  for (let i = 0; i < Math.max(sceneCards.length, firstTemplates.length, skillCards.length); i++) {
    firstGroup.push(...[firstTemplates[i], sceneCards[i], skillCards[i]].filter(Boolean));
  }
  const openGameStudio = useCallback((gameId?: string, view?: 'templates') => {
    track('explore_featured', 'open_studio', { studio: 'game' });
    if (onOpenGameStudio) {
      onOpenGameStudio(gameId, view);
      return;
    }
    const studio = findTechniqueStudio('game');
    if (studio) onChooseStudio(studio);
  }, [onChooseStudio, onOpenGameStudio]);
  const openGameCommunity = useCallback(() => {
    if (onOpenGameStudio) {
      onOpenGameStudio(undefined, 'templates');
      return;
    }
    const studio = findTechniqueStudio('game');
    if (studio) onChooseStudio(studio);
  }, [onChooseStudio, onOpenGameStudio]);
  const openGameInSuperAgent = useMemo(() => onBuildGameInSuperAgent
    ? () => {
        track('explore_featured', 'open_studio', { studio: 'game', navTarget: 'super_agent' });
        onBuildGameInSuperAgent();
      }
    : undefined, [onBuildGameInSuperAgent]);
  const studioSection = (studio: CreativeStudio) => <StudioCollection key={studio.id} active={active} studio={studio} medium={medium}
    homePreview={home}
    onSelectDesignScene={home ? undefined : props.onSelectDesignScene} onOpenDesignProject={home ? undefined : props.onOpenDesignProject}
    onNavigate={onNavigate} onChooseStudio={onChooseStudio} onSkill={onSkill} />;
  const initialLoading = templates.loading && !firstTemplatePage;
  const feedLoading = templates.loading && (medium || firstTemplatePage);
  const feedError = templates.error && (!showTemplateSpotlight || !initialTemplateError);
  const feedEmpty = !templates.error && !templates.loading && !firstPage.length;
  const templateError = <div className="om-discovery-empty"><span>{t('Templates could not be loaded.')}</span><Button variant="ghost" className="om-button h-auto" onClick={templates.retry}>{t('Retry')}</Button></div>;
  const showFeatureSplit = showTemplateSpotlight && Boolean(featuredTemplate || initialTemplateError || initialLoading);
  return <>
    {!medium && <div className="om-explore-features" data-split={showFeatureSplit}>
      {community ? <CommunitySpotlight community={community} skill={skills[0]} onChooseStudio={onChooseStudio} /> :
        blackFridayHero ? <ExploreBlackFridaySpotlight active={active} onOpenBlackFriday={props.onOpenBlackFriday} onNavigate={onNavigate}
          onOpenMotionEditor={props.onOpenMotionEditor} motionEditorDisabled={props.motionEditorDisabled} onModelHub={props.onModelHub} /> :
        <ExploreSpotlight active={active} onOpenBlackFriday={props.onOpenBlackFriday} onNavigate={onNavigate}
          onOpenMotionEditor={props.onOpenMotionEditor} motionEditorDisabled={props.motionEditorDisabled} onModelHub={props.onModelHub} onStartScenario={props.onStartScenario}
          onOpenGameStudio={openGameStudio} onBuildGameInSuperAgent={openGameInSuperAgent} />}
      {showTemplateSpotlight && featuredTemplate && <TemplateSpotlight item={featuredTemplate} onTry={tryVideoPrompt} />}
      {showTemplateSpotlight && initialTemplateError && templateError}
      {showTemplateSpotlight && initialLoading && <CoverPlaceholder className="om-featured-template-skeleton" />}
    </div>}
    {home && <>
      <ExploreGameTemplates onOpenGame={openGameStudio} />
      <GameCommunityExploreSection onOpen={openGameCommunity} />
      <ExploreFableGames onOpenGame={openGameStudio} onOpenCollection={props.onModelHub} />
    </>}
    {showModelStories && medium !== 'image' && <ModelCollection story={seedanceStory} gateway={gateway} onNavigate={onNavigate} onModel={props.onModel} />}
    {home && studioSection(findMediaStudio('design')!)}
    {showModelStories && medium !== 'video' && <ModelCollection story={gptImageStory} gateway={gateway} onNavigate={onNavigate} onModel={props.onModel} />}
    {home && <FeaturedStudios onOpenGame={openGameStudio} onSkill={onSkill} onNavigate={onNavigate} onChooseStudio={onChooseStudio} />}
    <section className="om-explore-feed" aria-labelledby="om-feed-heading">
      <header className="om-discovery-heading">
        <div><h2 id="om-feed-heading">{t(community?.id === '3d-motion' ? '3D techniques' : 'Communities')}</h2>
          {specialty && <p className="om-muted">{t(specialty.briefHint)}</p>}
        </div>
        {!home && showTemplates && <div className="om-control-row">
          <Button type="button" variant="secondary" className="om-button" onClick={event => viewCommunityTemplates(event.currentTarget)}>{t('View all templates')}<RemixIcon name="arrow-right-line" size={16} /></Button>
          <Button type="button" variant="secondary" className="om-button" onClick={event => { track('explore_feed', 'creators', { community: communityId }); props.onCreators(event.currentTarget); }}>{t('Creators')}<RemixIcon name="arrow-right-line" size={16} /></Button>
        </div>}
      </header>
      {home ? <ExploreGridPreview cards={firstGroup} sectionLabel="Communities" fullRows={2} onViewAll={viewCommunityTemplates} />
        : <div className="om-feed-group">{firstGroup}</div>}
      {showTemplates && (feedLoading || feedError || feedEmpty) && <div className="om-feed-status">
        {feedLoading && <div className="om-feed-loading" aria-label={t('Loading templates…')} role="status">{[0, 1, 2].map(n => <CoverPlaceholder key={n} />)}</div>}
        {feedError && templateError}
        {feedEmpty && <span className="om-muted">{t('No templates available. Open the library or try again later.')}</span>}
      </div>}
    </section>
    {showShelves && <>
      <ExploreShelf title="Templates" categoriesLabel="Template categories" categories={shelf.categories} selected={templateFilter} plainCategoryArrows animateSelection={home}
        filters={(!home || facet?.key === 'industries') && <TemplateIndustryMenu portal industries={shelf.industries} selected={facet?.key === 'industries' ? [facet.value] : undefined}
          onSelect={value => {
            const next = value ? industryCollection(value) : 'all';
            send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'category_select', filter_group: 'industries', ...(value ? optionId(value) : { filter_value: 'all' }), ...slugField('collection_id', next) });
            setTemplateFilter(next);
          }} />}
        renderCategory={id => id === 'top-100-brands' ? <TopBrandsLabel /> : undefined}
        onCategory={next => {
          send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'category_select', ...templateShelfTarget(next) });
          setTemplateFilter(next);
        }}
        extraAction={!home && <a className="om-button" data-primary data-borderless href={templateContributionUrl} target="_blank" rel="noopener noreferrer"
          onClick={() => track('explore_feed', 'submit_video')}>{t('Submit template')}<MotionIcon name="arrow-up-right" size={15} /></a>}>
        {shelf.error && <div className="om-discovery-empty" role="alert"><span>{t('Templates could not be loaded.')}</span><Button type="button" variant="secondary" className="om-button" onClick={shelf.retry}>{t('Retry')}</Button></div>}
        {!shelf.error && !shelf.loading && !shelfItems.length && <p className="om-muted">{t('No templates available. Open the library or try again later.')}</p>}
        <div aria-busy={shelf.loading} aria-label={shelf.loading ? t('Loading templates…') : undefined}>
          <ExploreGridPreview sectionLabel="Templates" fullRows={home ? 2 : 1} onViewAll={trigger => {
            send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'view_all_templates', ...templateShelfTarget(shelf.collection) });
            openLibrary(trigger, undefined, shelf.collection ?? undefined);
          }} cards={shelf.loading ? Array.from({ length: shelfPreviewLimit }, (_, n) => <CoverPlaceholder key={n} className="om-feed-template-placeholder" />)
            : shelfItems.map(item => <ShelfTemplateCard key={item.id} template={item}
              brandCredit={shelf.collection === 'top-100-brands' || facet?.key === 'industries'} onSelect={handleSelectShelfTemplate} />)} />
        </div>
      </ExploreShelf>
      <ExploreShelf title="Skills" categoriesLabel="Skill category" categories={skillFilters} selected={skillFilter} plainCategoryArrows animateSelection={home}
        onCategory={next => {
          send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'skill_category', ...(next === 'all' ? {} : { skill_category: skillCategoryId(next) }) });
          setSkillFilter(next);
        }}
        extraAction={<SkillSubmissionLink explore />}>
        <ExploreGridPreview sectionLabel="Skills" onViewAll={trigger => {
          send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'open_skills', ...(skillFilter === 'all' ? {} : { skill_category: skillCategoryId(skillFilter) }) });
          openSkills(skillFilter === 'all' ? null : skillFilter, trigger);
        }} cards={shelfSkills.map(skill => <SkillFeedCard key={skill.id} skill={skill} section="skills" onSkill={onSkill} />)} />
      </ExploreShelf>
    </>}
    {!community && !home && discoveryStudios.map(studioSection)}
  </>;
}

/** Explore reads the route to tell home from its Community page; it also renders outside a router (embeds, tests). */
export function ExploreStudios(props: ExploreProps) {
  return useInRouterContext() ? <RoutedExploreStudios {...props} /> : <ExploreStudiosView {...props} pathname={window.location.pathname} />;
}

function RoutedExploreStudios(props: ExploreProps) {
  const { pathname } = useLocation();
  // While Explore sits hidden behind another page, keep the route it was showing, so returning to the
  // community feed finds its open post and filters instead of a freshly mounted home.
  const shown = useRef(pathname);
  // Only Explore's own paths count: on the way out the location changes before `active` turns off.
  if (props.active && (pathname === '/' || pathname === '/explore' || pathname.startsWith('/explore/'))) shown.current = pathname;
  return <ExploreStudiosView {...props} pathname={shown.current} />;
}

function ExploreStudiosView({ pathname, ...props }: ExploreProps & { pathname: string }) {
  const { t, locale } = useI18n();
  const { openLibrary, openSkills } = useWorkspaceChrome();
  const [firstPages] = useState(() => new Map<string, TemplatePage>());
  const { showHero: showBlackFridayHero, expire: expireHeroCampaign } = props.campaign;
  const community = exploreCommunities.find(item => item.id === props.filters.community);
  const isExploreHome = !community && !props.filters.medium;
  const openGame = (gameId?: string, view?: 'templates') => {
    if (props.onOpenGameStudio) props.onOpenGameStudio(gameId, view);
    else { const studio = findTechniqueStudio('game'); if (studio) props.onChooseStudio(studio); }
  };
  const homeTemplatesRoot = useRef<HTMLDivElement>(null);
  if (isExploreHome && pathname.replace(/\/$/, '') === HOME_COMMUNITY_PATH) {
    return <main className="om-explore" data-home-community>
      <Suspense fallback={null}><HomeCommunity onOpenGame={id => openGame(id)} onOpenAgent={() => props.onBuildGameInSuperAgent ? props.onBuildGameInSuperAgent() : openGame()} /></Suspense>
    </main>;
  }
  return <main className="om-explore" data-home-landing={isExploreHome || undefined}>
    {isExploreHome && <Suspense fallback={null}><HomeLanding showCampaignHero={showBlackFridayHero} active={props.active} onExpireCampaign={expireHeroCampaign}
      onMarkHeroCheckoutReturn={props.onMarkHeroCheckoutReturn} onOpenModelHub={props.onModelHub}
      onOpenAgent={() => props.onOpenAgent ? props.onOpenAgent() : props.onBuildGameInSuperAgent?.()} /></Suspense>}
    {showBlackFridayHero && !isExploreHome && <ExploreBlackFridayHero active={props.active} onExpire={expireHeroCampaign}
      onMarkCheckoutReturn={props.onMarkHeroCheckoutReturn} />}
    {isExploreHome ? <div className="om-discovery-page om-home-templates" ref={homeTemplatesRoot}>
      <HomeGameShelf onOpenGame={id => openGame(id)} onOpenAll={() => openGame(undefined, 'templates')} />
      <MotionTemplateShelf root={homeTemplatesRoot} active={props.active} maxItems={24} tracking={{ page: 'explore', area: 'explore_feed' }} />
      <NewsColumn onOpen={() => openGame(undefined, 'templates')} />
    </div> :     <div className="om-discovery-page">
      <header className={showBlackFridayHero || isExploreHome ? 'om-discovery-heading om-discovery-heading-compact' : 'om-discovery-heading'}>
        {!showBlackFridayHero && !isExploreHome && <h1 className="om-explore-title">{t(!community && props.filters.medium ? mediaLabels[props.filters.medium] : 'Explore')}</h1>}
        {isExploreHome && <nav className="om-explore-nav om-choice-tabs" aria-label={t('Explore')}>
          <Button type="button" variant="ghost" className="om-nav-item" icon={<RemixIcon className="om-explore-nav-icon" name="apps-2-line" size={16} />} onClick={event => {
            track('explore_tabs', 'template_library');
            openLibrary(event.currentTarget);
          }}>{t('Templates')}</Button>
          <Button type="button" variant="ghost" className="om-nav-item" icon={<RemixIcon className="om-explore-nav-icon" name="puzzle-line" size={16} />} onClick={event => {
            track('explore_tabs', 'open_skills');
            openSkills(null, event.currentTarget);
          }}>{t('Skills')}</Button>
        </nav>}
      </header>
      <div className="om-explore-sections" data-explore-home={isExploreHome}>
        <ExploreCollection key={locale + '/' + (community?.id ?? '')} firstPages={firstPages} community={community} blackFridayHero={showBlackFridayHero} {...props} />
      </div>
    </div>}
    <CapabilityIndex {...props} />
  </main>;
}
