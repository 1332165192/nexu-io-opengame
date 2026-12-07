// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { gameApi } from '../motion/game/gameCatalog';
import { ArtifactBrowserPane, NEW_VIEWER_TAB_ID } from './ArtifactBrowserPane';

// Keep the real module surface so newly added cloud-runtime exports (such as
// useIsKnownCloudGuest) stay available to transitively imported components.
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(),
  useCloudDisklessMode: () => true,
  getCachedCloudDisklessMode: () => true,
  isCloudDisklessMode: () => true,
}));

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

function renderNewTabPane(overrides?: {
  activeTabId?: string;
  artifacts?: SuperAgentArtifact[];
  workspaceItems?: SuperAgentResourceAttachment[];
  onOpenResource?: (item: SuperAgentResourceAttachment) => void;
}) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const noop = vi.fn();
  const onOpenResource = overrides?.onOpenResource ?? vi.fn();

  const render = () =>
    act(async () => {
      root.render(
        <I18nProvider>
          <ArtifactBrowserPane
            chatId="chat-1"
            artifacts={overrides?.artifacts ?? []}
            openTabIds={overrides?.activeTabId ? [overrides.activeTabId] : []}
            activeTabId={overrides?.activeTabId ?? NEW_VIEWER_TAB_ID}
            expanded={false}
            workspaceItems={overrides?.workspaceItems ?? []}
            onSelectTab={noop}
            onCloseTab={noop}
            onNewTab={noop}
            onOpenWebUrl={noop}
            onOpenArtifact={noop}
            onOpenResource={onOpenResource}
            onToggleExpand={noop}
            onClosePane={noop}
            onAttachArtifact={noop}
            onAttachBrowserAnnotation={noop}
            onOpenInDesignStudio={noop}
            onOpenInMotionStudio={noop}
            onOpenInAssets={noop}
            onOpenInBrandKit={noop}
          />
        </I18nProvider>,
      );
    });

  return { container, root, render, onOpenResource };
}

it('opens cloud sharing from the Motion project viewer', async () => {
  const artifact: SuperAgentArtifact = {
    id: 'reel', kind: 'motion-project', projectId: 'project-id', title: 'Motion reel', createdAt: 1, updatedAt: 1,
  };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
    active: null, publications: [], accountSignedIn: true, freshness: 'unknown',
  }));
  const pane = renderNewTabPane({ artifacts: [artifact], activeTabId: artifact.id });
  try {
    await pane.render();
    const share = pane.container.querySelector<HTMLButtonElement>('button[aria-label="Share"]');
    expect(share).toBeTruthy();
    await act(async () => share!.click());
    expect(fetch.mock.calls.some(([url]) => String(url).startsWith('/motion-api/web-publish/motion/project-id'))).toBe(true);
    expect(document.body.textContent).toContain('Publish preview & copy link');
  } finally {
    await act(async () => pane.root.unmount());
  }
});

describe('ArtifactBrowserPane cloud quick-open games', () => {
  it('fetches default cloud games immediately on new tab, separates session artifacts, and opens templates/community/projects with exact previewUrl', async () => {
    const pubId = '12345678-1234-4123-8123-123456789abc';
    const searchSpy = vi.spyOn(gameApi, 'search').mockResolvedValue({
      query: '',
      projects: [
        {
          id: 'my-space-game',
          title: 'My Space Game',
          description: 'Owned draft',
          genre: 'shooter',
          style: 'pixel',
          status: 'ready',
          cover: null,
          revision: 'r1',
          updatedAt: '2026-12-02T10:00:00.000Z',
        },
      ],
      templates: [
        {
          id: 'catch-fish',
          title: 'Catch Fish',
          description: 'Official template',
          genre: 'casual',
          style: null,
          cover: null,
          source: 'template',
          templatePublicationId: pubId,
        },
        {
          id: 'community-little-prince',
          title: 'The Little Prince: Star Journey',
          description: 'Watercolour 3D planet exploration',
          genre: 'story',
          style: '3d',
          cover: null,
          source: 'community',
          external: {
            url: 'https://littleprince.dev/',
            author: '@Saccc_c',
            postUrl: 'https://x.com/Saccc_c/status/2109962425512734739',
            model: 'Opus 5.5',
            embeddable: true,
          },
        },
      ],
    });

    const sessionArtifact: SuperAgentArtifact = {
      id: 'game:session-only',
      kind: 'game-project',
      title: 'Current Session Draft',
      projectId: 'session-only',
      createdAt: 1,
      updatedAt: 1,
    };

    const { container, root, render, onOpenResource } = renderNewTabPane({
      artifacts: [sessionArtifact],
    });

    try {
      await render();
      await act(async () => {
        await Promise.resolve();
      });

      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(searchSpy).toHaveBeenCalledWith('', expect.objectContaining({ scope: 'all', limit: 12 }));

      const sections = [...container.querySelectorAll('.om-sa-newtab-section')];
      expect(sections.length).toBeGreaterThanOrEqual(2);
      expect(sections[0]?.textContent).toContain('Current Session Draft');
      expect(sections[1]?.textContent).toContain('My Space Game');
      expect(sections[1]?.textContent).toContain('Catch Fish');
      expect(sections[1]?.textContent).toContain('The Little Prince: Star Journey');

      // Click community external game -> forwards external https URL in previewUrl
      const communityBtn = [...sections[1]!.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent?.includes('The Little Prince: Star Journey'),
      )!;
      await act(async () => {
        communityBtn.click();
      });
      expect(onOpenResource).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'community-little-prince',
          kind: 'game-project',
          previewUrl: 'https://littleprince.dev/',
        }),
      );

      // Click official Prism template -> forwards pinned templatePublicationId in previewUrl
      const templateBtn = [...sections[1]!.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent?.includes('Catch Fish'),
      )!;
      await act(async () => {
        templateBtn.click();
      });
      expect(onOpenResource).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'catch-fish',
          kind: 'game-project',
          previewUrl: `/motion-api/games/catch-fish/play/index.html?templatePublicationId=${pubId}`,
        }),
      );
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('debounces typed queries, preserves server-ranked synonym matches, retries on error, and refreshes on account change', async () => {
    const searchSpy = vi
      .spyOn(gameApi, 'search')
      .mockResolvedValueOnce({ query: '', projects: [], templates: [] })
      .mockRejectedValueOnce(new Error('temporary 503'))
      .mockResolvedValue({
        query: '水彩',
        projects: [],
        templates: [
          {
            id: 'community-little-prince',
            title: 'The Little Prince: Star Journey',
            description: 'Matched by Chinese description on server',
            genre: 'story',
            style: '3d',
            cover: null,
            source: 'community',
            external: {
              url: 'https://littleprince.dev/',
              author: '@Saccc_c',
              postUrl: 'https://x.com/Saccc_c/status/2109962425512734739',
              model: 'Opus 5.5',
              embeddable: true,
            },
          },
        ],
      });

    const { container, root, render } = renderNewTabPane();

    try {
      await render();
      await act(async () => {
        await Promise.resolve();
      });

      const searchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
      expect(searchInput).toBeTruthy();

      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, '水彩');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      const retryBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent === 'Retry loading games',
      )!;
      expect(retryBtn).toBeTruthy();

      await act(async () => {
        retryBtn.click();
        await vi.advanceTimersByTimeAsync(200);
      });

      // Server-matched item whose English title does not contain "水彩" must still be shown
      expect(container.textContent).toContain('The Little Prince: Star Journey');

      // Account change clears stale results and triggers a refresh
      await act(async () => {
        window.dispatchEvent(new Event('motion:account-changed'));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(searchSpy).toHaveBeenCalledTimes(4);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('preserves non-game workspace quick-open resources alongside 12 cloud templates without crowding them out', async () => {
    vi.spyOn(gameApi, 'search').mockResolvedValue({
      query: '',
      projects: [],
      templates: Array.from({ length: 12 }, (_, idx) => ({
        id: `tpl-${idx + 1}`,
        title: `Template ${idx + 1}`,
        description: 'Official template',
        genre: 'casual' as const,
        style: null,
        cover: null,
        source: 'template' as const,
      })),
    });

    const workspaceItems: SuperAgentResourceAttachment[] = [
      { id: 'design-1', kind: 'design-project', title: 'Landing Page Mockup' },
      { id: 'asset-1', kind: 'asset', title: 'Hero Sprite Sheet', versionId: 'v1', modality: 'image' },
      { id: 'kit-1', kind: 'brand-kit', title: 'Studio Brand Kit' },
    ];

    const { container, root, render } = renderNewTabPane({ workspaceItems });

    try {
      await render();
      await act(async () => {
        await Promise.resolve();
      });

      const quickOpenSection = container.querySelector('.om-sa-newtab-section')!;
      const cards = [...quickOpenSection.querySelectorAll<HTMLButtonElement>('.om-sa-newtab-card')];
      expect(cards.length).toBe(12);
      expect(quickOpenSection.textContent).toContain('Landing Page Mockup');
      expect(quickOpenSection.textContent).toContain('Hero Sprite Sheet');
      expect(quickOpenSection.textContent).toContain('Studio Brand Kit');
      expect(quickOpenSection.textContent).toContain('Template 1');
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('searches cloud games inside GameStudioTopbar switcher and opens selected community game', async () => {
    const searchSpy = vi.spyOn(gameApi, 'search').mockResolvedValue({
      query: '小王子',
      projects: [],
      templates: [
        {
          id: 'community-little-prince',
          title: 'The Little Prince: Star Journey',
          description: 'Watercolour 3D planet exploration',
          genre: 'story',
          style: '3d',
          cover: null,
          source: 'community',
          external: {
            url: 'https://littleprince.dev/',
            author: '@Saccc_c',
            postUrl: 'https://x.com/Saccc_c/status/2109962425512734739',
            model: 'Opus 5.5',
            embeddable: true,
          },
        },
      ],
    });

    const openArtifact: SuperAgentArtifact = {
      id: 'game:comet-guard',
      kind: 'game-project',
      title: 'Comet Guard',
      projectId: 'comet-guard',
      url: '/motion-api/games/comet-guard/play/index.html',
      createdAt: 1,
      updatedAt: 1,
    };

    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const noop = vi.fn();
    const onOpenResource = vi.fn();

    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <ArtifactBrowserPane
              chatId="chat-1"
              studioMode="game"
              artifacts={[openArtifact]}
              openTabIds={[openArtifact.id]}
              activeTabId={openArtifact.id}
              expanded={false}
              workspaceItems={[]}
              onSelectTab={noop}
              onCloseTab={noop}
              onNewTab={noop}
              onOpenWebUrl={noop}
              onOpenArtifact={noop}
              onOpenResource={onOpenResource}
              onToggleExpand={noop}
              onClosePane={noop}
              onAttachArtifact={noop}
              onAttachBrowserAnnotation={noop}
              onOpenInDesignStudio={noop}
              onOpenInMotionStudio={noop}
              onOpenInAssets={noop}
              onOpenInBrandKit={noop}
            />
          </I18nProvider>,
        );
      });

      // No cloud search at rest when viewing an open tab
      expect(searchSpy).not.toHaveBeenCalled();

      // Open GameStudioTopbar switcher popover and type a Chinese community query
      const trigger = container.querySelector<HTMLButtonElement>('.om-sa-game-target-trigger')!;
      expect(trigger).toBeTruthy();
      await act(async () => {
        trigger.click();
      });

      const input = document.querySelector<HTMLInputElement>('.om-sa-game-url-form input')!;
      expect(input).toBeTruthy();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '小王子');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      expect(searchSpy).toHaveBeenCalledWith('小王子', expect.objectContaining({ scope: 'all', limit: 6 }));

      const suggestRow = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-suggest-row')].find(
        btn => btn.textContent?.includes('The Little Prince: Star Journey'),
      )!;
      expect(suggestRow).toBeTruthy();
      await act(async () => {
        suggestRow.click();
      });

      expect(onOpenResource).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'community-little-prince',
          kind: 'game-project',
          previewUrl: 'https://littleprince.dev/',
        }),
      );
    } finally {
      await act(async () => root.unmount());
    }
  });
});
