import { brand, designSystemAsset, platformIcons } from '../../../packages/design-system/index.js';
import { Button } from 'open-design-ui/button';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform } from './gamePublish/platforms';
import { PLAYABLE_NETWORKS } from './gamePublish/playableNetworks';
import './publishTargets.css';

/** One mark in the tray: design-system artwork when bundled, otherwise the same text badge the Publish panel shows. */
interface Target { key: string; name: string; translate: boolean; src?: string; badge: string }

/**
 * Where a finished game can be published, read from the Publish wizard's own lists so the tray never claims a
 * platform it cannot reach. Platforms sharing a mark (Douyin Mini Game and Douyin Interactive Space) show once.
 */
function storeTargets(): Target[] {
  const seen = new Set<string>();
  const targets: Target[] = [{ key: 'opendesign', name: brand.website.name, translate: false, src: designSystemAsset(brand.loadingMark), badge: 'OD' }];
  for (const id of ENABLED_PUBLISH_PLATFORMS) {
    const platform = gamePublishPlatform(id);
    if (!platform) continue;
    const mark = platform.icon ?? platform.badge;
    if (seen.has(mark)) continue;
    seen.add(mark);
    targets.push({ key: id, name: platform.name, translate: true, src: platform.icon && designSystemAsset(platformIcons[platform.icon]), badge: platform.badge });
  }
  return targets;
}

/** MRAID is a format several networks accept, not a network of its own. */
const adTargets = (): Target[] => PLAYABLE_NETWORKS.filter(network => network.id !== 'mraid').map(network => ({
  key: network.id, name: network.short ?? network.name, translate: false, src: network.icon && designSystemAsset(platformIcons[network.icon]), badge: network.badge,
}));

const MARK = 32;
const GAP = 10;

/** How many marks fit in `width` px when each takes MARK plus GAP before it. */
const fit = (width: number) => Math.max(0, Math.floor((width + GAP) / (MARK + GAP)));

/**
 * One line of marks: publish platforms, then ad networks. When the line is too narrow, the marks that do not fit are
 * replaced by a "+N" mark whose tooltip lists them (ad networks drop first). Each name shows above its mark on hover
 * and is the mark's accessible name.
 */
export function PublishTargets() {
  const { t } = useI18n();
  const stores = useMemo(storeTargets, []);
  const ads = useMemo(adTargets, []);
  const root = useRef<HTMLDivElement>(null);
  const storeLabel = useRef<HTMLSpanElement>(null);
  const adLabel = useRef<HTMLSpanElement>(null);
  // Content width and both label widths, measured after layout. The labels stay mounted (the ad label only becomes
  // invisible), so a language change resizes them and the observer recomputes.
  const [size, setSize] = useState({ width: Infinity, store: 0, ads: 0 });

  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const measure = () => {
      const style = getComputedStyle(node);
      setSize({
        width: node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        store: storeLabel.current?.offsetWidth ?? 0,
        ads: adLabel.current?.offsetWidth ?? 0,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const target of [node, storeLabel.current, adLabel.current]) if (target) observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const total = stores.length + ads.length;
  const both = fit(size.width - size.store - GAP - size.ads - 2 * GAP);
  let shownStores = stores;
  let shownAds = ads;
  if (both < total) {
    if (both - 1 > stores.length) shownAds = ads.slice(0, both - 1 - stores.length);
    else {
      shownAds = [];
      const storesOnly = fit(size.width - size.store - GAP);
      if (storesOnly - 1 < stores.length) shownStores = stores.slice(0, Math.max(0, storesOnly - 1));
    }
  }
  const hidden = [...stores.slice(shownStores.length), ...ads.slice(shownAds.length)];

  const name = (target: Target) => target.translate ? t(target.name) : target.name;
  const glyph = (target: Target) => target.src
    ? <img src={target.src} alt="" draggable={false} />
    : <span className="om-game-target-badge" aria-hidden="true">{target.badge}</span>;
  const mark = (target: Target) => <li key={target.key} className="om-game-target"><Tooltip label={name(target)} side="top"><span className="om-game-target-mark" role="img" aria-label={name(target)}>
    {glyph(target)}
  </span></Tooltip></li>;
  // The rest, shown above the "+N" mark with their marks and names.
  const rest = <span className="om-game-targets-rest">{hidden.map(target => <span key={target.key} className="om-game-target">{glyph(target)}{name(target)}</span>)}</span>;
  const more = hidden.length > 0 && <li className="om-game-target"><Tooltip label={t('More platforms')} preview={rest} side="top"><Button variant="plain" type="button" className="om-game-target-mark om-game-target-more" aria-label={`${t('More platforms')}: ${hidden.map(name).join(', ')}`}>+{hidden.length}</Button></Tooltip></li>;

  return <div ref={root} className="om-game-targets">
    <span ref={storeLabel} className="om-game-targets-label">{t('Publish and earn on')}</span>
    <ul aria-label={t('Publish and earn on')}>{shownStores.map(mark)}{!shownAds.length && more}</ul>
    <span ref={adLabel} className="om-game-targets-label om-game-targets-label--ads" data-off={!shownAds.length || undefined} aria-hidden={!shownAds.length || undefined}>{t('Playable ads')}</span>
    {shownAds.length > 0 && <ul aria-label={t('Playable ads')}>{shownAds.map(mark)}{more}</ul>}
  </div>;
}
