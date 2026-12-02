// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { WebPublishPopover } from './WebPublishPopover';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushUi(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
});

it('signs in with OpenDesign in-place and automatically deploys and copies the live share link', async () => {
  let signedIn = false;
  let published = false;
  const shareUrl = 'https://open-design.app/artifact/11111111-1111-5111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const fetchCalls: string[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push(`${method} ${url}`);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: signedIn ? 'signed-in' : 'signed-out',
        ...(signedIn ? { user: { id: 'u1', email: 'maker@example.com' } } : {}),
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.endsWith('/motion-api/settings/account/login') && method === 'POST') {
      signedIn = true;
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u1', email: 'maker@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g1') && method === 'GET') {
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g1',
        projectId: 'g1',
        title: 'Star Drift',
        accountSignedIn: signedIn,
        accountState: signedIn ? 'signed-in' : 'signed-out',
        freshness: published ? 'fresh' : 'unknown',
        fileCount: 3,
        totalBytes: 2048,
        bundledAssetCount: 1,
        entryPath: 'index.html',
        publications: [],
        deployments: [],
        active: published
          ? {
              schemaVersion: 1,
              targetKind: 'game',
              targetId: 'g1',
              cloudProjectId: '11111111-1111-5111-8111-111111111111',
              projectId: 'g1',
              filePath: 'index.html',
              entryPath: 'index.html',
              name: 'Star Drift',
              workspaceId: 'ws_1',
              workspaceName: 'Maker Personal',
              ownerMemberId: 'm_1',
              resourceId: 'res_1',
              sourceFileId: 'sf_1',
              sourceKey: 'sk_1',
              slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              version: 1,
              versionId: 'v1',
              status: 'published',
              url: shareUrl,
              publishedAt: 1700000000000,
              updatedAt: 1700000000000,
              fileCount: 3,
              totalBytes: 2048,
              bundledAssetCount: 1,
              contentFingerprint: 'fp-1',
              sourceRevision: '1',
            }
          : null,
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g1') && method === 'POST') {
      published = true;
      const pub = {
        schemaVersion: 1,
        targetKind: 'game',
        targetId: 'g1',
        cloudProjectId: '11111111-1111-5111-8111-111111111111',
        projectId: 'g1',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'Star Drift',
        workspaceId: 'ws_1',
        workspaceName: 'Maker Personal',
        ownerMemberId: 'm_1',
        resourceId: 'res_1',
        sourceFileId: 'sf_1',
        sourceKey: 'sk_1',
        slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        version: 1,
        versionId: 'v1',
        status: 'published',
        url: shareUrl,
        publishedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileCount: 3,
        totalBytes: 2048,
        bundledAssetCount: 1,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
      };
      return jsonResponse({ publication: pub, deployment: pub, url: shareUrl, updated: false });
    }
    if (url.includes('/motion-api/providers')) {
      return jsonResponse({ providers: [] });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  const notifications: string[] = [];
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g1"
          title="Star Drift"
          onNotify={msg => notifications.push(msg)}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  expect(trigger).toBeTruthy();

  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  expect(popover.textContent).toContain('Share');
  const signInBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Sign in with OpenDesign'),
  ) as HTMLButtonElement;
  expect(signInBtn).toBeTruthy();

  await act(async () => {
    signInBtn.click();
  });
  await flushUi();

  expect(fetchCalls).toContain('POST /motion-api/settings/account/login');
  expect(fetchCalls).toContain('POST /motion-api/web-publish/game/g1');
  expect(writeText).toHaveBeenCalledWith(shareUrl);
  expect(popover.textContent).toContain(shareUrl);
  expect(popover.textContent).toContain('Share link copied');
  expect(notifications).toContain('Deployed and copied share link');
});

it('renders Link access switch, Update live link when outdated, new_link rotation when stopped, and compact trigger', async () => {
  const shareUrl = 'https://open-design.app/artifact/des_2/22222222-2222-4222-8222-222222222222';
  const rotatedUrl = 'https://open-design.app/artifact/des_2/33333333-3333-4333-8333-333333333333';
  let linkStatus: 'published' | 'stopped' = 'published';
  let currentUrl = shareUrl;
  const deployModes: string[] = [];

  const makeRecord = (status: 'published' | 'stopped', url: string, fp = 'fp-old') => ({
    schemaVersion: 1 as const,
    targetKind: 'design' as const,
    targetId: 'des_2',
    cloudProjectId: 'des_2',
    projectId: 'des_2',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Drift Two',
    workspaceId: 'ws_2',
    workspaceName: 'Pro Space',
    ownerMemberId: 'm_2',
    resourceId: 'res_2',
    sourceFileId: 'sf_2',
    sourceKey: 'sk_2',
    slug: url.split('/').pop()!,
    version: 2,
    versionId: 'v2',
    status,
    url,
    publishedAt: 1700000001000,
    updatedAt: 1700000001000,
    fileCount: 4,
    totalBytes: 4096,
    bundledAssetCount: 2,
    contentFingerprint: fp,
    sourceRevision: 'rev-2',
  });

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u2', email: 'pro@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.includes('/motion-api/web-publish/design/des_2') && method === 'GET') {
      const pub = makeRecord(linkStatus, currentUrl);
      return jsonResponse({
        targetKind: 'design',
        targetId: 'des_2',
        projectId: 'des_2',
        title: 'Drift Two',
        accountSignedIn: true,
        accountState: 'signed-in',
        accountEmail: 'pro@example.com',
        freshness: 'outdated',
        fileCount: 4,
        totalBytes: 4096,
        bundledAssetCount: 2,
        entryPath: 'index.html',
        publications: [pub],
        deployments: [pub],
        active: pub,
      });
    }
    if (url.endsWith('/motion-api/web-publish/design/des_2') && method === 'DELETE') {
      linkStatus = 'stopped';
      const pub = makeRecord('stopped', currentUrl);
      return jsonResponse({ publication: pub, deployment: pub });
    }
    if (url.endsWith('/motion-api/web-publish/design/des_2') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { deployMode?: string };
      if (body.deployMode) deployModes.push(body.deployMode);
      linkStatus = 'published';
      if (body.deployMode === 'new_link') currentUrl = rotatedUrl;
      const pub = makeRecord('published', currentUrl, 'fp-new');
      return jsonResponse({ publication: pub, deployment: pub, url: currentUrl, updated: true });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }));

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover compact targetKind="design" targetId="des_2" title="Drift Two" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger--compact') as HTMLButtonElement;
  expect(trigger).toBeTruthy();

  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  const toggle = popover.querySelector('[role="switch"]') as HTMLButtonElement;
  expect(toggle).toBeTruthy();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(popover.textContent).toContain('Changes pending');
  expect(popover.textContent).toContain(shareUrl);
  expect(popover.textContent).toContain('Update live link');
  expect(popover.textContent).toContain('4 files · +2');

  // Turn Link access OFF -> stop share link (DELETE).
  await act(async () => {
    toggle.click();
  });
  await flushUi();

  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(popover.textContent).toContain('The link is disabled');
  const newLinkBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Publish new link'),
  ) as HTMLButtonElement;
  expect(newLinkBtn).toBeTruthy();

  // Rotate to a brand new link via deployMode="new_link".
  await act(async () => {
    newLinkBtn.click();
  });
  await flushUi();

  expect(deployModes).toContain('new_link');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(popover.textContent).toContain(rotatedUrl);
  expect(popover.textContent).toContain('Up to date');
});

it('shows an actionable error instead of raw Failed to fetch when the local service is unreachable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/motion-api/settings/account')) {
        return jsonResponse({ state: 'signed-in', consoleUrl: 'https://open-design.app' });
      }
      if (url.includes('/motion-api/web-publish/')) {
        throw new TypeError('Failed to fetch');
      }
      return jsonResponse({});
    }),
  );

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover compact targetKind="game" targetId="knit-yarn-unravel" title="Knit Yarn Unravel" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger--compact') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const alert = popover.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(
    'Could not reach the local OpenMotion service. Make sure the server is running and refresh the page.',
  );
  expect(alert?.textContent).not.toBe('Failed to fetch');
});

it('displays pack optimization summary badge when game bundle reduces file count and size', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/motion-api/settings/account')) {
        return jsonResponse({
          state: 'signed-in',
          user: { id: 'u3', email: 'maker@example.com' },
          consoleUrl: 'https://open-design.app',
        });
      }
      if (url.includes('/motion-api/web-publish/')) {
        return jsonResponse({
          targetKind: 'game',
          targetId: 'idle-big-boss',
          projectId: 'idle-big-boss',
          title: 'Idle Big Boss',
          accountSignedIn: true,
          accountState: 'signed-in',
          accountEmail: 'maker@example.com',
          freshness: 'unknown',
          fileCount: 24,
          totalBytes: 15_600_000,
          bundledAssetCount: 0,
          optimization: {
            originalFileCount: 1084,
            optimizedFileCount: 24,
            originalBytes: 20_600_000,
            optimizedBytes: 15_600_000,
            savedBytes: 5_000_000,
            packCount: 14,
            packedAssetCount: 1068,
            deduplicatedCount: 12,
            treeShakenModules: 0,
            minifiedFiles: 400,
            optimizedMediaCount: 8,
          },
          publications: [],
          deployments: [],
          active: null,
        });
      }
      return jsonResponse({});
    }),
  );

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="idle-big-boss" title="Idle Big Boss" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const optSummary = popover.querySelector('.om-web-publish-opt-summary');
  expect(optSummary?.textContent).toContain('Optimized · 1,084 → 24 files');
  expect(optSummary?.textContent).toContain('Saved 4.8 MB');
  expect(popover.textContent).toContain('24 files');
});

it('publishes with the hosted web session and refreshes an outdated game without desktop account calls', async () => {
  setCachedCloudDisklessMode(true);
  const url = 'https://preview.games.test/share/game/slug/index.html';
  const publication = { url, status: 'published', filePath: 'index.html', sourceRevision: '2' };
  const methods: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe('/motion-api/web-publish/game/game-1');
    expect(init?.credentials).toBe('same-origin');
    methods.push(init?.method ?? 'GET');
    if (init?.method === 'POST') expect(JSON.parse(String(init.body)).revision).toBe('2');
    return jsonResponse(init?.method === 'POST' ? { publication, deployment: publication, url, updated: true }
      : { active: publication, accountSignedIn: true, publications: [publication], freshness: 'outdated' });
  }));
  await act(async () => root!.render(
    <I18nProvider initialLocale="en"><WebPublishPopover targetKind="game" targetId="game-1" revision="2" autoOpen /></I18nProvider>,
  ));
  await flushUi();
  expect(document.body.textContent).toContain('Changes pending');
  const update = [...document.body.querySelectorAll('button')].find(button => button.textContent?.includes('Update live link'));
  expect(update).toBeTruthy();
  await act(async () => update!.click());
  await flushUi();
  expect(document.body.textContent).toContain('Up to date');
  expect(methods).toEqual(['GET', 'POST']);
});
