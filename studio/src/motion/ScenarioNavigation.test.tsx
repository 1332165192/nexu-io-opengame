// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScenarioId } from '../../../shared/scenarios';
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
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ models: [], status: { providers: [] } })));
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
  const more = [...menu.querySelectorAll<HTMLButtonElement>('[aria-label="More features"] button')];
  expect(cards.map(card => card.querySelector('strong')?.textContent)).toEqual(['Build a game', 'Generate image', 'Generate video', 'Create audio']);
  expect(cards[0].querySelector('[data-nav-badge="New"]')?.textContent).toBe('New');
  expect(more.map(row => row.textContent)).toEqual(['Coding', 'Cinema Video', 'Create slides', 'Build a website']);
  await act(async () => cards[2].click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('motion');

  await act(async () => trigger.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="More features"] button')!.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('coding');

  await act(async () => trigger.click());
  const spotlight = document.querySelector<HTMLButtonElement>('.om-creative-menu-agent .om-audio-menu-spotlight')!;
  expect(spotlight.querySelector('[data-nav-badge="New"]')?.textContent).toBe('New');
  expect(spotlight.querySelector('strong')?.textContent).toBe('Build a minigame in minutes');
  await act(async () => spotlight.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('game');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('opens Generation tools as soon as the pointer enters its top navigation trigger', async () => {
  await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('.om-generation-nav-link')!;
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  await act(async () => trigger.dispatchEvent(new MouseEvent('mouseenter', { composed: true })));
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const tabs = [...document.querySelectorAll('.om-generation-menu [role="tab"]')];
  expect(tabs.map(tab => tab.getAttribute('aria-label'))).toEqual(['Image', 'Video', 'Audio']);
});

it('puts studios inside Super Agent and opens the workflow hub from its last row', async () => {
  const props = await renderNav({ scenarioActive: 'hub' });
  const slots = [...container.querySelectorAll('.om-creative-strip > [data-nav-slot]')];
  expect(slots.map(slot => {
    const button = slot.querySelector('button');
    return button?.getAttribute('aria-label') ?? button?.textContent;
  })).toEqual(['Explore', 'Game Studio', 'Generation tools', 'Super Agent', 'MCP']);

  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Super Agent · Features"]')!;
  await act(async () => trigger.click());
  const menu = document.querySelector('.om-agent-nav-menu')!;
  const studios = [...menu.querySelectorAll<HTMLButtonElement>('[aria-label="Studios"] button')];
  expect(studios.map(studio => studio.getAttribute('aria-label'))).toEqual([
    'Design Studio', 'Motion Studio', 'Cinema Studio', 'Sound Studio',
    'Shorts Studio', 'Marketing Studio', 'Explainer Studio', '3D Studio',
  ]);
  await act(async () => studios[0].click());
  expect(props.onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'design' }));

  await act(async () => trigger.click());
  const workflow = document.querySelector<HTMLButtonElement>('.om-agent-nav-menu > :last-child button')!;
  expect(workflow.textContent).toBe('Workflows');
  expect(workflow.getAttribute('aria-current')).toBe('page');
  await act(async () => workflow.click());
  expect(props.onOpenScenarioHub).toHaveBeenCalledOnce();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('keeps Explore and Game Studio visible on narrow widths and keeps Super Agent reachable in More', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-nav-slot') || this.querySelector?.('button')?.textContent === 'More') {
      return { width: 120, height: 32, top: 0, left: 0, right: 120, bottom: 32, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    }
    return originalRect.call(this);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('om-creative-navigation') ? 370 : 0;
  });

  const props = await renderNav();
  const slots = [...container.querySelectorAll<HTMLElement>('.om-creative-strip > [data-nav-slot]')];
  const visibleSlots = slots.filter(slot => !slot.hasAttribute('data-stowed'));
  expect(visibleSlots.map(slot => slot.querySelector('button')?.getAttribute('aria-label'))).toEqual(['Explore', 'Game Studio']);
  const gameButton = visibleSlots[1].querySelector<HTMLButtonElement>('button[aria-label="Game Studio"]')!;
  await act(async () => gameButton.click());
  expect(props.onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'game' }));

  const moreBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'More')!;
  expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
  await act(async () => moreBtn.dispatchEvent(new MouseEvent('mouseenter', { composed: true })));
  expect(moreBtn.getAttribute('aria-expanded')).toBe('true');
  const overflow = document.querySelector<HTMLElement>('.om-nav-more-panel')!;
  const agentTrigger = overflow.querySelector<HTMLButtonElement>('button[aria-label="Super Agent · Features"]')!;
  await act(async () => agentTrigger.click());
  const workflow = document.querySelector<HTMLButtonElement>('.om-agent-nav-workflow button')!;
  await act(async () => workflow.click());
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
