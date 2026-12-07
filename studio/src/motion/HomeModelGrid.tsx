import { Button } from 'open-design-ui/button';
import { useEffect, useState, type MouseEvent } from 'react';
import type { Model } from '../../../shared/gateway';
import { openDesignModels } from '../../../shared/opendesign-models';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { ModelAvatar } from './settingsPrimitives';
import { modelDestination, type StudioDestination } from './creativeStudios';
import { useMediaCatalog } from './useMediaCatalog';
import { modelFields, send } from './reporting';
import {
  BLACK_FRIDAY_CAMPAIGN,
  blackFridayHeroActive,
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  readBlackFridayCountdown,
} from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { resolveExploreHeroCopy } from './ExploreBlackFridayHero';
import { trackMotion } from './tracking';
import { routeUpgradeClick } from './upgradeRouting';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';

/**
 * Five OpenDesign Cloud media models, in grid order, then Tripo 3.0. Each line comes from the Cloud catalogue's own description, so a
 * tile never promises more than the model does; a badge only states a fact (a new model, its top resolution).
 */
const GRID_MODELS: { modelId: string; note: string; badge?: { label: string; tone: 'new' | 'spec' } }[] = [
  { modelId: 'magi-2', note: 'Native 1080p video with references', badge: { label: 'New', tone: 'new' } },
  { modelId: 'doubao-seedance-2-5-260628', note: 'Up to 1080p video, 4–30s', badge: { label: '1080P', tone: 'spec' } },
  { modelId: 'gpt-image-2.6-sunburst', note: 'High-fidelity images, up to 16 references' },
  { modelId: 'doubao-seedance-2-5-flash-261115', note: 'Fast, budget-friendly 720p video' },
  { modelId: 'seedream-5.5', note: 'Latest Seedream, low-cost 1K/2K images' },
];

/**
 * Tripo 3.0 has no editor page: OpenDesign Cloud serves it to the Agent through the 3d-asset capability. Its tile
 * opens a new Agent chat with the brief prefilled (not sent), so the visitor names the object before any spend.
 */
const TRIPO = { modelId: 'tripo-3.0', label: 'Tripo 3.0', note: '3D models (.glb) from text or an image, rigging optional' };
const tripoHandoff = (prompt: string): SuperAgentHandoffPayload => ({
  prompt, newChat: true, autoSend: false,
  hiddenInstructions: 'Generate the 3D model with the OpenDesign 3D model tripo-3.0 through the 3d-asset capability (operation text_to_model, or image_to_model when an image is attached). Discover the model first and confirm spend before submitting.',
});

const officialLabel = (modelId: string) => openDesignModels.find(model => model.modelId === modelId)?.label ?? modelId;

/** The account-billed catalogue entry for a Cloud model, else the same model served by an OpenDesign API key. */
function cloudModel(models: readonly Model[] | undefined, modelId: string) {
  return models?.find(model => model.provider === 'account' && model.modelId === modelId)
    ?? models?.find(model => model.provider === 'opendesign' && model.modelId === modelId);
}

/** Compact Black Friday card beside the model tiles: the same countdown and offer as the Explore hero, its own entry id. */
function CampaignCard({ active, onExpire, onMarkCheckoutReturn }: { active: boolean; onExpire: () => void; onMarkCheckoutReturn?: (entryId: string) => void }) {
  const { t, locale } = useI18n();
  const copy = resolveExploreHeroCopy(t);
  const [time, setTime] = useState(() => readBlackFridayCountdown());
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  // The route viewport owns the listener so it outlives Explore; the local one is only a fallback when rendered alone.
  const localMarkCheckoutReturn = useCheckoutReturnRefresh('explore', 'explore_bf_grid', undefined, { enabled: !onMarkCheckoutReturn });
  const markCheckoutReturn = onMarkCheckoutReturn ?? localMarkCheckoutReturn;
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      if (!blackFridayHeroActive()) { onExpire(); return; }
      setTime(readBlackFridayCountdown());
    };
    const timer = window.setInterval(tick, 1000);
    tick();
    return () => window.clearInterval(timer);
  }, [active, onExpire]);
  const claim = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    markCheckoutReturn(clickedId);
    const interactionMethod = event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_explore_bf_grid', clickedId);
    routeUpgradeClick(event, 'opengame_explore_bf_grid', clickedId, { report: destination => void trackMotion('ui_click', {
      page_name: 'explore', area: 'campaign_banner', element: 'claim_offer', hook_id: 'explore_bf_grid',
      campaign_id: BLACK_FRIDAY_CAMPAIGN, entry_id: clickedId, destination, interaction_method: interactionMethod,
    }) });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };
  return (
    <div className="om-home-card om-home-grid-campaign" role="group" aria-label={copy.sectionLabel}>
      <time className="om-home-grid-countdown" dateTime={time.datetime}>
        <span><b>{time.hours}</b>h</span><span><b>{time.minutes}</b>m</span><span><b>{time.seconds}</b>s</span>
      </time>
      <strong className="om-home-grid-campaign-title" lang="en"><span>BLACK FRIDAY</span><span>50% OFF</span></strong>
      <p>{copy.cnHeadline}</p>
      <a className="om-home-grid-campaign-cta" href={campaignPricingUrl(locale, 'opengame_explore_bf_grid', entryId)} {...pricingLinkTargetProps()}
        onClick={claim} onAuxClick={event => { if (event.button === 1) claim(event); }}>{copy.primaryCta}</a>
    </div>
  );
}

/**
 * Home row after the model hubs, laid out like Higgsfield's Explore: the Black Friday card on the left while the
 * campaign runs, six model tiles on the right. A tile opens the image or video editor with that Cloud model already
 * picked, so the visitor goes straight to generating (billed to their OpenDesign credits). Only models the live
 * catalogue serves are shown.
 */
export function HomeModelGrid({ active, showCampaign, onExpireCampaign, onMarkCheckoutReturn, onNavigate, onOpenAgent }: {
  active: boolean;
  showCampaign: boolean;
  onExpireCampaign: () => void;
  onMarkCheckoutReturn?: (entryId: string) => void;
  onNavigate: (target: StudioDestination) => void;
  /** Opens a new Agent chat with this handoff queued. */
  onOpenAgent: (handoff: SuperAgentHandoffPayload) => void;
}) {
  const { t } = useI18n();
  const { catalog, failed } = useMediaCatalog(active);
  const tiles = GRID_MODELS.flatMap(entry => {
    const model = cloudModel(catalog?.models, entry.modelId);
    return model ? [{ entry, model }] : [];
  });
  const hideTiles = failed || (catalog && !tiles.length);
  if (hideTiles && !showCampaign) return null;
  const open = (model: Model, position: number) => {
    let target: StudioDestination;
    try { target = modelDestination(model); } catch { return; }
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'media-editor',
      medium: model.modality, position, ...modelFields(model.id) });
    onNavigate(target);
  };
  return (
    <section className="om-home-model-grid" data-campaign={showCampaign || undefined} data-tiles={hideTiles ? undefined : true}
      aria-label={t('Generate with a model')} aria-busy={!catalog && !failed}>
      {showCampaign && <CampaignCard active={active} onExpire={onExpireCampaign} onMarkCheckoutReturn={onMarkCheckoutReturn} />}
      {!hideTiles && <div className="om-home-model-grid-tiles">
        {!catalog ? [...GRID_MODELS, TRIPO].map(entry => <Skeleton key={entry.modelId} className="om-home-model-tile-skeleton" />)
          : tiles.map(({ entry, model }, index) => (
            <Button key={entry.modelId} variant="plain" type="button" className="om-home-model-tile" data-model={entry.modelId}
              onClick={() => open(model, index + 1)}>
              <ModelAvatar name={officialLabel(entry.modelId)} modelId={entry.modelId} provider={{ id: model.provider, custom: false }} />
              <span className="om-home-model-tile-name">
                <strong>{officialLabel(entry.modelId)}</strong>
                {entry.badge && <em data-tone={entry.badge.tone}>{entry.badge.tone === 'new' ? t(entry.badge.label) : entry.badge.label}</em>}
              </span>
              <span className="om-home-model-tile-note">{t(entry.note)}</span>
            </Button>
          ))}
        {catalog && <Button variant="plain" type="button" className="om-home-model-tile" data-model={TRIPO.modelId} onClick={() => {
          send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'super-agent',
            position: tiles.length + 1, ...modelFields('opendesign:' + TRIPO.modelId) });
          onOpenAgent(tripoHandoff(t('Create a 3D model with Tripo 3.0: ')));
        }}>
          <ModelAvatar name={TRIPO.label} modelId={TRIPO.modelId} provider={{ id: 'opendesign', custom: false }} />
          <span className="om-home-model-tile-name"><strong>{TRIPO.label}</strong><em data-tone="spec">3D</em></span>
          <span className="om-home-model-tile-note">{t(TRIPO.note)}</span>
        </Button>}
      </div>}
    </section>
  );
}
