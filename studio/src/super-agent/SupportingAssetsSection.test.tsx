// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import {
  SupportingAssetsSection,
  clampSupportingVisualRatio,
  distributeBalancedColumns,
} from './SupportingAssetsSection';

vi.mock('../motion/ModelAssetPreview', () => ({
  ModelAssetPreview: ({ src, title, animation }: { src: string; title: string; animation?: string }) => (
    <div data-testid="mock-model-preview" data-model-src={src} data-model-title={title} data-animation={animation ?? ''} />
  ),
}));

vi.mock('../components/ui/VideoFrameThumbnail', () => ({
  VideoFrameThumbnail: ({ src }: { src: string }) => <div data-testid="mock-video-thumb" data-src={src} />,
}));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('SupportingAssetsSection helpers', () => {
  it('clamps visual aspect ratios to [2/3, 16/9] and uses contain for extreme strips or transparent PNGs', () => {
    // 9:16 portrait clamps to 2/3
    const portrait = clampSupportingVisualRatio(1080, 1920, 'asset-image');
    expect(portrait.ratio).toBeCloseTo(2 / 3, 4);
    expect(portrait.fit).toBe('cover');

    // 16:9 stays 16/9
    const landscape = clampSupportingVisualRatio(1920, 1080, 'asset-image');
    expect(landscape.ratio).toBeCloseTo(16 / 9, 4);
    expect(landscape.fit).toBe('cover');

    // 5:1 extreme spritesheet clamps to 16/9 with contain
    const strip = clampSupportingVisualRatio(2000, 400, 'asset-image');
    expect(strip.ratio).toBeCloseTo(16 / 9, 4);
    expect(strip.fit).toBe('contain');

    // Transparent PNG uses contain
    const cutout = clampSupportingVisualRatio(1024, 1024, 'asset-image', true);
    expect(cutout.ratio).toBe(1);
    expect(cutout.fit).toBe('contain');

    // 3D defaults to 1:1 studio stage
    const model = clampSupportingVisualRatio(undefined, undefined, 'asset-3d');
    expect(model.ratio).toBe(1);
    expect(model.fit).toBe('contain');
  });

  it('distributes visual cards into balanced shortest-first columns without leaving empty holes', () => {
    const items = [
      { id: 'tall-1', h: 1.8 },
      { id: 'short-1', h: 1.0 },
      { id: 'short-2', h: 1.0 },
      { id: 'square-1', h: 1.2 },
    ];
    const cols = distributeBalancedColumns(items, 2, item => item.h);
    expect(cols).toHaveLength(2);
    expect(cols[0].map(i => i.id)).toEqual(['tall-1', 'square-1']);
    expect(cols[1].map(i => i.id)).toEqual(['short-1', 'short-2']);
  });
});

describe('SupportingAssetsSection component', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
    vi.restoreAllMocks();
  });

  it('renders visual gallery above compact audio rows, opens centered 3D & navigable image lightboxes, and plays audio inline without stealing Viewer focus', async () => {
    const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    });

    const onOpenArtifactId = vi.fn();
    const assets: SuperAgentArtifact[] = [
      {
        id: 'asset:img-cover:v1',
        kind: 'asset-image',
        title: 'Pond Cover',
        subtitle: 'account:gpt-image-2',
        assetId: 'img-cover',
        versionId: 'v1',
        url: '/motion-api/assets/img-cover/versions/v1/file',
        width: 1024,
        height: 1536,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'asset:img-duck:v1',
        kind: 'asset-image',
        title: 'Duck Concept',
        subtitle: 'account:gpt-image-2',
        assetId: 'img-duck',
        versionId: 'v1',
        url: '/motion-api/assets/img-duck/versions/v1/file',
        width: 1024,
        height: 1024,
        transparent: true,
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'asset:glb-duck:v1',
        kind: 'asset-3d',
        title: 'Yellow Duck 3D',
        subtitle: 'script:opendesign-3d',
        assetId: 'glb-duck',
        versionId: 'v1',
        url: '/motion-api/assets/glb-duck/versions/v1/file',
        previewUrl: '/motion-api/assets/img-duck/versions/v1/file',
        sizeBytes: 1_500_000,
        animationCount: 2,
        triangleCount: 18_400,
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: 'asset:sfx-coin:v1',
        kind: 'asset-audio',
        title: 'Coin Ding',
        subtitle: 'account:elevenlabs-sound-v3',
        assetId: 'sfx-coin',
        versionId: 'v1',
        url: '/motion-api/assets/sfx-coin/versions/v1/file',
        durationSec: 2,
        audioKind: 'sfx',
        waveform: [12, 85, 64, 30, 18, 10],
        createdAt: 4,
        updatedAt: 4,
      },
      {
        id: 'asset:bgm-pond:v1',
        kind: 'asset-audio',
        title: 'Pond Stroll',
        subtitle: 'account:elevenlabs-music-v2',
        assetId: 'bgm-pond',
        versionId: 'v1',
        url: '/motion-api/assets/bgm-pond/versions/v1/file',
        durationSec: 42,
        audioKind: 'music',
        waveform: [30, 50, 72, 60, 80, 48],
        createdAt: 5,
        updatedAt: 5,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <SupportingAssetsSection
            assets={assets}
            onOpenArtifactId={onOpenArtifactId}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // 5 assets stay uncollapsed with zero nested scroll box or filter pills
    expect(container.querySelector('.om-sa-supporting-viewport')?.getAttribute('data-scroll-box')).toBeNull();
    expect(container.querySelector('.om-sa-supporting-expand-btn')).toBeNull();
    expect(container.querySelector('.om-sa-supporting-filters')).toBeNull();

    // Visual gallery (3 cards) appears above audio list (2 rows)
    const visualGallery = container.querySelector('.om-sa-visual-gallery')!;
    const audioList = container.querySelector('.om-sa-audio-list')!;
    expect(visualGallery.querySelectorAll('.om-sa-visual-card')).toHaveLength(3);
    expect(audioList.querySelectorAll('.om-sa-audio-row')).toHaveLength(2);
    expect(visualGallery.compareDocumentPosition(audioList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Raw routing IDs never leak into visible card copy
    expect(container.textContent).not.toContain('script:opendesign-3d');
    expect(container.textContent).not.toContain('account:');

    // 3D card shows poster image, 3D badge, size + animated label
    const card3d = container.querySelector('.om-sa-visual-card[data-kind="asset-3d"]')!;
    expect(card3d.querySelector('img')?.getAttribute('src')).toBe('/motion-api/assets/img-duck/versions/v1/file');
    expect(card3d.querySelector('.om-sa-visual-3d-badge')?.textContent).toContain('3D');
    expect(card3d.textContent).toContain('1.4 MB');
    expect(card3d.textContent).toContain('含动画');

    // Audio rows show kind labels, duration, and 20-bar waveform SVG
    const audioRows = container.querySelectorAll('.om-sa-audio-row');
    expect(audioRows[0].textContent).toContain('音效');
    expect(audioRows[0].textContent).toContain('0:02');
    expect(audioRows[0].querySelectorAll('.om-sa-audio-wave-btn rect')).toHaveLength(20);
    expect(audioRows[1].textContent).toContain('配乐');
    expect(audioRows[1].textContent).toContain('0:42');

    // Audio plays inline without calling onOpenArtifactId
    await act(async () => {
      (audioRows[0].querySelector('.om-sa-audio-play-btn') as HTMLButtonElement).click();
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // Clicking 3D card opens centered 3D Lightbox with ModelAssetPreview (zero right-pane switch!)
    await act(async () => {
      (card3d.querySelector('.om-sa-visual-card-trigger') as HTMLButtonElement).click();
    });
    await flush();
    const modelPreview = document.querySelector('[data-testid="mock-model-preview"]');
    expect(modelPreview).toBeTruthy();
    expect(modelPreview?.getAttribute('data-model-src')).toBe('/motion-api/assets/glb-duck/versions/v1/file');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('1.4 MB');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('18.4k 面');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).not.toContain('script:');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // Explicit "Open in Viewer" inside 3D Lightbox calls onOpenArtifactId and closes lightbox
    const openViewerBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-lightbox-actions button')).find(
      btn => btn.textContent?.includes('在右侧预览打开') || btn.textContent?.includes('Open in Viewer'),
    )!;
    await act(async () => openViewerBtn.click());
    await flush();
    expect(onOpenArtifactId).toHaveBeenCalledWith('asset:glb-duck:v1');
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();

    // Clicking first image opens navigable Image Lightbox (1 / 2 -> ArrowRight -> 2 / 2)
    onOpenArtifactId.mockClear();
    const imgCard = container.querySelector('.om-sa-visual-card[data-kind="asset-image"] .om-sa-visual-card-trigger') as HTMLButtonElement;
    await act(async () => imgCard.click());
    await flush();
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('1 / 2');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('1024 × 1536');
    expect(document.querySelector('.om-sa-lightbox-sub')?.textContent).toContain('GPT Image 2');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    await flush();
    expect(document.querySelector('.om-sa-lightbox-counter')?.textContent?.trim()).toBe('2 / 2');
    expect(document.querySelector('.om-sa-lightbox-heading')?.textContent).toBe('Duck Concept');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    act(() => root!.unmount());
    root = null;
    expect(pauseSpy).toHaveBeenCalled();
  });

  it('collapses large batches without nested scroll at rest, activates bounded scroll box on expand, and filters by modality', async () => {
    const assets: SuperAgentArtifact[] = [];
    for (let i = 1; i <= 7; i += 1) {
      assets.push({
        id: `asset:img-${i}:v1`,
        kind: 'asset-image',
        title: `Scene Art ${i}`,
        url: `/motion-api/assets/img-${i}/versions/v1/file`,
        width: i % 2 === 0 ? 1024 : 1600,
        height: i % 2 === 0 ? 1536 : 900,
        createdAt: i,
        updatedAt: i,
      });
    }
    for (let i = 1; i <= 3; i += 1) {
      assets.push({
        id: `asset:glb-${i}:v1`,
        kind: 'asset-3d',
        title: `Prop 3D ${i}`,
        url: `/motion-api/assets/glb-${i}/versions/v1/file`,
        sizeBytes: 900_000,
        createdAt: 10 + i,
        updatedAt: 10 + i,
      });
    }
    for (let i = 1; i <= 6; i += 1) {
      assets.push({
        id: `asset:aud-${i}:v1`,
        kind: 'asset-audio',
        title: `Track ${i}`,
        url: `/motion-api/assets/aud-${i}/versions/v1/file`,
        durationSec: 5 * i,
        audioKind: i === 1 ? 'music' : 'sfx',
        createdAt: 20 + i,
        updatedAt: 20 + i,
      });
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={assets}
            onOpenArtifactId={vi.fn()}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // At rest: 4 visual + 2 audio visible = 6 shown, 10 hidden, zero nested scroll box
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(4);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(2);
    expect(container.querySelector('.om-sa-supporting-viewport')?.getAttribute('data-scroll-box')).toBeNull();
    const expandBtn = container.querySelector<HTMLButtonElement>('.om-sa-supporting-expand-btn')!;
    expect(expandBtn.textContent).toContain('Show 10 more assets');

    // Modality filter bar shows only non-empty buckets (Images, 3D, Audio — no empty Videos pill)
    const filterTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-supporting-filter-pill'));
    expect(filterTabs.map(btn => btn.textContent?.trim())).toEqual(['All', 'Images7', '3D3', 'Audio6']);

    // Expand -> reveals all 16 items inside bounded sticky-header scroll container
    await act(async () => expandBtn.click());
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(10);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(6);
    expect(container.querySelector('.om-sa-supporting-viewport')?.getAttribute('data-scroll-box')).toBe('true');
    expect(container.querySelector('.om-sa-supporting-head')?.getAttribute('data-sticky')).toBe('true');
    expect(container.querySelector('.om-sa-supporting-collapse-btn')).toBeTruthy();

    // Filter to Audio -> shows only the 6 audio rows
    const audioTab = filterTabs.find(btn => btn.textContent?.includes('Audio'))!;
    await act(async () => audioTab.click());
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(0);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(6);

    // Collapse resets filter back to collapsed preview
    const collapseBtn = container.querySelector<HTMLButtonElement>('.om-sa-supporting-collapse-btn')!;
    await act(async () => collapseBtn.click());
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(4);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(2);
    expect(container.querySelector('.om-sa-supporting-viewport')?.getAttribute('data-scroll-box')).toBeNull();
  });
});
