import { McpClientAvatar } from './McpClientAvatar';
import { Button } from 'open-design-ui/button';
import type { CreativeStudio, MediaStudio, TechniqueStudio } from '../../../shared/studio-catalog';
import { useLayoutEffect, useId, useRef, useState } from 'react';
import type { Modality } from '../../../shared/gateway';
import { Popover } from '../components/ui/Popover';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { creativeStudios, sceneDestination, scenesForStudio, type StudioDestination } from './creativeStudios';
import { mcpClients, supportsLocalConnection, type McpClient } from './mcpClients';
import { MediaGenerationMenu } from './MediaGenerationMenu';
import { destinationTarget, reportCreativeClick, type CreativePage, type CreativeTarget } from './exploreTracking';
import type { SoundTabId } from './soundTabs';
import type { ScenarioId } from '../../../shared/scenarios';
import { prefetchStudioTarget } from '../router/routePrefetch';
import { SuperAgentNavMenu } from './SuperAgentNavMenu';
import type { SuperAgentRouteMode } from './workspacePageRouting';

const gameStudio = creativeStudios.find(studio => studio.id === 'game')!;
const navStudios = creativeStudios.filter(studio => studio.id !== 'game');
const headerHoverDelay = 0;

export type CreativeNavigationProps = {
  onChooseStudio: (studio: CreativeStudio, kind?: Modality) => void;
  specialty: TechniqueStudio | null;
  destination: StudioDestination | null;
  soundTab?: SoundTabId | null;
  motionActive: boolean;
  designActive?: boolean;
  cinemaActive?: boolean;
  scenarioActive?: ScenarioId | 'hub' | null;
  onOpenScenarioHub?: () => void;
  onNavigate: (destination: StudioDestination | null) => void;
  onNavigateSound?: (destination: StudioDestination, soundTab?: SoundTabId | null) => void;
  currentPage: 'explore' | 'mcp' | 'agent' | null;
  onOpenPage: (page: 'explore' | 'mcp' | 'agent', client?: McpClient) => void;
  onOpenAgentStart: (mode: SuperAgentRouteMode | null) => void;
  onNavigateFromHeader?: (action: () => void) => void;
  /** The page this navigation is shown on, so its clicks segment by where the user was. */
  trackingPage: CreativePage;
};

type HeaderMenu = 'agent' | 'generate' | 'mcp';
const headerEntries = ['explore', 'game', 'generate', 'agent', 'mcp'] as const;

export function CreativeNavigation({ specialty, onChooseStudio, destination, soundTab, motionActive, designActive, cinemaActive, scenarioActive, onOpenScenarioHub, onNavigate, onNavigateSound, currentPage, onOpenPage, onOpenAgentStart, onNavigateFromHeader, trackingPage }: CreativeNavigationProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState<HeaderMenu | null>(null);
  const [popupHost, setPopupHost] = useState<HTMLElement>();
  const navId = useId();
  const rail = useRef<HTMLElement>(null);
  const trackPage = trackingPage;
  const track = (element: Parameters<typeof reportCreativeClick>[2], target: CreativeTarget) => reportCreativeClick(trackPage, 'creative_nav', element, target);

  const [visibleCount, setVisibleCount] = useState(Infinity);
  const [moreOpen, setMoreOpen] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);

  const choose = (action: () => void) => {
    const navigation = rail.current;
    if (open && navigation && !navigation.contains(document.activeElement)) {
      // A disappearing menu item must not reclaim focus from an input on the destination page.
      navigation.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus({ preventScroll: true });
    }
    setOpen(null);
    setMoreOpen(false);
    if (onNavigateFromHeader) onNavigateFromHeader(action);
    else action();
  };
  const hasMore = visibleCount < headerEntries.length;

  useLayoutEffect(() => {
    const viewport = rail.current!;
    const row = strip.current!;
    const trigger = more.current!;
    setPopupHost(viewport.closest<HTMLElement>('dialog, [data-feedback-modal]') ?? undefined);
    const items = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-nav-slot]'));
    const update = () => {
      const available = viewport.clientWidth;
      if (!available) return;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const widths = items.map(item => item.getBoundingClientRect().width);
      const total = widths.reduce((sum, width) => sum + width, 0) + gap * (widths.length - 1);
      if (total <= available) {
        setVisibleCount(widths.length);
        return;
      }
      let used = trigger.getBoundingClientRect().width;
      let nextCount = 0;
      while (nextCount < widths.length && used + gap + widths[nextCount] <= available) {
        used += gap + widths[nextCount++];
      }
      setVisibleCount(nextCount);
    };
    update();
    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        update();
      });
    };
    const observer = new ResizeObserver(scheduleUpdate);
    [viewport, trigger, ...items].forEach(element => observer.observe(element));
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    setOpen(null);
    if (!hasMore) setMoreOpen(false);
  }, [visibleCount, hasMore]);

  function menuOpenChange(menu: HeaderMenu, value: boolean, inPanel: boolean) {
    if (value && !inPanel) setMoreOpen(false);
    setOpen(previous => value ? menu : previous === menu ? null : previous);
  }

  function mcpItem(expanded: boolean, inPanel: boolean) {
    const menuLabel = 'Generate with Open Design MCP';
    const current = currentPage === 'mcp';
    const where = { navTarget: 'mcp', inOverflow: inPanel };
    return <div className="om-nav-row om-creative-split" data-active={current}>
      <Popover container={popupHost} modal={false} openOnHover={!inPanel} hoverDelay={headerHoverDelay} open={expanded}
        onOpenChange={value => {
          if (value) prefetchStudioTarget('mcp');
          menuOpenChange('mcp', value, inPanel);
        }}
        aria-label={menuLabel} align="start"
        className="om-selection-panel om-creative-client-menu"
        primaryAction={<Button variant="plain" className="om-nav-item om-nav-row-link"
          aria-current={current ? 'page' : undefined} onPointerEnter={() => prefetchStudioTarget('mcp')}
          onPointerDown={() => prefetchStudioTarget('mcp')} onFocus={() => prefetchStudioTarget('mcp')}
          onClick={() => { track('nav_mcp', where); choose(() => onOpenPage('mcp')); }}>MCP</Button>}
        trigger={<Button variant="plain" className="om-nav-item om-nav-row-action" aria-label={menuLabel} aria-expanded={expanded}><RemixIcon name="arrow-down-s-line" size={12} /></Button>}>
        <h2 lang="en">{menuLabel}</h2>
        <div className="om-mcp-client-grid">
          {mcpClients.filter(supportsLocalConnection).map(client => <Button variant="plain" className="om-nav-item" key={client.id}
            onClick={() => { track('select_client', { ...where, client: client.id }); choose(() => onOpenPage('mcp', client.id)); }}>
            <McpClientAvatar client={client} /><span>{t(client.name)}</span>
          </Button>)}
        </div>
      </Popover>
    </div>;
  }

  function generationItem(expanded: boolean, inPanel: boolean) {
    const label = t('Generation tools');
    const current = destination?.landing || destination?.mediaTab;
    const generate = (studio: MediaStudio) => {
      const kind = studio.primaryModality;
      track('nav_media', { navTarget: kind, inOverflow: inPanel });
      choose(() => {
        if (kind === 'audio') {
          onChooseStudio(studio, kind);
          return;
        }
        const sameModality = destination?.studio.id === studio.id && destination.scene.modality === kind;
        const scenes = scenesForStudio(studio);
        const scene = sameModality ? destination.scene : scenes.find(item => item.modality === kind) ?? scenes[0];
        onNavigate(sceneDestination(scene, null, sameModality ? destination.model : null));
      });
    };
    return <Popover container={popupHost} modal={false} align="start" open={expanded} openOnHover={!inPanel} hoverDelay={headerHoverDelay}
      initialFocus={openType => openType === 'keyboard'}
      onOpenChange={value => menuOpenChange('generate', value, inPanel)}
      aria-label={label} className="om-selection-panel om-creative-menu om-generation-menu"
      trigger={<Button variant="plain" className="om-nav-item om-generation-nav-link" aria-label={label} aria-current={current ? 'location' : undefined}>
        {label}<RemixIcon name="arrow-down-s-line" size={14} />
      </Button>}>
      <MediaGenerationMenu destination={destination} soundTab={soundTab} onGenerate={generate} onSelect={(next, source, tab) => {
        const kind = next.scene.modality;
        track(source === 'model' ? 'select_model' : 'select_scene', { navTarget: kind, inOverflow: inPanel, ...destinationTarget(next) });
        choose(() => (kind === 'audio' && onNavigateSound ? onNavigateSound(next, tab) : onNavigate(next)));
      }} />
    </Popover>;
  }

  function item(index: number, inPanel = false) {
    const entry = headerEntries[index];
    const expanded = open === entry && (index >= visibleCount) === inPanel;
    if (entry === 'explore') return <Button variant="plain" className="om-nav-item om-explore-link" aria-label={t('Explore')} title={t('Explore')}
      aria-current={currentPage === 'explore' ? 'page' : undefined} onPointerEnter={() => prefetchStudioTarget('explore')} onPointerDown={() => prefetchStudioTarget('explore')} onFocus={() => prefetchStudioTarget('explore')} onClick={() => { track('nav_explore', { navTarget: 'explore', inOverflow: inPanel }); choose(() => onOpenPage('explore')); }}>
      <RemixIcon name="global-line" size={17} /><span>{t('Explore')}</span>
    </Button>;
    if (entry === 'game') return studioItem(gameStudio, inPanel);
    if (entry === 'generate') return generationItem(expanded, inPanel);
    if (entry === 'mcp') return mcpItem(expanded, inPanel);
    const menuLabel = t('Super Agent') + ' · ' + t('Features');
    return <div className="om-nav-row om-creative-split" data-active={currentPage === 'agent'}>
      <Popover container={popupHost} modal={false} open={expanded} openOnHover={!inPanel} hoverDelay={headerHoverDelay}
        onOpenChange={value => menuOpenChange('agent', value, inPanel)}
        aria-label={menuLabel} align={inPanel ? 'start' : 'center'}
        className="om-selection-panel om-creative-menu om-creative-mega om-creative-menu-agent"
        primaryAction={<Button variant="plain" type="button" className="om-nav-item om-nav-row-link om-super-agent-nav-link" aria-label={t('Super Agent')}
          aria-current={currentPage === 'agent' ? 'page' : undefined} onPointerEnter={() => prefetchStudioTarget('agent')} onPointerDown={() => prefetchStudioTarget('agent')} onFocus={() => prefetchStudioTarget('agent')} onClick={() => choose(() => onOpenPage('agent'))}>
          {t('Super Agent')}
        </Button>}
        trigger={<Button variant="plain" type="button" className="om-nav-item om-nav-row-action" aria-label={menuLabel} aria-expanded={expanded}><RemixIcon name="arrow-down-s-line" size={12} /></Button>}>
        <SuperAgentNavMenu
          onSelect={mode => choose(() => onOpenAgentStart(mode))}
          studios={navStudios.map(studio => studioItem(studio, true))}
          workflow={onOpenScenarioHub && (
            <Button variant="secondary" type="button" className="om-agent-nav-workflow" aria-current={scenarioActive ? 'page' : undefined}
              icon={<RemixIcon name="route-line" size={16} aria-hidden="true" />}
              onPointerEnter={() => prefetchStudioTarget('workflows')} onFocus={() => prefetchStudioTarget('workflows')}
              onClick={() => { track('nav_studio', { navTarget: 'workflows', inOverflow: true }); choose(onOpenScenarioHub); }}>
              {t('All workflows')}<RemixIcon name="arrow-right-line" size={15} aria-hidden="true" />
            </Button>
          )}
        />
      </Popover>
    </div>;
  }

  function studioItem(studio: CreativeStudio, inPanel: boolean) {
    const isCurrent = studio.surface === 'editor' ? motionActive
      : (studio.id === 'design' && Boolean(designActive)) || (studio.id === 'cinema' && Boolean(cinemaActive))
        || (studio.id === destination?.studio.id && !destination?.landing && !destination?.mediaTab) || studio.id === specialty?.id;
    const badge = 'navBadge' in studio ? studio.navBadge : undefined;
    const badgeId = badge && studio.id !== '3d' ? navId + '-' + studio.id + (inPanel ? '-more' : '') : undefined;
    const preloadTarget = studio.surface === 'techniques' ? 'skills' : studio.id;
    const primaryGame = studio.id === 'game' && !inPanel;
    return <Button key={studio.id} variant="plain" className={primaryGame ? 'om-nav-item om-game-nav-link' : 'om-nav-item'} data-coming-soon={badge === 'Coming soon' || undefined} aria-current={isCurrent ? 'page' : undefined}
      aria-label={t(studio.title)} title={primaryGame ? t(studio.title) : undefined} aria-describedby={badgeId} onPointerEnter={() => prefetchStudioTarget(preloadTarget)} onPointerDown={() => prefetchStudioTarget(preloadTarget)} onFocus={() => prefetchStudioTarget(preloadTarget)} onClick={() => { track('nav_studio', { navTarget: studio.id, studio: studio.id, inOverflow: inPanel }); choose(() => onChooseStudio(studio)); }}>
      {inPanel && <span className="om-studio-heading-icon"><RemixIcon name={studio.icon} size={17} /></span>}
      {primaryGame ? <>
        <span className="om-game-nav-label">{t(studio.title)}</span>
        <span className="om-game-nav-compact-label">{t('Games')}</span>
      </> : t(studio.title)}
      {badgeId && <span className="om-badge" data-nav-badge={badge} id={badgeId} lang="en">{badge}</span>}
    </Button>;
  }

  const moreLabel = t('More');
  const indices = headerEntries.map((_, index) => index);
  const hidden = indices.slice(visibleCount);
  return <nav ref={rail} className="om-creative-navigation" aria-label={t('Creative studio')}>
    <div className="om-creative-strip" ref={strip}>
      {indices.map(index => <div key={index} data-nav-slot={headerEntries[index]}
        data-stowed={index >= visibleCount || undefined} inert={index >= visibleCount}>{item(index)}</div>)}
      <div ref={more} data-stowed={!hasMore || undefined} inert={!hasMore}>
        <Popover container={popupHost} modal={false} align="end" openOnHover hoverDelay={headerHoverDelay} open={moreOpen && hasMore}
          onOpenChange={next => {
            if (next) {
              setOpen(null);
            } else {
              setOpen(previous => {
                if (!previous) return null;
                const inOverflow = headerEntries.indexOf(previous) >= visibleCount;
                return inOverflow ? null : previous;
              });
            }
            setMoreOpen(next);
          }} aria-label={moreLabel} className="om-selection-panel om-nav-more-panel"
          trigger={<Button variant="plain" type="button" className="om-nav-item om-creative-more-link" aria-label={moreLabel}>
            <RemixIcon name="more-line" size={17} /><span>{moreLabel}</span>
          </Button>}>
          {moreOpen && <div className="om-nav-more-tools">
            {hidden.map(index => <div key={index}>{item(index, true)}</div>)}
          </div>}
        </Popover>
      </div>
    </div>
  </nav>;
}
