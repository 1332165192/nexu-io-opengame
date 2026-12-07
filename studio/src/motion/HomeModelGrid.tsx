import { Button } from 'open-design-ui/button';
import type { Model } from '../../../shared/gateway';
import { openDesignModels } from '../../../shared/opendesign-models';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { Skeleton } from '../components/ui/Skeleton';
import { ModelAvatar } from './settingsPrimitives';
import { modelDestination, type StudioDestination } from './creativeStudios';
import { useMediaCatalog } from './useMediaCatalog';
import { modelFields, send } from './reporting';

/** One line per model, taken from the Cloud catalogue's own description so the grid never promises more than the model does. */
const TAGLINES: Record<string, string> = {
  'gpt-image-2.6-flare': 'Fast images and edits, up to 16 references',
  'gpt-image-2.6-sunburst': 'High-fidelity images, up to 16 references',
  'seedream-5.5': 'Latest Seedream, low-cost 1K/2K images',
  'seedream-5.0-flash': 'Ultra-fast, low-cost images and edits',
  'doubao-seedance-2-5-260628': 'Up to 1080p video, 4–30s',
  'magi-2': 'Native 1080p video with references',
  'doubao-seedance-2-5-flash-261115': 'Fast, budget-friendly 720p video',
  'wan-2.7': '720p/1080p video, 2–15s',
};

/** The OpenDesign Cloud image and video models, in the official menu order. */
export const homeGridModels = openDesignModels.filter(model => model.modality === 'image' || model.modality === 'video');

/** The account-billed catalogue entry for a Cloud model, else the same model served by an OpenDesign API key. */
function cloudModel(models: readonly Model[] | undefined, modelId: string) {
  return models?.find(model => model.provider === 'account' && model.modelId === modelId)
    ?? models?.find(model => model.provider === 'opendesign' && model.modelId === modelId);
}

/**
 * Model grid on the home page: each tile opens the image or video editor with that Cloud model already picked,
 * so the visitor goes straight to generating (billed to their OpenDesign credits) instead of a model's showcase.
 * Only models the live catalogue serves are shown.
 */
export function HomeModelGrid({ active, onNavigate }: { active: boolean; onNavigate: (target: StudioDestination) => void }) {
  const { t } = useI18n();
  const { catalog, failed } = useMediaCatalog(active);
  if (failed) return null;
  const tiles = homeGridModels.flatMap(entry => {
    const model = cloudModel(catalog?.models, entry.modelId);
    return model ? [{ entry, model }] : [];
  });
  if (catalog && !tiles.length) return null;
  const open = (model: Model, position: number) => {
    let target: StudioDestination;
    try { target = modelDestination(model); } catch { return; }
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'media-editor',
      medium: model.modality, position, ...modelFields(model.id) });
    onNavigate(target);
  };
  return (
    <section className="om-home-model-grid" aria-label={t('Generate with a model')} aria-busy={!catalog}>
      <h2 className="om-home-model-grid-title">{t('Generate with a model')}</h2>
      <div className="om-home-model-grid-tiles">
        {!catalog ? homeGridModels.map(entry => <Skeleton key={entry.modelId} className="om-home-model-tile-skeleton" />)
          : tiles.map(({ entry, model }, index) => (
            <Button key={entry.modelId} variant="plain" type="button" className="om-home-model-tile" data-model={entry.modelId} data-modality={entry.modality}
              onClick={() => open(model, index + 1)}>
              <span className="om-home-model-tile-head">
                <ModelAvatar name={entry.label} modelId={entry.modelId} provider={{ id: model.provider, custom: false }} />
                <small>{t(entry.modality === 'video' ? 'Video' : 'Image')}</small>
              </span>
              <strong>{entry.label}<RemixIcon name="arrow-right-line" size={14} /></strong>
              <span className="om-home-model-tile-note">{t(TAGLINES[entry.modelId] ?? '')}</span>
            </Button>
          ))}
      </div>
    </section>
  );
}
