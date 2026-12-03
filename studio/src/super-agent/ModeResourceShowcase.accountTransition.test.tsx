// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SuperAgentResourceCatalog } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { clearSuperAgentCache } from './superAgentClient';
import {
  dispatchCloudSignOutAccountChanged,
  setCachedCloudDisklessMode,
  setCloudAuthHint,
} from '../utils/cloudRuntime';
import { ModeResourceShowcase, SUPER_AGENT_MODES } from './ModeResourceShowcase';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const DESIGN_TEMPLATE_TITLE = 'Signed-in Landing Template';
const WORKSPACE_BRAND_KIT_TITLE = 'Signed-in Brand Kit';

function resourceCatalog(items: SuperAgentResourceCatalog['items'], params: URLSearchParams): SuperAgentResourceCatalog {
  return {
    counts: {
      assets: items.filter(item => item.kind === 'asset').length,
      brandKits: 0,
      officialBrandKits: 0,
      motionTemplates: 0,
      designTemplates: items.filter(item => item.kind === 'design-template').length,
      skills: 0,
      designSkills: 0,
      designProjects: 0,
      motionProjects: 0,
      mediaProvidersAvailable: 0,
    },
    items,
    generatedAt: Date.now(),
    ...(params.get('kind') === 'asset' ? { assetPage: { total: items.length, nextOffset: null } } : {}),
  };
}

let container: HTMLDivElement;
let root: Root;
let originalFetch: typeof fetch;
let signedIn = false;
const resourceRequests: string[] = [];

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  originalFetch = globalThis.fetch;
  signedIn = false;
  resourceRequests.length = 0;
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.origin);
    if (!url.pathname.endsWith('/super-agent/resources')) return originalFetch(input, init);
    resourceRequests.push(url.pathname + url.search);
    if (!signedIn) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const kind = url.searchParams.get('kind');
    const items: SuperAgentResourceCatalog['items'] = kind === 'brand-kit'
      ? [{ id: 'brand-kit-1', kind: 'brand-kit', title: WORKSPACE_BRAND_KIT_TITLE, subtitle: 'Developer Tools', swatches: ['#000000', '#ffffff'] }]
      : kind === 'design-template'
        ? [{ id: 'template-1', kind: 'design-template', title: DESIGN_TEMPLATE_TITLE, subtitle: 'prototype', scenario: 'prototype', previewUrl: '/media/template-1' }]
        : [];
    return Response.json(resourceCatalog(items, url.searchParams));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = originalFetch;
  clearSuperAgentCache();
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  vi.restoreAllMocks();
});

async function flush(ms = 30) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

async function renderShowcase() {
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <ModeResourceShowcase
        mode={SUPER_AGENT_MODES.find(mode => mode.id === 'design')!}
        attachments={[]}
        composer={null}
        onToggleAttachment={vi.fn()}
        onApplyTemplate={vi.fn()}
        onPickPrompt={vi.fn()}
        onOpenAllResources={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();
}

function filterButton(label: string) {
  // Filter chips render their item count inside the same button.
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent?.trim().startsWith(label));
}

it('loads real design resources after in-place sign-in and clears them on sign-out', async () => {
  // Guest landing: the mounted workspace keeps an empty catalog without any auth-only request.
  setCloudAuthHint('guest');
  await renderShowcase();
  expect(resourceRequests).toEqual([]);
  expect(container.textContent).not.toContain(DESIGN_TEMPLATE_TITLE);

  // Popup or One Tap sign-in announces itself with motion:account-changed only.
  signedIn = true;
  await act(async () => {
    setCloudAuthHint('authenticated');
    window.dispatchEvent(new Event('motion:account-changed'));
  });
  await flush(80);
  expect(resourceRequests.some(url => url.includes('kind=design-template'))).toBe(true);
  expect(container.textContent).toContain(DESIGN_TEMPLATE_TITLE);

  // A confirmed sign-out must drop the previous account's private resources in place.
  signedIn = false;
  await act(async () => {
    dispatchCloudSignOutAccountChanged();
  });
  await flush(80);
  expect(container.textContent).not.toContain(DESIGN_TEMPLATE_TITLE);
});

it('replaces guest brand kits with the signed-in account brand kits and clears them on sign-out', async () => {
  setCloudAuthHint('guest');
  await renderShowcase();
  const brandKitFilter = filterButton('Brand Kits');
  expect(brandKitFilter).toBeTruthy();
  await act(async () => brandKitFilter!.click());
  await flush();
  expect(container.textContent).not.toContain(WORKSPACE_BRAND_KIT_TITLE);
  expect(resourceRequests.filter(url => url.includes('kind=brand-kit'))).toEqual([]);

  signedIn = true;
  await act(async () => {
    setCloudAuthHint('authenticated');
    window.dispatchEvent(new Event('motion:account-changed'));
  });
  await flush(80);
  expect(resourceRequests.some(url => url.includes('kind=brand-kit'))).toBe(true);
  expect(container.textContent).toContain(WORKSPACE_BRAND_KIT_TITLE);

  signedIn = false;
  await act(async () => {
    dispatchCloudSignOutAccountChanged();
  });
  await flush(80);
  expect(container.textContent).not.toContain(WORKSPACE_BRAND_KIT_TITLE);
});
