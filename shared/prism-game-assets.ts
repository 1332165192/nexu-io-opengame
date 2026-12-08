import assert from 'node:assert/strict';
import { matchesPrismPublication, prismCatalogUrl } from './prism-publication.ts';
import { catalogLocale } from './template-locale.ts';

export const GAME_ASSETS_RESOURCE_ID = '121f1b34-0a46-4841-8d43-b790c524d773';

export type PrismGameAssetType = 'texture' | 'audio' | '2d' | '3d' | 'ui';

export interface PrismGameAssetCategory {
  id: string;
  name: string;
  description?: string;
  assetType: PrismGameAssetType;
  sortWeight: number;
  isVisible: boolean;
}

export interface PrismGameAssetItem {
  id: string;
  name: string;
  summary: string;
  categoryId: string;
  assetType: PrismGameAssetType;
  subCategory?: string;
  provider: string;
  author?: string;
  license: string;
  sourceUrl: string;
  downloadUrl?: string;
  previewUrl?: string;
  fileFormat?: string;
  fileSizeBytes?: number;
  tags?: string[];
  badges?: string[];
  downloadable: boolean;
  sortWeight: number;
  isVisible: boolean;
}

export interface PrismGameAssetCatalog {
  pageId: string;
  title: string;
  description: string;
  categories: PrismGameAssetCategory[];
  assets: PrismGameAssetItem[];
}

interface PrismAssetsPublication {
  resourceId: string;
  environment: string;
  channel: string;
  publicationId: string;
  defaultLocale: string;
  content: Record<string, PrismGameAssetCatalog>;
}

const publicationIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const cacheTtlMs = 5 * 60_000;
const fetchTimeoutMs = 8_000;
const maxCatalogBytes = 8 * 1024 * 1024;

let cachedPublication: { key: string; publication: PrismAssetsPublication; expiresAt: number } | undefined;

export function resolvePrismAssetsEnvironment(): 'dev' | 'prod' {
  const configured = (
    process.env.OPENGAME_PRISM_ASSETS_ENV
    ?? process.env.OPENGAME_PRISM_ENVIRONMENT
    ?? process.env.PRISM_ENVIRONMENT
    ?? (process.env.OPENGAME_TEMPLATE_SOURCE === 'prism-dev' ? 'dev' : undefined)
    ?? 'prod'
  ).trim().toLowerCase();
  if (configured === 'dev' || configured === 'prod') return configured;
  throw new Error(`Unsupported Prism assets environment: ${configured}`);
}

async function fetchPublication(environment: 'dev' | 'prod', fetchImpl: typeof fetch): Promise<PrismAssetsPublication> {
  const url = prismCatalogUrl(environment, GAME_ASSETS_RESOURCE_ID);
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(fetchTimeoutMs) });
  if (!response.ok) throw new Error(`Prism game-assets HTTP ${response.status}`);
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxCatalogBytes) throw new Error('Prism game-assets payload too large');
  const pub = JSON.parse(text) as PrismAssetsPublication;
  assert(
    matchesPrismPublication(pub, environment, GAME_ASSETS_RESOURCE_ID)
    && publicationIdPattern.test(pub.publicationId)
    && pub.content && typeof pub.content === 'object',
    'Invalid Prism game-assets publication',
  );
  return pub;
}

export async function loadPrismGameAssets(options: {
  locale?: string;
  environment?: 'dev' | 'prod';
  fetch?: typeof fetch;
} = {}): Promise<PrismGameAssetCatalog | null> {
  const environment = options.environment ?? resolvePrismAssetsEnvironment();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const cacheKey = `${environment}:${GAME_ASSETS_RESOURCE_ID}`;
  let pub: PrismAssetsPublication;
  if (cachedPublication && cachedPublication.key === cacheKey && cachedPublication.expiresAt > Date.now()) {
    pub = cachedPublication.publication;
  } else {
    try {
      pub = await fetchPublication(environment, fetchImpl);
      cachedPublication = { key: cacheKey, publication: pub, expiresAt: Date.now() + cacheTtlMs };
    } catch {
      return null;
    }
  }
  const available = Object.keys(pub.content);
  if (!available.length) return null;
  const chosen = catalogLocale(available, options.locale || 'en', pub.defaultLocale || 'zh-CN');
  const page = pub.content[chosen];
  if (!page || page.pageId !== 'game-assets' || !Array.isArray(page.assets)) return null;
  return {
    pageId: page.pageId,
    title: page.title || '',
    description: page.description || '',
    categories: Array.isArray(page.categories) ? page.categories.filter(c => c && c.isVisible !== false) : [],
    assets: page.assets
      .filter(item => item && item.isVisible !== false)
      .sort((a, b) => (b.sortWeight ?? 0) - (a.sortWeight ?? 0)),
  };
}

export function resetPrismGameAssetsCacheForTests() {
  cachedPublication = undefined;
}
