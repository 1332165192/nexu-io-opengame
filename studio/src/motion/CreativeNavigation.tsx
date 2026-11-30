import { ScrollArea } from '@base-ui/react/scroll-area';
import { McpClientAvatar } from './McpClientAvatar';
import { Button } from 'open-design-ui/button';
import type { CreativeStudio, MediaStudio, TechniqueStudio } from '../../../shared/studio-catalog';
import { useLayoutEffect, useId, useRef, useState, type ReactNode } from 'react';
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
import { ScenarioMegaMenu } from './ScenarioMegaMenu';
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
  onOpenScenario?: (id: ScenarioId, runId?: string) => void;
  onOpenScenarioHub?: () => void;
  onNavigate: (destination: StudioDestination | null) => void;
  onNavigateSound?: (destination: StudioDestination, soundTab?: SoundTabId | null) => void;
  currentPage: 'explore' | 'mcp' | 'agent' | null;
  onOpenPage: (page: 'explore' | 'mcp' | 'agent', client?: McpClient) => void;
  onOpenAgentStart: (mode: SuperAgentRouteMode | null) => void;
  /** The page this navigation is shown on, so its clicks segment by where the user was. */
  trackingPage: CreativePage;
};

type HeaderMenu = 'agent' | 'generate' | 'mcp' | 'workflows';
type HeaderEntry = Exclude<HeaderMenu, 'workflows'> | 'explore' | 'game';

export function CreativeNavigation({ specialty, onChooseStudio, destination, soundTab, motionActive, designActive, cinemaActive, scenarioActive, onOpenScenario, onOpenScenarioHub, onNavigate, onNavigateSound, currentPage, onOpenPage, onOpenAgentStart, overflowActions, trackingPage }: CreativeNavigationProps & { overflowActions?: (close: () => void) => ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<HeaderMenu | null>(null);
  const [popupHost, setPopupHost] = useState<HTMLElement>();
  const navId = useId();
  const rail = useRef<HTMLElement>(null);
  const trackPage = trackingPage;
  const track = (element: Parameters<typeof reportCreativeClick>[2], target: CreativeTarget) => reportCreativeClick(trackPage, 'creative_nav', element, target);

  const [visibleCount, setVisibleCount] = useState(Infinity);
  const [moreOpen, setMoreOpen] = useState(false);
  const [workflowsVisible, setWorkflowsVisible] = useState(true);
  const strip = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const workflows = useRef<HTMLDivElement>(null);
  const hasWorkflows = Boolean(onOpenScenario && onOpenScenarioHub);

  const choose = (action: () => void) => {
    const navigation = rail.current;
    if (open && navigation && !navigation.contains(document.activeElement)) {
      // A disappearing menu item must not reclaim focus from an input on the destination page.
      navigation.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus({ preventScroll: true });
    }
    setOpen(null);
    setMoreOpen(false);
    action();
  };
  const headerEntries: HeaderEntry[] = ['explore', 'game', 'generate', 'agent', 'mcp'];
  const studioStart = headerEntries.length;
  const count = studioStart + navStudios.length;
  const workflowsInOverflow = hasWorkflows && !workflowsVisible;
  const hasOverflowActions = Boolean(overflowActions);
  const hasMore = visibleCount < count || workflowsInOverflow || hasOverflowActions;

  useLayoutEffect(() => {
    const viewport = rail.current!;
    const row = strip.current!;
    const trigger = more.current!;
    setPopupHost(viewport.closest<HTMLElement>('dialog, [data-feedback-modal]') ?? undefined);
    const workflowSlot = workflows.current;
    const items = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-nav-slot]:not([data-nav-tail])'));
    const update = () => {
      const available = viewport.clientWidth;
      if (!available) return;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const widths = items.map(item => item.getBoundingClientRect().width);
      // Design and Motion can join the primary row after the main navigation.
      const maxVisible = Math.min(widths.length, studioStart + 2);
      const total = widths.slice(0, maxVisible).reduce((sum, width) => sum + width, 0) + gap * Math.max(0, maxVisible - 1);
      let nextCount = maxVisible;
      let used = total;
      if (maxVisible < widths.length || hasOverflowActions || total > available) {
        const compact = getComputedStyle(row).getPropertyValue('--compact-nav').trim() === '1';
        const limit = compact ? Math.min(4, maxVisible) : maxVisible;
        used = trigger.getBoundingClientRect().width;
        nextCount = 0;
        while (nextCount < limit && used + gap + widths[nextCount] <= available) {
          used += gap + widths[nextCount++];
        }
      }
      setVisibleCount(nextCount);
      // Workflows takes the final slot once the higher-priority links fit.
      if (workflowSlot) {
        setWorkflowsVisible(nextCount === maxVisible && used + gap + workflowSlot.getBoundingClientRect().width <= available);
      }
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
    if (workflowSlot) observer.observe(workflowSlot);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [studioStart, hasWorkflows, hasOverflowActions]);

  useLayoutEffect(() => {
    setOpen(null);
    if (!hasMore) setMoreOpen(false);
  }, [visibleCount, hasMore, workflowsInOverflow]);

  function menuOpenChange(menu: HeaderMenu, value: boolean, inPanel: boolean) {
    if (value && !inPanel) setMoreOpen(false);
    setOpen(previous => value ? menu : previous === menu ? null : previous);
  }

  function splitItem(id: 'mcp' | 'workflows', expanded: boolean, inPanel: boolean) {
    const isMcp = id === 'mcp';
    const label = isMcp ? 'MCP' : t('Workflows');
    const menuLabel = isMcp ? 'Generate with Open Design MCP' : label + ' · ' + t('Topics, campaigns and roles');
    const current = isMcp ? currentPage === 'mcp' : Boolean(scenarioActive);
    const where = { navTarget: id, inOverflow: inPanel };
    const activate = () => {
      track(isMcp ? 'nav_mcp' : 'nav_studio', where);
      choose(isMcp ? () => onOpenPage('mcp') : () => onOpenScenarioHub?.());
    };
    return <div className="om-nav-row om-creative-split" data-active={current}>
      <Popover container={popupHost} modal={false} openOnHover={!inPanel} hoverDelay={headerHoverDelay} open={expanded}
        onOpenChange={value => {
          if (value) prefetchStudioTarget(id);
          menuOpenChange(id, value, inPanel);
        }}
        aria-label={menuLabel} align="start"
        className={isMcp ? 'om-selection-panel om-creative-client-menu' : 'om-selection-panel om-creative-menu om-creative-mega om-creative-menu-workflows'}
        primaryAction={<Button variant="plain" className="om-nav-item om-nav-row-link" aria-label={isMcp ? undefined : label}
          aria-current={current ? 'page' : undefined} onPointerEnter={() => prefetchStudioTarget(id)}
          onPointerDown={() => prefetchStudioTarget(id)} onFocus={() => prefetchStudioTarget(id)} onClick={activate}>{label}</Button>}
        trigger={<Button variant="plain" className="om-nav-item om-nav-row-action" aria-label={menuLabel} aria-expanded={expanded}><RemixIcon name="arrow-down-s-line" size={12} /></Button>}>
        {isMcp ? <>
          <h2 lang="en">{menuLabel}</h2>
          <div className="om-mcp-client-grid">
            {mcpClients.filter(supportsLocalConnection).map(client => <Button variant="plain" className="om-nav-item" key={client.id}
              onClick={() => { track('select_client', { ...where, client: client.id }); choose(() => onOpenPage('mcp', client.id)); }}>
              <McpClientAvatar client={client} /><span>{t(client.name)}</span>
            </Button>)}
          </div>
        </> : onOpenScenario && onOpenScenarioHub && <ScenarioMegaMenu
          activeScenarioId={scenarioActive ?? null}
          onSelect={(scenarioId, runId) => {
            track('select_scene', { ...where, studio: scenarioId });
            choose(() => onOpenScenario(scenarioId, runId));
          }}
          onOpenHub={activate}
        />}
      </Popover>
    </div>;
  }

  function generationItem(expanded: boolean, inPanel: boolean) {
    const label = t('Generate assets');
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
      <ScrollArea.Root className="om-generation-scroll-area">
        <ScrollArea.Viewport className="om-generation-scroll-viewport">
          <ScrollArea.Content style={{ minWidth: 0 }}>
            <MediaGenerationMenu destination={destination} soundTab={soundTab} onGenerate={generate} onSelect={(next, source, tab) => {
              const kind = next.scene.modality;
              track(source === 'model' ? 'select_model' : 'select_scene', { navTarget: kind, inOverflow: inPanel, ...destinationTarget(next) });
              choose(() => (kind === 'audio' && onNavigateSound ? onNavigateSound(next, tab) : onNavigate(next)));
            }} />
          </ScrollArea.Content>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar className="om-generation-scrollbar" aria-hidden="true">
          <ScrollArea.Thumb className="om-generation-scrollbar-thumb" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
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
    if (entry === 'mcp') return splitItem(entry, expanded, inPanel);
    if (entry === 'agent') {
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
          <SuperAgentNavMenu onSelect={mode => choose(() => onOpenAgentStart(mode))} />
        </Popover>
      </div>;
    }
    return studioItem(navStudios[index - studioStart], inPanel);
  }

  function studioItem(studio: CreativeStudio, inPanel: boolean) {
    const isCurrent = studio.surface === 'editor' ? motionActive
      : (studio.id === 'design' && Boolean(designActive)) || (studio.id === 'cinema' && Boolean(cinemaActive))
        || (studio.id === destination?.studio.id && !destination?.landing && !destination?.mediaTab) || studio.id === specialty?.id;
    const badge = 'navBadge' in studio ? studio.navBadge : undefined;
    const badgeId = badge && studio.id !== '3d' ? navId + '-' + studio.id + (inPanel ? '-more' : '') : undefined;
    const preloadTarget = studio.surface === 'techniques' ? 'skills' : studio.id;
    const primaryGame = studio.id === 'game' && !inPanel;
    return <Button variant="plain" className={primaryGame ? 'om-nav-item om-game-nav-link' : 'om-nav-item'} data-coming-soon={badge === 'Coming soon' || undefined} aria-current={isCurrent ? 'page' : undefined}
      aria-label={t(studio.title)} title={primaryGame ? t(studio.title) : undefined} aria-describedby={badgeId} onPointerEnter={() => prefetchStudioTarget(preloadTarget)} onPointerDown={() => prefetchStudioTarget(preloadTarget)} onFocus={() => prefetchStudioTarget(preloadTarget)} onClick={() => { track('nav_studio', { navTarget: studio.id, studio: studio.id, inOverflow: inPanel }); choose(() => onChooseStudio(studio)); }}>
      {inPanel && <span className="om-studio-heading-icon"><RemixIcon name={studio.icon} size={17} /></span>}
      {primaryGame ? <>
        <span className="om-game-nav-label">{t(studio.title)}</span>
        <span className="om-game-nav-compact-label">{t('Games')}</span>
      </> : t(studio.title)}
      {badgeId && <span className="om-badge" data-nav-badge={badge} id={badgeId} lang="en">{badge}</span>}
    </Button>;
  }

  const studioMenuLabel = t('Studios');
  const indices = Array.from({ length: count }, (_, index) => index);
  const hidden = indices.slice(visibleCount);
  return <nav ref={rail} className="om-creative-navigation" data-compact-actions={overflowActions ? true : undefined} aria-label={t('Creative studio')}>
    <div className="om-creative-strip" ref={strip}>
      {indices.map(index => <div key={index} data-nav-slot="" data-studio-start={index === studioStart || undefined}
        data-stowed={index >= visibleCount || undefined} inert={index >= visibleCount}>{item(index)}</div>)}
      <div ref={more} data-stowed={!hasMore || undefined} inert={!hasMore}>
        <Popover container={popupHost} modal={false} align="end" openOnHover hoverDelay={headerHoverDelay} open={moreOpen && hasMore}
          onOpenChange={next => {
            if (next) {
              setOpen(null);
            } else {
              setOpen(previous => {
                if (!previous) return null;
                const inOverflow = previous === 'workflows' ? workflowsInOverflow : headerEntries.indexOf(previous) >= visibleCount;
                return inOverflow ? null : previous;
              });
            }
            setMoreOpen(next);
          }} aria-label={studioMenuLabel} className="om-selection-panel om-nav-more-panel"
          trigger={<Button variant="plain" type="button" className="om-nav-item om-creative-more-link" aria-label={studioMenuLabel} title={studioMenuLabel}>
            <RemixIcon name="more-line" size={17} /><span>{studioMenuLabel}</span>
          </Button>}>
          {moreOpen && (overflowActions || hidden.some(index => index < studioStart)) && <div className="om-nav-more-tools">
            {overflowActions?.(() => setMoreOpen(false))}
            {hidden.filter(index => index < studioStart).map(index => <div key={index}>{item(index, true)}</div>)}
          </div>}
          {moreOpen && <section aria-label={t('Studios')}>
            <div className="om-nav-more-studios">{hidden.filter(index => index >= studioStart).map(index => <div key={index}>{item(index, true)}</div>)}</div>
          </section>}
          {moreOpen && workflowsInOverflow && <div className="om-nav-more-tail">{splitItem('workflows', open === 'workflows', true)}</div>}
        </Popover>
      </div>
      {hasWorkflows && <div ref={workflows} data-nav-slot="" data-nav-tail="" data-stowed={workflowsInOverflow || undefined} inert={workflowsInOverflow}>
        {splitItem('workflows', open === 'workflows' && !workflowsInOverflow, false)}
      </div>}
    </div>
  </nav>;
}
