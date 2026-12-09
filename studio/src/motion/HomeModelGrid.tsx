import { Button } from 'open-design-ui/button';
import type { Modality, Model } from '../../../shared/gateway';
import { openDesignModels } from '../../../shared/opendesign-models';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useAccountSummary } from './AccountSettings';
import { ModelAvatar } from './settingsPrimitives';
import { mediaEditorDestination, modelDestination, type StudioDestination } from './creativeStudios';
import { useMediaCatalog } from './useMediaCatalog';
import { modelFields, send } from './reporting';
import nanoBanana3Hero from './model-hubs/nano-banana-3/hero.webp';

/**
 * Six OpenDesign Cloud media models, in grid order. Each line comes from the Cloud catalogue's own description, so a
 * tile never promises more than the model does; a badge only states a fact (a new model, its top resolution).
 */
const GRID_MODELS: { modelId: string; modality: Extract<Modality, 'image' | 'video'>; label?: string; note: string; badge?: { label: string; tone: 'new' | 'spec' } }[] = [
  { modelId: 'magi-2', modality: 'video', note: 'Native 1080p video with references', badge: { label: 'New', tone: 'new' } },
  { modelId: 'doubao-seedance-2-5-260628', modality: 'video', note: 'Up to 1080p video, 4–30s', badge: { label: '1080P', tone: 'spec' } },
  { modelId: 'gpt-image-2.6-sunburst', modality: 'image', note: 'High-fidelity images, up to 16 references' },
  { modelId: 'doubao-seedance-2-5-flash-261115', modality: 'video', note: 'Fast, budget-friendly 720p video' },
  { modelId: 'seedream-5.5', modality: 'image', note: 'Latest Seedream, low-cost 1K/2K images' },
  // Not in the official label table yet; the catalogue only carries the raw ID as its label.
  { modelId: 'nano-banana-2', modality: 'image', label: 'Nano Banana 2', note: 'High-detail 1K/2K images and edits, up to 5 references' },
];

const FEATURED_MODEL = {
  title: 'Nano Banana 3',
  subtitle: 'Native 8K game characters with real layer split & clean Alpha',
  promo: 'Sign up to get 100 free Nano Banana 3 generations',
  modelIds: ['nano-banana-3', 'nano-banana-2'] as const,
};

const officialLabel = (entry: { modelId: string; label?: string }) => entry.label ?? openDesignModels.find(model => model.modelId === entry.modelId)?.label ?? entry.modelId;

/** The account-billed catalogue entry for a Cloud model, else the same model served by an OpenDesign API key. */
function cloudModel(models: readonly Model[] | undefined, modelId: string) {
  return models?.find(model => model.provider === 'account' && model.modelId === modelId)
    ?? models?.find(model => model.provider === 'opendesign' && model.modelId === modelId);
}

/** Editorial full-bleed spotlight card beside the model tiles: artwork background with bottom-left lime title and subtitle. */
function FeaturedModelCard({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const { account } = useAccountSummary();
  const showSignUpPromo = account?.state === 'signed-out';
  return (
    <Button variant="plain" type="button" className="om-home-card om-home-grid-featured" onClick={onOpen}>
      <img className="om-home-grid-featured-art" src={nanoBanana3Hero} alt="" />
      {showSignUpPromo && (
        <span className="om-home-grid-featured-promo">
          <svg className="om-home-grid-featured-promo-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" />
            <path d="M17 14h.01" />
          </svg>
          <span>{t(FEATURED_MODEL.promo)}</span>
          <RemixIcon name="arrow-right-line" size={13} />
        </span>
      )}
      <strong className="om-home-grid-featured-title" lang="en">{FEATURED_MODEL.title}</strong>
      <span className="om-home-grid-featured-subtitle">{t(FEATURED_MODEL.subtitle)}</span>
    </Button>
  );
}

/**
 * Home row after the model hubs, laid out like Higgsfield's Explore: a visual spotlight card on the left beside
 * six model tiles on the right. A tile opens the image or video editor with that Cloud model already picked when
 * available, or falls back to the corresponding modality editor.
 */
export function HomeModelGrid({ active, onNavigate, onOpenFeatured }: {
  active: boolean;
  showCampaign?: boolean;
  onExpireCampaign?: () => void;
  onMarkCheckoutReturn?: (entryId: string) => void;
  onNavigate: (target: StudioDestination) => void;
  onOpenFeatured?: () => void;
}) {
  const { t } = useI18n();
  // Resolve a restored sign-in's plan first, so the grid picks account models (billed to credits), not an API key.
  const { catalog } = useMediaCatalog(active, true);
  const open = (model: Model, position: number) => {
    let target: StudioDestination;
    try { target = modelDestination(model); } catch { return; }
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'media-editor',
      medium: model.modality, position, ...modelFields(model.id) });
    onNavigate(target);
  };
  const openTile = (entry: typeof GRID_MODELS[number], position: number) => {
    const model = cloudModel(catalog?.models, entry.modelId);
    if (model) {
      open(model, position);
      return;
    }
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'media-editor',
      medium: entry.modality, position });
    onNavigate(mediaEditorDestination(entry.modality === 'video' ? 'text-to-video' : 'text-to-image'));
  };
  const openFeatured = () => {
    if (onOpenFeatured) {
      onOpenFeatured();
      return;
    }
    const matched = FEATURED_MODEL.modelIds.map(id => cloudModel(catalog?.models, id)).find(Boolean);
    if (matched) {
      open(matched, 0);
      return;
    }
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'media-editor',
      medium: 'image', position: 0 });
    onNavigate(mediaEditorDestination('text-to-image'));
  };
  return (
    <section className="om-home-model-grid" data-featured="true" data-tiles="true" aria-label={t('Generate with a model')}>
      <FeaturedModelCard onOpen={openFeatured} />
      <div className="om-home-model-grid-tiles">
        {GRID_MODELS.map((entry, index) => {
          const model = cloudModel(catalog?.models, entry.modelId);
          return (
            <Button key={entry.modelId} variant="plain" type="button" className="om-home-model-tile" data-model={entry.modelId}
              onClick={() => openTile(entry, index + 1)}>
              <ModelAvatar name={officialLabel(entry)} modelId={entry.modelId} provider={{ id: model?.provider ?? 'account', custom: false }} />
              <span className="om-home-model-tile-name">
                <strong>{officialLabel(entry)}</strong>
                {entry.badge && <em data-tone={entry.badge.tone}>{entry.badge.tone === 'new' ? t(entry.badge.label) : entry.badge.label}</em>}
              </span>
              <span className="om-home-model-tile-note">{t(entry.note)}</span>
            </Button>
          );
        })}
      </div>
    </section>
  );
}
