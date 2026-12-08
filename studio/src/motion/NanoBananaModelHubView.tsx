import './nanoBananaHub.css';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogBehavior } from '../components/ui/useDialogBehavior';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { findMediaStudio } from '../../../shared/studio-catalog';
import { useAccountSignIn } from './AccountSettings';
import { sceneDestination, studioDestination, type StudioDestination } from './creativeStudios';
import type { AssetDraft } from './AssetComposer';
import type { ModelHub } from './modelHubs';
import catalogData from './model-hubs/nano-banana-3/catalog.json';

interface CategoryDef {
  id: string;
  zh: string;
  en: string;
}

interface AestheticTemplate {
  id: string;
  category: string;
  aspectRatio: number;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  imageUrl: string;
  prompt: string;
}

const catalog = catalogData as {
  aestheticCategories: CategoryDef[];
  aestheticTemplates: AestheticTemplate[];
};

const design = findMediaStudio('design')!;
const defaultImageDestination = studioDestination(design, 'text-to-image');

function aspectRatioLabel(ratio: number): string {
  if (ratio <= 0.62) return '9:16';
  if (ratio <= 0.72) return '2:3';
  if (ratio <= 0.85) return '3:4';
  if (ratio <= 1.12) return '1:1';
  if (ratio <= 1.42) return '4:3';
  if (ratio <= 1.62) return '3:2';
  return '16:9';
}

function columnsForWidth(width: number): number {
  return width >= 1180 ? 4 : width >= 820 ? 3 : width >= 520 ? 2 : 1;
}

function packMasonry<T extends { aspectRatio: number }>(items: T[], columnCount: number): T[][] {
  const cols: T[][] = Array.from({ length: columnCount }, () => []);
  const heights = new Array<number>(columnCount).fill(0);
  for (const item of items) {
    const target = heights.indexOf(Math.min(...heights));
    cols[target].push(item);
    heights[target] += 1 / Math.max(0.5, item.aspectRatio || 1) + 0.06;
  }
  return cols;
}

const INITIAL_AESTHETIC_VISIBLE = 28;
const AESTHETIC_PAGE_STEP = 28;

type CoreFeatureTab = 'inpaint' | 'layers' | 'color-text' | 'upscale';
type LayerSubTab = 'cutout' | 'layers' | 'relight';
type UpscaleRes = '0.5K' | '2K' | '4K' | '8K';

const CORE_FEATURE_TABS: readonly { id: CoreFeatureTab; zh: string; en: string }[] = [
  { id: 'inpaint', zh: '局部重绘', en: 'Local Inpainting' },
  { id: 'layers', zh: '拆层抠图', en: 'Layers & Alpha' },
  { id: 'color-text', zh: '配色文字', en: 'Color & Typography' },
  { id: 'upscale', zh: '超清放大', en: '8K Upscale' },
];

const LAYER_MODES: Record<LayerSubTab, {
  labelZh: string;
  labelEn: string;
  badgeZh: string;
  badgeEn: string;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  imageUrl: string;
  sceneId: string;
  prompt: string;
}> = {
  cutout: {
    labelZh: '抠图',
    labelEn: 'Cutout',
    badgeZh: '透明底抠图',
    badgeEn: 'Alpha PNG Cutout',
    titleZh: '一键透明底 PNG 抠图，发丝与玻璃边缘干净锐利',
    titleEn: 'One-click transparent PNG cutout with razor-clean hair and glass edges',
    descZh: '支持直接导出可用于电商详情页、海报与 Figma 排版的透明素材。',
    descEn: 'Export production-ready transparent assets directly for e-commerce, posters, and Figma layouts.',
    imageUrl: 'https://banana3.live/showcase/sofa-cutout.webp',
    sceneId: 'remove-background',
    prompt: 'Clean isolated transparent PNG cutout of a modern boucle armchair with crisp edges and preserved fabric texture.',
  },
  layers: {
    labelZh: '拆层',
    labelEn: 'Layers',
    badgeZh: '智能拆层',
    badgeEn: 'Smart Layer Split',
    titleZh: '主体、阴影与背景自动拆层，二次排版更省心',
    titleEn: 'Automatic subject, shadow, and background separation for effortless editing',
    descZh: '支持直接导出可用于电商详情页、海报与 Figma 排版的透明素材。',
    descEn: 'Export separated subject and shadow layers directly for product pages, posters, and Figma layouts.',
    imageUrl: 'https://banana3.live/showcase/sofa-edit.webp',
    sceneId: 'image-edit',
    prompt: 'Separate the cream boucle armchair subject, soft contact shadow, and architectural room backdrop into clean editable layers.',
  },
  relight: {
    labelZh: '打光',
    labelEn: 'Relight',
    badgeZh: '影棚打光',
    badgeEn: 'Studio Relighting',
    titleZh: '重塑影棚布光与环境投影，不破坏商品结构与质感',
    titleEn: 'Reshape studio lighting and natural cast shadows without altering product structure',
    descZh: '支持自然语言指定色温、主光方向与自然投影强度。',
    descEn: 'Control color temperature, key-light angle, and soft shadow intensity using natural language.',
    imageUrl: 'https://banana3.live/showcase/sofa-relight.webp',
    sceneId: 'relight',
    prompt: 'Relight the boucle armchair with warm golden-hour window key light and soft architectural shadows while preserving upholstery texture.',
  },
};

const BRAND_SWATCHES = ['#007C02', '#1F2937', '#8B5E3C', '#0F172A', '#9A3412'] as const;
const UPSCALE_LEVELS: readonly UpscaleRes[] = ['0.5K', '2K', '4K', '8K'];

const INPAINT_BEFORE_URL = 'https://banana3.live/showcase/speaker-studio.webp';
const INPAINT_AFTER_URL = 'https://banana3.live/showcase/speaker-room.webp';
const COLOR_TEXT_POSTER_URL = 'https://banana3.live/showcase/influencer-serum.webp';
const UPSCALE_MACRO_URL = 'https://banana3.live/showcase/piano-macro.webp';

export function NanoBananaModelHubView({
  hub,
  preferredModelId,
  onOpenStudio,
  onLaunchDraft,
}: {
  hub: ModelHub;
  preferredModelId?: string;
  onOpenStudio: () => void;
  onLaunchDraft: (destination: StudioDestination, draft: AssetDraft) => void;
}) {
  const { t, locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith('zh');
  const pickText = (zh: string, en: string) => (isZh ? zh : en);

  const [coreTab, setCoreTab] = useState<CoreFeatureTab>('layers');
  const [inpaintSplit, setInpaintSplit] = useState(52);
  const [layerMode, setLayerMode] = useState<LayerSubTab>('cutout');
  const [brandTitle, setBrandTitle] = useState('HYDRA 3 BOTANICAL SERUM');
  const [brandHex, setBrandHex] = useState<string>(BRAND_SWATCHES[0]);
  const [upscaleRes, setUpscaleRes] = useState<UpscaleRes>('2K');
  const [upscaleZoom, setUpscaleZoom] = useState(145);

  const [aestheticCat, setAestheticCat] = useState<string>('all');
  const [aestheticQuery, setAestheticQuery] = useState('');
  const [aestheticLimit, setAestheticLimit] = useState(INITIAL_AESTHETIC_VISIBLE);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [lightboxPrompt, setLightboxPrompt] = useState('');

  const toast = useToast();
  const accountSignIn = useAccountSignIn('account', toast.showToast);
  const showSignUpPromo = accountSignIn.state.account?.state === 'signed-out';
  const dialogRef = useRef<HTMLDivElement>(null);
  const masonryRef = useRef<HTMLDivElement>(null);
  const [masonryCount, setMasonryCount] = useState(() => columnsForWidth(typeof window !== 'undefined' ? window.innerWidth : 1280));

  useDialogBehavior({
    open: Boolean(activeId),
    containerRef: dialogRef,
    onClose: () => setActiveId(null),
  });

  useEffect(() => {
    const sync = () => {
      const width = masonryRef.current?.clientWidth || window.innerWidth;
      const next = columnsForWidth(width);
      setMasonryCount(prev => (prev === next ? prev : next));
    };
    sync();
    const el = masonryRef.current;
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (el) ro?.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, []);

  const aestheticCategoryMap = useMemo(
    () => new Map(catalog.aestheticCategories.map(cat => [cat.id, cat])),
    [],
  );

  const filteredAesthetics = useMemo(() => {
    const q = aestheticQuery.trim().toLowerCase();
    return catalog.aestheticTemplates.filter(item => {
      if (aestheticCat !== 'all' && item.category !== aestheticCat) return false;
      if (!q) return true;
      return (
        item.titleZh.toLowerCase().includes(q)
        || item.titleEn.toLowerCase().includes(q)
        || item.subtitleZh.toLowerCase().includes(q)
        || item.subtitleEn.toLowerCase().includes(q)
        || item.prompt.toLowerCase().includes(q)
      );
    });
  }, [aestheticCat, aestheticQuery]);

  const visibleAesthetics = useMemo(
    () => filteredAesthetics.slice(0, aestheticLimit),
    [filteredAesthetics, aestheticLimit],
  );

  const masonryColumns = useMemo(
    () => packMasonry(visibleAesthetics, Math.min(masonryCount, Math.max(1, visibleAesthetics.length))),
    [visibleAesthetics, masonryCount],
  );

  const activeIndex = activeId ? visibleAesthetics.findIndex(item => item.id === activeId) : -1;
  const activeItem = activeIndex >= 0 ? visibleAesthetics[activeIndex] : null;

  useEffect(() => {
    if (activeItem) {
      setLightboxPrompt(activeItem.prompt);
    }
  }, [activeItem]);

  useEffect(() => {
    if (!activeId || visibleAesthetics.length <= 1) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (activeIndex < 0) return;
        event.preventDefault();
        const nextIdx = (activeIndex + (event.key === 'ArrowRight' ? 1 : -1) + visibleAesthetics.length) % visibleAesthetics.length;
        setActiveId(visibleAesthetics[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeId, activeIndex, visibleAesthetics]);

  const copyPrompt = async (prompt: string) => {
    const text = prompt.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.showToast(t('Copied'), 'info', 'feedback');
    } catch {
      toast.showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
    }
  };

  const launchRemix = (item: AestheticTemplate, promptOverride?: string) => {
    const destination = preferredModelId
      ? sceneDestination(defaultImageDestination.scene, defaultImageDestination, preferredModelId)
      : defaultImageDestination;
    const prompt = (promptOverride ?? item.prompt).trim();
    const title = pickText(item.titleZh, item.titleEn);
    const draft: AssetDraft = {
      modality: 'image',
      prompt,
      preferredModel: preferredModelId,
      shotPreferences: { aspect: aspectRatioLabel(item.aspectRatio) },
      guideExample: {
        title,
        prompt,
        poster: item.imageUrl,
        posterAspect: item.aspectRatio,
      },
      references: [],
    };
    setActiveId(null);
    onLaunchDraft(destination, draft);
  };

  const launchFeaturePrompt = (prompt: string, title: string, poster: string, sceneId?: string) => {
    const baseDest = sceneId ? studioDestination(design, sceneId) : defaultImageDestination;
    const destination = preferredModelId
      ? sceneDestination(baseDest.scene, baseDest, preferredModelId)
      : baseDest;
    const draft: AssetDraft = {
      modality: 'image',
      prompt: prompt.trim(),
      preferredModel: preferredModelId,
      shotPreferences: { aspect: '16:9' },
      guideExample: {
        title,
        prompt: prompt.trim(),
        poster,
        posterAspect: 16 / 9,
      },
      references: [],
    };
    onLaunchDraft(destination, draft);
  };

  const activeLayer = LAYER_MODES[layerMode];
  const upscaleBlurPx = upscaleRes === '0.5K' ? 2.4 : upscaleRes === '2K' ? 0.6 : 0;

  const primaryCtaText = hub.primaryCta ? t(hub.primaryCta) : t('Create Image');
  const summaryText = pickText(
    '一句话生成与修改图片，共享 Open Design 钱包与会员权益。',
    hub.summary,
  );
  const badgeText = pickText(
    '首次注册赠送 100 张免费 Nano Banana 3 生成额度',
    'Sign up to get 100 free Nano Banana 3 generations',
  );

  return (
    <main className="om-explore om-model-hub-page">
      <div className="om-discovery-page om-model-hub om-model-hub-showcase" data-hub={hub.id}>
        <header className="om-hub-editorial-header">
          <div className="om-hub-editorial-main">
            <div className="om-hub-editorial-title-block">
              <div className="om-hub-editorial-heading-row">
                <h1>{hub.latestModel}</h1>
                {showSignUpPromo && (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-nb3-hub-badge"
                    disabled={accountSignIn.busy}
                    onClick={() => void accountSignIn.action('login')}
                  >
                    <svg className="om-nb3-hub-badge-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" />
                      <path d="M17 14h.01" />
                    </svg>
                    <span>{badgeText}</span>
                    <RemixIcon name="arrow-right-line" size={14} />
                  </Button>
                )}
              </div>
              <p>{summaryText}</p>
            </div>

            <div className="om-hub-editorial-controls">
              <Button
                type="button"
                variant="plain"
                className="om-hub-editorial-cta"
                onClick={onOpenStudio}
              >
                <span>{primaryCtaText}</span>
              </Button>
            </div>
          </div>
        </header>

        <section className="om-nb3-core" aria-label={pickText('核心功能', 'Core Features')}>
          <div className="om-nb3-core-head">
            <h2 className="om-nb3-core-title">{pickText('核心功能', 'Core Features')}</h2>
            <div className="om-nb3-filter-bar" role="tablist" aria-label={pickText('核心功能切换', 'Core feature tabs')}>
              {CORE_FEATURE_TABS.map(tab => (
                <Button
                  key={tab.id}
                  type="button"
                  variant="plain"
                  role="tab"
                  aria-selected={coreTab === tab.id}
                  className="om-nb3-filter-pill"
                  data-active={coreTab === tab.id ? 'true' : undefined}
                  onClick={() => setCoreTab(tab.id)}
                >
                  <span>{pickText(tab.zh, tab.en)}</span>
                </Button>
              ))}
            </div>
          </div>

          <div className="om-nb3-core-grid">
            {coreTab === 'inpaint' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-compare">
                  <img
                    src={INPAINT_AFTER_URL}
                    alt={pickText('只改背景效果', 'Background replaced')}
                    className="om-nb3-stage-img"
                    referrerPolicy="no-referrer"
                  />
                  <div
                    className="om-nb3-compare-before"
                    style={{ clipPath: `inset(0 ${100 - inpaintSplit}% 0 0)` }}
                  >
                    <img
                      src={INPAINT_BEFORE_URL}
                      alt={pickText('原图', 'Original')}
                      className="om-nb3-stage-img"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <div className="om-nb3-compare-divider" style={{ left: `${inpaintSplit}%` }} aria-hidden="true">
                    <span className="om-nb3-compare-handle">
                      <RemixIcon name="arrow-left-line" size={11} />
                      <RemixIcon name="arrow-right-line" size={11} />
                    </span>
                  </div>
                  <span className="om-nb3-stage-pill om-nb3-stage-pill-left">{pickText('原图', 'Original')}</span>
                  <span className="om-nb3-stage-pill om-nb3-stage-pill-right">{pickText('只改背景', 'Background only')}</span>
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{pickText('局部重绘', 'Local Inpainting')}</span>
                  <h3 className="om-nb3-panel-heading">{pickText('局部重绘', 'Local Inpainting')}</h3>
                  <p className="om-nb3-panel-desc">
                    {pickText(
                      '当前为描述式修图，不保证选区外像素完全不变。',
                      'Natural-language guided editing for fast background and object swaps.',
                    )}
                  </p>
                  <div className="om-nb3-slider-row">
                    <div className="om-nb3-slider-meta">
                      <span>{pickText('对比', 'Compare')}</span>
                      <strong>{inpaintSplit}%</strong>
                    </div>
                    <Slider
                      label={pickText('局部重绘对比滑块', 'Inpaint comparison slider')}
                      min={4}
                      max={96}
                      step={1}
                      value={inpaintSplit}
                      onPreview={value => setInpaintSplit(Math.round(value))}
                      onCommit={value => setInpaintSplit(Math.round(value))}
                      className="om-nb3-range"
                    />
                  </div>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        'Place the minimalist studio smart speaker into a sunlit Scandinavian living room on a warm oak console while keeping the speaker body intact.',
                        pickText('局部重绘', 'Local Inpainting'),
                        INPAINT_AFTER_URL,
                        'image-edit',
                      )}
                    >
                      <RemixIcon name="sparkling-line" size={15} />
                      <span>{pickText('试用', 'Try now')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}

            {coreTab === 'layers' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-checker">
                  <img
                    src={activeLayer.imageUrl}
                    alt={pickText(activeLayer.titleZh, activeLayer.titleEn)}
                    className="om-nb3-stage-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{pickText(activeLayer.badgeZh, activeLayer.badgeEn)}</span>
                  <h3 className="om-nb3-panel-heading">{pickText(activeLayer.titleZh, activeLayer.titleEn)}</h3>
                  <div className="om-nb3-subtabs" role="tablist" aria-label={pickText('拆层抠图子模式', 'Layer studio modes')}>
                    {(['cutout', 'layers', 'relight'] as const).map(modeId => {
                      const mode = LAYER_MODES[modeId];
                      return (
                        <Button
                          key={modeId}
                          type="button"
                          variant="plain"
                          role="tab"
                          aria-selected={layerMode === modeId}
                          className="om-nb3-subtab"
                          data-active={layerMode === modeId ? 'true' : undefined}
                          onClick={() => setLayerMode(modeId)}
                        >
                          <span>{pickText(mode.labelZh, mode.labelEn)}</span>
                        </Button>
                      );
                    })}
                  </div>
                  <p className="om-nb3-panel-desc">{pickText(activeLayer.descZh, activeLayer.descEn)}</p>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        activeLayer.prompt,
                        pickText(activeLayer.badgeZh, activeLayer.badgeEn),
                        activeLayer.imageUrl,
                        activeLayer.sceneId,
                      )}
                    >
                      <RemixIcon name="sparkling-line" size={15} />
                      <span>{pickText('立即体验', 'Try now')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}

            {coreTab === 'color-text' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-poster">
                  <img
                    src={COLOR_TEXT_POSTER_URL}
                    alt={brandTitle}
                    className="om-nb3-stage-img"
                    referrerPolicy="no-referrer"
                  />
                  <div className="om-nb3-poster-scrim" aria-hidden="true" />
                  <span className="om-nb3-poster-hex" style={{ backgroundColor: brandHex }}>
                    {`HEX · ${brandHex} · Albert Sans`}
                  </span>
                  <div className="om-nb3-poster-overlay">
                    <strong className="om-nb3-poster-title">{brandTitle || 'HYDRA 3 BOTANICAL SERUM'}</strong>
                    <span className="om-nb3-poster-sub">
                      {pickText(
                        '中英日精准海报文字渲染与品牌 HEX 色值锁定',
                        'Precision multilingual poster typography locked to your brand HEX palette',
                      )}
                    </span>
                  </div>
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{pickText('可编辑 SVG 与物理贴合', 'Editable SVG & Brand Lock')}</span>
                  <p className="om-nb3-panel-desc">
                    {pickText(
                      '精准还原指定品牌 HEX 色卡与中英日文字排版，随时微调文案和主色调。',
                      'Render exact brand HEX palettes and crisp multilingual typography with live copy and color control.',
                    )}
                  </p>
                  <label className="om-nb3-field">
                    <span className="om-nb3-field-meta">
                      <span>{pickText('标题', 'Headline')}</span>
                      <small>{pickText('可直接修改', 'Editable')}</small>
                    </span>
                    <input
                      type="text"
                      value={brandTitle}
                      className="om-nb3-text-input"
                      onChange={event => setBrandTitle(event.target.value)}
                    />
                  </label>
                  <div className="om-nb3-field">
                    <span className="om-nb3-field-meta">
                      <span>{pickText('配色', 'Brand color')}</span>
                      <strong>{brandHex}</strong>
                    </span>
                    <div className="om-nb3-swatches">
                      {BRAND_SWATCHES.map(hex => (
                        <Button
                          key={hex}
                          type="button"
                          variant="plain"
                          aria-label={hex}
                          aria-pressed={brandHex === hex}
                          className="om-nb3-swatch"
                          data-active={brandHex === hex ? 'true' : undefined}
                          style={{ backgroundColor: hex }}
                          onClick={() => setBrandHex(hex)}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        `Editorial skincare campaign poster featuring a botanical serum bottle with crisp headline typography "${brandTitle.trim() || 'HYDRA 3 BOTANICAL SERUM'}" locked to brand accent color ${brandHex}, studio lighting, 8K print clarity.`,
                        brandTitle.trim() || 'HYDRA 3 BOTANICAL SERUM',
                        COLOR_TEXT_POSTER_URL,
                        'text-to-image',
                      )}
                    >
                      <RemixIcon name="sparkling-line" size={15} />
                      <span>{pickText('生成', 'Generate')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}

            {coreTab === 'upscale' && (
              <>
                <div className="om-nb3-stage om-nb3-stage-zoom">
                  <img
                    src={UPSCALE_MACRO_URL}
                    alt={pickText('钢琴琴弦微距放大预览', 'Piano strings macro preview')}
                    className="om-nb3-stage-img om-nb3-stage-zoom-img"
                    style={{
                      transform: `scale(${upscaleZoom / 100})`,
                      filter: upscaleBlurPx ? `blur(${upscaleBlurPx}px)` : 'none',
                    }}
                    referrerPolicy="no-referrer"
                  />
                  <span className="om-nb3-stage-pill om-nb3-stage-pill-left">{`${upscaleRes} · ${upscaleZoom}%`}</span>
                </div>

                <div className="om-nb3-panel">
                  <span className="om-nb3-panel-badge">{pickText('超清放大', 'Ultra HD Upscale')}</span>
                  <h3 className="om-nb3-panel-heading">
                    {pickText('0.5K 秒级草图直出 4K / 8K 印刷级超清质感', 'Go from 0.5K drafts to 4K / 8K print-ready macro clarity')}
                  </h3>
                  <div className="om-nb3-subtabs" role="tablist" aria-label={pickText('分辨率档位', 'Resolution presets')}>
                    {UPSCALE_LEVELS.map(level => (
                      <Button
                        key={level}
                        type="button"
                        variant="plain"
                        role="tab"
                        aria-selected={upscaleRes === level}
                        className="om-nb3-subtab"
                        data-active={upscaleRes === level ? 'true' : undefined}
                        onClick={() => setUpscaleRes(level)}
                      >
                        <span>{level}</span>
                      </Button>
                    ))}
                  </div>
                  <div className="om-nb3-slider-row">
                    <div className="om-nb3-slider-meta">
                      <span>{pickText('缩放', 'Zoom')}</span>
                      <strong>{upscaleZoom}%</strong>
                    </div>
                    <Slider
                      label={pickText('超清放大缩放倍率', 'Upscale zoom level')}
                      min={100}
                      max={220}
                      step={5}
                      value={upscaleZoom}
                      onPreview={value => setUpscaleZoom(Math.round(value))}
                      onCommit={value => setUpscaleZoom(Math.round(value))}
                      className="om-nb3-range"
                    />
                  </div>
                  <div className="om-nb3-panel-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-nb3-panel-cta"
                      onClick={() => launchFeaturePrompt(
                        `Ultra-sharp ${upscaleRes} macro photography of grand piano copper strings and brass tuning pins, fine metallic brush grain, shallow depth of field, print-ready clarity.`,
                        pickText('超清放大', 'Ultra HD Upscale'),
                        UPSCALE_MACRO_URL,
                        'text-to-image',
                      )}
                    >
                      <RemixIcon name="sparkling-line" size={15} />
                      <span>{pickText('立即体验', 'Try now')}</span>
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="om-nb3-section" aria-label={pickText('创意视觉模板', 'Creative Visual Templates')}>
          <h2 className="om-nb3-core-title">{pickText('创意视觉模板', 'Creative Visual Templates')}</h2>
          <div className="om-nb3-toolbar">
            <div className="om-nb3-filter-bar" role="tablist" aria-label={pickText('创意视觉模板分类', 'Visual template categories')}>
              {catalog.aestheticCategories.map(cat => (
                <Button
                  key={cat.id}
                  type="button"
                  variant="plain"
                  role="tab"
                  aria-selected={aestheticCat === cat.id}
                  className="om-nb3-filter-pill"
                  data-active={aestheticCat === cat.id ? 'true' : undefined}
                  onClick={() => {
                    setAestheticCat(cat.id);
                    setAestheticLimit(INITIAL_AESTHETIC_VISIBLE);
                  }}
                >
                  <span>{pickText(cat.zh, cat.en)}</span>
                </Button>
              ))}
            </div>
            <label className="om-nb3-search">
              <span className="om-nb3-search-icon" aria-hidden="true">
                <RemixIcon name="search-line" size={14} />
              </span>
              <input
                type="search"
                className="om-nb3-search-input"
                value={aestheticQuery}
                placeholder={pickText('搜索创意视觉模板…', 'Search visual templates…')}
                onChange={event => {
                  setAestheticQuery(event.target.value);
                  setAestheticLimit(INITIAL_AESTHETIC_VISIBLE);
                }}
              />
            </label>
          </div>

          <div ref={masonryRef}>
            {visibleAesthetics.length === 0 ? (
              <div className="om-nb3-empty">
                {pickText('未找到匹配的创意视觉模板，试试换个关键词。', 'No matching visual templates found.')}
              </div>
            ) : (
              <div key={`nb3-aesthetic-${aestheticCat}`} className="om-hub-masonry">
                {masonryColumns.map((column, colIndex) => (
                  <div
                    key={colIndex}
                    className="om-hub-masonry-col"
                    style={{ animationDelay: `${colIndex * 24}ms` }}
                  >
                    {column.map(item => {
                      const title = pickText(item.titleZh, item.titleEn);
                      return (
                        <div key={item.id} className="om-hub-showcase-card">
                          <div className="om-hub-showcase-media" style={{ aspectRatio: String(item.aspectRatio) }}>
                            <Button
                              type="button"
                              variant="plain"
                              className="om-hub-showcase-open"
                              aria-label={title}
                              onClick={() => setActiveId(item.id)}
                            >
                              <img src={item.imageUrl} alt={title} loading="lazy" referrerPolicy="no-referrer" />
                              <span
                                className="om-hub-showcase-kind"
                                data-kind="image"
                                title={t('Image template')}
                              >
                                <RemixIcon name="image-line" size={11} />
                              </span>
                            </Button>
                            <div className="om-hub-showcase-overlay">
                              <strong className="om-hub-showcase-title" title={title} aria-hidden="true">{title}</strong>
                              <Button
                                type="button"
                                variant="plain"
                                className="om-hub-showcase-cta"
                                onClick={() => launchRemix(item)}
                              >
                                <span>{t('Remix this')}</span>
                                <RemixIcon name="arrow-right-up-line" size={13} />
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {filteredAesthetics.length > visibleAesthetics.length && (
            <div className="om-nb3-more-row">
              <Button
                type="button"
                variant="plain"
                className="om-nb3-more-btn"
                onClick={() => setAestheticLimit(prev => prev + AESTHETIC_PAGE_STEP)}
              >
                <span>
                  {pickText(
                    `加载更多（还有 ${filteredAesthetics.length - visibleAesthetics.length} 个）`,
                    `Load more (${filteredAesthetics.length - visibleAesthetics.length} remaining)`,
                  )}
                </span>
              </Button>
            </div>
          )}
        </section>
      </div>

      {activeItem && createPortal(
        <div
          ref={dialogRef}
          tabIndex={-1}
          className="om-hub-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={pickText(activeItem.titleZh, activeItem.titleEn)}
          onClick={event => {
            if (event.target === event.currentTarget) setActiveId(null);
          }}
        >
          <div
            className="om-hub-lightbox-shell"
            onClick={event => {
              if (event.target === event.currentTarget) setActiveId(null);
            }}
          >
            {visibleAesthetics.length > 1 && activeIndex >= 0 && (
              <Button
                type="button"
                variant="plain"
                className="om-hub-lightbox-nav"
                aria-label={t('Previous showcase')}
                onClick={() => {
                  const nextIdx = (activeIndex - 1 + visibleAesthetics.length) % visibleAesthetics.length;
                  setActiveId(visibleAesthetics[nextIdx].id);
                }}
              >
                <RemixIcon name="arrow-left-s-line" size={22} />
              </Button>
            )}

            <div className="om-hub-lightbox">
              <img
                className="om-hub-lightbox-aura"
                src={activeItem.imageUrl}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
              />
              <div className="om-hub-lightbox-stage">
                <div
                  className="om-hub-lightbox-media"
                  data-portrait={activeItem.aspectRatio < 0.9 ? 'true' : undefined}
                  style={{ aspectRatio: String(activeItem.aspectRatio) }}
                >
                  <img src={activeItem.imageUrl} alt={pickText(activeItem.titleZh, activeItem.titleEn)} referrerPolicy="no-referrer" />
                </div>
              </div>

              <aside className="om-hub-lightbox-panel">
                <div className="om-hub-lightbox-top">
                  <span className="om-hub-lightbox-index">
                    {activeIndex >= 0
                      ? `${String(activeIndex + 1).padStart(2, '0')} / ${String(visibleAesthetics.length).padStart(2, '0')}`
                      : hub.latestModel}
                  </span>
                  <div className="om-hub-lightbox-top-actions">
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-lightbox-close"
                      aria-label={t('Close preview')}
                      onClick={() => setActiveId(null)}
                    >
                      <RemixIcon name="close-line" size={18} />
                    </Button>
                  </div>
                </div>

                <div className="om-hub-lightbox-heading">
                  <h2 className="om-hub-lightbox-title">{pickText(activeItem.titleZh, activeItem.titleEn)}</h2>
                  <div className="om-hub-lightbox-chips">
                    <span>{hub.latestModel}</span>
                    <span>{(() => {
                      const cat = aestheticCategoryMap.get(activeItem.category);
                      return cat ? pickText(cat.zh, cat.en) : activeItem.category;
                    })()}</span>
                    <span>{aspectRatioLabel(activeItem.aspectRatio)}</span>
                  </div>
                </div>

                <div className="om-hub-lightbox-prompt-box">
                  <div className="om-hub-lightbox-prompt-head">
                    <span>{t('Prompt')}</span>
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-lightbox-copy"
                      onClick={() => void copyPrompt(lightboxPrompt)}
                    >
                      <RemixIcon name="file-copy-line" size={13} />
                      <span>{t('Copy')}</span>
                    </Button>
                  </div>
                  <textarea
                    className="om-hub-lightbox-prompt"
                    aria-label={t('Prompt')}
                    value={lightboxPrompt}
                    onChange={event => setLightboxPrompt(event.target.value)}
                    rows={6}
                  />
                </div>

                <div className="om-hub-lightbox-actions">
                  <Button
                    type="button"
                    variant="plain"
                    className="om-hub-lightbox-cta"
                    onClick={() => launchRemix(activeItem, lightboxPrompt)}
                  >
                    <span>{t('Remix this look')}</span>
                  </Button>
                </div>
              </aside>
            </div>

            {visibleAesthetics.length > 1 && activeIndex >= 0 && (
              <Button
                type="button"
                variant="plain"
                className="om-hub-lightbox-nav"
                aria-label={t('Next showcase')}
                onClick={() => {
                  const nextIdx = (activeIndex + 1) % visibleAesthetics.length;
                  setActiveId(visibleAesthetics[nextIdx].id);
                }}
              >
                <RemixIcon name="arrow-right-s-line" size={22} />
              </Button>
            )}
          </div>
        </div>,
        document.body,
      )}
      <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
    </main>
  );
}
