import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useState } from 'react';
import type { CatalogModel } from '../../../shared/model-catalog';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { motionApi } from './useWorkspace';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import { send, slugField } from './reporting';
import './homeLanding.css';

/** Built-in 3D props from the model catalog (`opengame-kits:<category>/<name>`), with their category. */
export interface HomeAsset { id: string; title: string; thumbnailUrl: string; category: string }

/** Category labels in the order the chips show them; unknown categories follow, unlabelled. */
const CATEGORY_LABELS: Record<string, string> = {
  characters: 'Characters',
  vehicles: 'Vehicles',
  weapons: 'Weapons',
  environment: 'Environment',
  nature: 'Nature',
  obstacles: 'Obstacles',
  pickups: 'Pickups',
  mechanisms: 'Mechanisms',
  towers: 'Towers',
};
const COLLAPSED = 10;
const KIT_ID = /^opengame-kits:([a-z0-9_-]+)\/[a-z0-9_-]+$/;

/** Every built-in kit, following the catalog's pages (two today). Stops after a few pages to stay bounded. */
export async function loadHomeAssets(): Promise<HomeAsset[]> {
  const assets: HomeAsset[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < 5; page++) {
    const { models, nextCursor } = await motionApi<{ models: CatalogModel[]; nextCursor?: string | null }>(
      `/model-catalog/search?q=opengame-kits&dimension=3d${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    for (const model of models) {
      const category = KIT_ID.exec(model.id)?.[1];
      if (category && model.thumbnailUrl) assets.push({ id: model.id, title: model.title, thumbnailUrl: model.thumbnailUrl, category });
    }
    if (!nextCursor) break;
    cursor = nextCursor;
  }
  return assets;
}

/**
 * The built-in 3D props on home: category chips, a grid of previews, and View all to unfold the rest.
 * A prop opens a new game chat with a brief that names it (prefilled, not sent).
 */
export function HomeAssets3D({ onOpenAgent, load = loadHomeAssets }: { onOpenAgent: () => void; load?: () => Promise<HomeAsset[]> }) {
  const { t } = useI18n();
  const [assets, setAssets] = useState<HomeAsset[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState('all');
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let active = true;
    void load().then(list => { if (active) setAssets(list); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [load]);
  const categories = useMemo(() => {
    const present = new Set((assets ?? []).map(asset => asset.category));
    return [...Object.keys(CATEGORY_LABELS).filter(id => present.has(id)), ...[...present].filter(id => !(id in CATEGORY_LABELS))];
  }, [assets]);
  // The kits share one simple loader; with nothing to show, the section stays out of the way.
  if (failed || (assets && !assets.length)) return null;
  const matches = (assets ?? []).filter(asset => category === 'all' || asset.category === category);
  const shown = expanded ? matches : matches.slice(0, COLLAPSED);
  const label = (id: string) => (CATEGORY_LABELS[id] ? t(CATEGORY_LABELS[id], undefined, '3D asset category') : id);
  const open = (asset: HomeAsset, position: number) => {
    // `environment/brazier_pillar` reports as `environment-brazier-pillar` (tracking slugs allow letters, digits and hyphens).
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_asset', position, ...slugField('resource_id', asset.id.replace(/^opengame-kits:/, '').replace(/[/_]/g, '-')) });
    queueSuperAgentHandoff({ prompt: t('Make a 3D game with the built-in prop “{title}” ({id}).', { title: asset.title, id: asset.id }), mode: 'game', newChat: true, autoSend: false });
    onOpenAgent();
  };

  return (
    <section className="om-home-card om-home-assets" aria-labelledby="om-home-assets-title">
      <header>
        <h2 id="om-home-assets-title">{t('3D assets')}</h2>
        {assets && <span className="om-muted" role="status">{t('{count} 3D props', { count: matches.length })}</span>}
        {matches.length > COLLAPSED && (
          <Button variant="plain" type="button" className="om-home-link" aria-expanded={expanded} onClick={() => {
            send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'load_more', resource_id: 'opengame-kits', expanded: !expanded });
            setExpanded(!expanded);
          }}>{t(expanded ? 'Show less' : 'View all')}</Button>
        )}
      </header>
      {categories.length > 1 && (
        <div className="om-home-assets-chips" role="group" aria-label={t('3D asset categories')}>
          {['all', ...categories].map(id => (
            <Button key={id} variant="plain" type="button" className="om-home-assets-chip" aria-pressed={category === id} onClick={() => {
              send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'category_select', resource_id: 'opengame-kits', ...slugField('filter_value', id) });
              setCategory(id);
            }}>{id === 'all' ? t('All') : label(id)}</Button>
          ))}
        </div>
      )}
      <ul className="om-home-assets-grid">
        {!assets && Array.from({ length: COLLAPSED }, (_, index) => <li key={index}><Skeleton /></li>)}
        {shown.map((asset, index) => (
          <li key={asset.id}>
            <Button variant="plain" type="button" className="om-home-asset" title={asset.title} onClick={() => open(asset, index + 1)}>
              <img src={asset.thumbnailUrl} alt="" loading="lazy" />
              <span><strong>{asset.title}</strong><small className="om-muted">{label(asset.category)}</small></span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
