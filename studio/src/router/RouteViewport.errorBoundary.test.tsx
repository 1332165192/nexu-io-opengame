// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readWorkspacePage } from '../motion/workspacePageRouting';

vi.mock('../motion/diagnostics', () => ({ recordBrowserDiagnostic: vi.fn(), browserDiagnostics: () => [], nextDiagnosticRequest: () => 'fixture-request', diagnosticsActive: () => false }));
vi.mock('../super-agent/GameBuildReadyNotice', () => ({ GameBuildReadyNotice: () => null }));

const failing = vi.hoisted(() => ({ page: true }));
vi.mock('./lazyPages', async importOriginal => {
  const Page = ({ label }: { label: string }) => {
    if (failing.page) throw new Error(`${label} exploded`);
    return <div>{label} recovered</div>;
  };
  return {
    ...(await importOriginal<typeof import('./lazyPages')>()),
    LazySuperAgentWorkspace: () => <Page label="Game page" />,
    LazySettingsCenter: () => <Page label="Settings page" />,
  };
});

const { RouteViewport } = await import('./RouteViewport');
const { recordBrowserDiagnostic } = await import('../motion/diagnostics');
type Props = ComponentProps<typeof RouteViewport>;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  failing.page = true;
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  // React logs the caught error itself; the boundaries are the thing under test.
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  consoleError.mockRestore();
});

async function renderRoute(pathname: string, overrides: Partial<Props> = {}) {
  const noop = () => {};
  const props = {
    page: readWorkspacePage('', '', pathname),
    source: null,
    fromExplore: false,
    fromSuperAgent: false,
    hostChrome: false,
    templatesPage: false,
    connectionsOpen: false,
    lastExplore: { community: null, medium: null },
    exploreCampaign: null,
    motionEditorDisabled: false,
    motionTemplatesOpen: false,
    standaloneMcp: false,
    visibleSettings: null,
    showStudioBackToExplore: false,
    connectionEntry: 'settings',
    studioVisit: 0,
    agentHomeVisit: 0,
    studioDrafts: { current: new Map() },
    skillBriefs: { current: new Map() },
    libraryTrigger: { current: null },
    openLibrary: noop, openModelSettings: noop, navigatePage: noop, openHome: noop, openSettings: noop,
    closeSettings: noop, openMcp: noop, openSkill: noop, closeSkills: noop, openStudio: noop,
    openStudioFromPage: noop, chooseStudio: noop, openModelFromPage: noop, openModelHub: noop,
    openScenarioHub: noop, openScenario: noop, openMotionEditor: async () => {}, openMotionProject: async () => true,
    returnToExplore: noop, returnToSuperAgent: noop, selectAssetRoute: noop,
    ...overrides,
  } as unknown as Props;
  const router = createMemoryRouter([{ path: '*', element: <RouteViewport {...props} /> }], { initialEntries: [pathname] });
  await act(async () => root.render(<RouterProvider router={router} />));
}

it('shows the generic page error, not the settings error, when a game page fails to render', async () => {
  await renderRoute('/studios/game');
  const surface = container.querySelector('[data-route-error]');
  expect(surface).toBeTruthy();
  expect(surface?.closest('.om-super-agent-host')).toBeTruthy();
  expect(container.textContent).toContain('This page ran into a problem');
  expect(container.textContent).not.toContain('Could not load settings');
  expect(recordBrowserDiagnostic).toHaveBeenCalledWith('route_error', 'Game page exploded', expect.any(String));

  failing.page = false;
  const retry = [...container.querySelectorAll('button')].find(button => button.textContent === 'Try again')!;
  await act(async () => retry.click());
  expect(container.textContent).toContain('Game page recovered');
  expect(container.querySelector('[data-route-error]')).toBeNull();
});

it('keeps the settings error for a failing settings route', async () => {
  const page = readWorkspacePage('', '', '/settings/general');
  expect(page.settings).toBe('general');
  await renderRoute('/settings/general', { page, visibleSettings: 'general' });
  expect(container.textContent).toContain('Could not load settings');
  expect(container.textContent).not.toContain('This page ran into a problem');
  expect(container.querySelector('[data-route-error]')).toBeNull();
  expect(recordBrowserDiagnostic).toHaveBeenCalledWith('settings_error', 'Settings page exploded', expect.any(String));
});
