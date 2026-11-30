// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scenarioCategories, scenarioDefinitions, type ScenarioId } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import { CreativeNavigation, type CreativeNavigationProps } from './CreativeNavigation';
import { selectMegaMenuRecentRuns } from './ScenarioMegaMenu';

vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes('/motion-api/phase1/call') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (body?.arguments?.action === 'scenario' && body?.arguments?.scenario?.command === 'list') {
          return Response.json({
            runs: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                scenarioId: 'black-friday',
                title: 'Holiday Tote Campaign',
                createdAt: 1000,
                updatedAt: 2000,
                archivedAt: null,
                revision: 2,
                activeStepId: 'product-images',
                poolCount: 3,
                doneSteps: 1,
                pendingJobs: 0,
              },
            ],
            nextOffset: null,
          });
        }
      }
      return Response.json({ models: [], status: { providers: [] } });
    }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function baseProps(overrides: Partial<CreativeNavigationProps> = {}): CreativeNavigationProps {
  return {
    onChooseStudio: vi.fn(),
    specialty: null,
    destination: null,
    motionActive: false,
    onNavigate: vi.fn(),
    currentPage: 'explore',
    onOpenPage: vi.fn(),
    onOpenAgentStart: vi.fn(),
    trackingPage: 'explore',
    scenarioActive: null,
    onOpenScenario: vi.fn(),
    onOpenScenarioHub: vi.fn(),
    ...overrides,
  };
}

async function renderNav(overrides: Partial<CreativeNavigationProps> = {}) {
  const props = baseProps(overrides);
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <div data-motion-studio="">
          <CreativeNavigation {...props} />
        </div>
      </I18nProvider>,
    );
  });
  return props;
}

it('opens Super Agent creation modes and launches game creation from the navigation spotlight', async () => {
  const props = await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Super Agent · Features"]')!;
  await act(async () => trigger.click());
  const menu = document.querySelector('.om-creative-menu-agent')!;
  const cards = [...menu.querySelectorAll<HTMLButtonElement>('.om-scene-tile')];
  const more = [...menu.querySelectorAll<HTMLButtonElement>('.om-agent-nav-list button')];
  expect(cards.map(card => card.querySelector('strong')?.textContent)).toEqual(['Build a game', 'Generate image', 'Generate video', 'Create audio']);
  expect(cards[0].querySelector('[data-nav-badge="New"]')?.textContent).toBe('New');
  expect(more.map(row => row.textContent)).toEqual(['Coding', 'Cinema Video', 'Create slides', 'Build a website']);
  await act(async () => cards[2].click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('motion');

  await act(async () => trigger.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-agent-nav-list button')!.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('coding');

  await act(async () => trigger.click());
  const spotlight = document.querySelector<HTMLButtonElement>('.om-creative-menu-agent .om-audio-menu-spotlight')!;
  expect(spotlight.querySelector('[data-nav-badge="New"]')?.textContent).toBe('New');
  expect(spotlight.querySelector('strong')?.textContent).toBe('Build a minigame in minutes');
  await act(async () => spotlight.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('game');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('opens Generate assets as soon as the pointer enters its top navigation trigger', async () => {
  await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('.om-generation-nav-link')!;
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  await act(async () => trigger.dispatchEvent(new MouseEvent('mouseenter', { composed: true })));
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('.om-generation-menu')?.textContent).toContain('Generate video');
});

it('places Workflows after Studios without a badge and opens its scenes and recent runs', async () => {
  const props = await renderNav();
  const slots = [...container.querySelectorAll<HTMLElement>('.om-creative-strip > [data-nav-slot]')];
  const labels = slots.map(slot => {
    const btn = slot.querySelector<HTMLButtonElement>('button:not([aria-expanded]), .om-generation-nav-link');
    return btn?.getAttribute('aria-label') ?? btn?.textContent?.trim();
  });
  expect(labels.slice(0, 5)).toEqual(['Explore', 'Game Studio', 'Generate assets', 'Super Agent', 'MCP']);
  expect(labels.at(-1)).toBe('Workflows');
  const workflowsSlot = slots.at(-1)!;
  expect(workflowsSlot.previousElementSibling?.querySelector('button')?.getAttribute('aria-label')).toBe('Studios');
  expect(workflowsSlot.nextElementSibling).toBeNull();

  const workflowsBtn = workflowsSlot.querySelector<HTMLButtonElement>('button[aria-label="Workflows"]')!;
  expect(workflowsBtn.querySelector('[data-nav-badge]')).toBeNull();
  expect(workflowsBtn.getAttribute('aria-current')).toBeNull();

  // Open mega menu via trigger button.
  const trigger = workflowsSlot.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Topics, campaigns and roles"]')!;
  await act(async () => {
    trigger.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const menu = document.querySelector<HTMLElement>('.om-creative-menu-workflows')!;
  expect(menu).not.toBeNull();
  // Scene tabs over one card per workflow, each with its cover, studio name and what it hands back.
  const sceneTabs = [...menu.querySelectorAll<HTMLButtonElement>('[data-studio-scene-tab]')];
  expect(sceneTabs.map(tab => tab.textContent)).toEqual(['All scenes', 'E-commerce', 'Marketing', 'Social', 'Film']);
  const tiles = [...menu.querySelectorAll<HTMLButtonElement>('[data-scenario-tile]')];
  expect(tiles).toHaveLength(scenarioDefinitions.length);
  expect(tiles.map(tile => tile.dataset.scenarioTile)).toEqual(scenarioDefinitions.map(s => s.id));
  expect(tiles.find(tile => tile.dataset.scenarioTile === 'black-friday')?.textContent).toContain('Promo Kit Studio');
  await act(async () => sceneTabs[1].click());
  expect([...menu.querySelectorAll<HTMLButtonElement>('[data-scenario-tile]')].map(tile => tile.dataset.scenarioTile))
    .toEqual(['design-full-chain', 'black-friday']);
  await act(async () => sceneTabs[0].click());

  // Lazy recent run appears in footer and opens with runId.
  const runBtn = menu.querySelector<HTMLButtonElement>('.om-scenario-mega-run')!;
  expect(runBtn).not.toBeNull();
  expect(runBtn.textContent).toContain('Holiday Tote Campaign');
  await act(async () => runBtn.click());
  expect(props.onOpenScenario).toHaveBeenCalledWith('black-friday', '11111111-1111-1111-1111-111111111111');

  // Reopen and click a scenario tile directly.
  await act(async () => trigger.click());
  const designTile = document.querySelector<HTMLButtonElement>('[data-scenario-tile="design-full-chain"]')!;
  await act(async () => designTile.click());
  expect(props.onOpenScenario).toHaveBeenLastCalledWith('design-full-chain', undefined);

  // Reopen and click All workflows footer button.
  await act(async () => trigger.click());
  const allBtn = document.querySelector<HTMLButtonElement>('.om-scenario-mega-all')!;
  expect(allBtn.textContent).toContain('All workflows');
  await act(async () => allBtn.click());
  expect(props.onOpenScenarioHub).toHaveBeenCalledOnce();
});

it('sets aria-current="page" on Workflows for hub and active scenario routes, and highlights the active tile', async () => {
  await renderNav({ currentPage: null, scenarioActive: 'hub' });
  const workflowsBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Workflows"]')!;
  expect(workflowsBtn.getAttribute('aria-current')).toBe('page');

  await renderNav({ currentPage: null, scenarioActive: 'ai-influencer' as ScenarioId });
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Workflows"]')?.getAttribute('aria-current')).toBe('page');
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Topics, campaigns and roles"]')!;
  await act(async () => trigger.click());
  expect(document.querySelector('[data-scenario-tile="ai-influencer"]')?.getAttribute('aria-current')).toBe('page');
  expect(document.querySelector('[data-scenario-tile="black-friday"]')?.getAttribute('aria-current')).toBeNull();
});

it('keeps Explore and Game Studio visible on narrow widths and places Workflows last in Studios', async () => {
  const resizeCallbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    },
  );
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-nav-slot') || this.querySelector?.('button')?.textContent === 'Studios') {
      return { width: 120, height: 32, top: 0, left: 0, right: 120, bottom: 32, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    }
    return originalRect.call(this);
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      if (this.classList?.contains('om-creative-navigation')) return 370;
      return 0;
    },
  });

  const props = await renderNav();
  const slots = [...container.querySelectorAll<HTMLElement>('.om-creative-strip > [data-nav-slot]')];
  const visibleSlots = slots.filter(slot => !slot.hasAttribute('data-stowed'));
  expect(visibleSlots.map(slot => slot.querySelector('button')?.getAttribute('aria-label'))).toEqual(['Explore', 'Game Studio']);
  const gameButton = visibleSlots[1].querySelector<HTMLButtonElement>('button[aria-label="Game Studio"]')!;
  await act(async () => gameButton.click());
  expect(props.onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'game' }));

  const moreBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'Studios')!;
  expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
  await act(async () => moreBtn.dispatchEvent(new MouseEvent('mouseenter', { composed: true })));
  expect(moreBtn.getAttribute('aria-expanded')).toBe('true');
  const overflow = document.querySelector<HTMLElement>('.om-nav-more-panel')!;
  const overflowWorkflows = overflow.querySelector<HTMLButtonElement>('.om-nav-more-tail button[aria-label="Workflows"]')!;
  expect(overflowWorkflows).not.toBeNull();
  expect(overflow.lastElementChild?.contains(overflowWorkflows)).toBe(true);
  await act(async () => overflowWorkflows.click());
  expect(props.onOpenScenarioHub).toHaveBeenCalledOnce();
});

it('deduplicates recent runs per sub-workflow and caps the mega-menu recent strip to 3 items with overflow count', () => {
  const mk = (id: string, scenarioId: ScenarioId, title: string, updatedAt: number, archivedAt: number | null = null) => ({
    id,
    scenarioId,
    title,
    createdAt: updatedAt - 1000,
    updatedAt,
    archivedAt,
    revision: 1,
    activeStepId: 'brief',
    poolCount: 0,
    doneSteps: 0,
    pendingJobs: 0,
  });

  const { visible, hiddenCount } = selectMegaMenuRecentRuns([
    mk('r1', 'black-friday', 'Black Friday Latest', 5000),
    mk('r2', 'black-friday', 'Black Friday Older Duplicate', 4500),
    mk('r3', 'motion-full-chain', 'Motion Film Draft', 4000),
    mk('r4', 'design-full-chain', 'Landing Page Draft', 3500),
    mk('r5', 'ai-influencer', 'Creator Episode', 3000),
    mk('r6', 'gemini-4-neon', 'Archived Neon', 2500, 2600),
  ]);

  expect(visible.map(r => r.id)).toEqual(['r1', 'r3', 'r4']);
  expect(hiddenCount).toBe(2);
});

function studioSlotLabels() {
  const slots = [...container.querySelectorAll<HTMLElement>('.om-creative-strip > [data-nav-slot]')];
  const start = slots.findIndex(slot => slot.hasAttribute('data-studio-start'));
  return slots.slice(start).filter(slot => !slot.hasAttribute('data-nav-tail')).map(slot => slot.querySelector<HTMLButtonElement>('button')?.getAttribute('aria-label'));
}

it('places Game Studio after Explore and Design Studio at the start of the studio group', async () => {
  await renderNav();
  const slots = [...container.querySelectorAll('.om-creative-strip > [data-nav-slot]')];
  expect(slots.slice(0, 2).map(slot => slot.querySelector('button')?.getAttribute('aria-label'))).toEqual(['Explore', 'Game Studio']);
  const labels = studioSlotLabels();
  expect(labels.slice(0, 2)).toEqual(['Design Studio', 'Motion Studio']);
  expect(labels).not.toContain('Game Studio');
  expect(labels).toContain('Cinema Studio');
});
