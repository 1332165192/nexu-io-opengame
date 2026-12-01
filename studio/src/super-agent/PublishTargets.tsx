import { brand, designSystemAsset, platformIcons } from '../../../packages/design-system/index.js';
import { Button } from 'open-design-ui/button';
import { useRef, useState } from 'react';
import { Popover } from '../components/ui/Popover';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { isAutoPublishTarget, type GameAutoPublishTarget } from './gamePublish/autoPublishTarget';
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

const platforms = storeTargets();
const networks = adTargets();
const featuredKeys = ['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu'];
const featured = platforms.filter(target => featuredKeys.includes(target.key));
/** With a picker, OpenDesign (the only fully automatic target) leads the strip. */
const pickerFeatured = platforms.filter(target => target.key === 'opendesign' || featuredKeys.includes(target.key));

function TargetMark({ target }: { target: Target }) {
  return target.src
    ? <img className="om-game-target-icon" src={target.src} alt="" draggable={false} />
    : <span className="om-game-target-badge" aria-hidden="true">{target.badge}</span>;
}

/**
 * The publish-and-earn strip under the Game Studio hero. With `onSelect` it is also the Agent's publish
 * parameter: nothing is picked by default, clicking a mark picks that platform (one at a time) and clicking it
 * again clears it. The picked platform is where the finished game is published (see autoPublishTarget.ts).
 */
export function PublishTargets({ selected = null, onSelect }: {
  selected?: GameAutoPublishTarget | null;
  onSelect?: (next: GameAutoPublishTarget | null) => void;
} = {}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const displayName = (target: Target) => target.translate ? t(target.name) : target.name;
  const picking = Boolean(onSelect);
  const pick = (key: string) => {
    if (!onSelect || !isAutoPublishTarget(key)) return;
    onSelect(selected === key ? null : key);
  };
  const selectedTarget = selected ? platforms.find(target => target.key === selected) : undefined;
  // A platform picked from "View all" that is not on the strip still shows on it while picked.
  const strip = picking
    ? (selectedTarget && !pickerFeatured.includes(selectedTarget) ? [...pickerFeatured, selectedTarget] : pickerFeatured)
    : featured;

  const changeOpen = (next: boolean, details?: { reason?: string }) => {
    if (details?.reason === 'trigger-press') {
      pinned.current = !pinned.current;
      setOpen(pinned.current);
      return;
    }
    if (!next && pinned.current && details?.reason === 'trigger-hover') return;
    if (!next) pinned.current = false;
    setOpen(next);
  };

  return (
    <div className="om-game-targets" data-picking={picking || undefined} data-selected={selected ?? undefined}>
      <span>{picking ? t('Auto-publish to') : t('Publish to')}</span>
      <ul className="om-game-targets-featured" aria-label={t('Platforms')}>
        {strip.map(target => {
          const active = selected === target.key;
          return (
            <li key={target.key}>
              <Tooltip
                label={picking
                  ? t(active ? 'Publishing to {platform} when done · click to cancel' : 'Publish to {platform} when the game is done', { platform: displayName(target) })
                  : displayName(target)}
                side="top"
                delay={0}
              >
                {picking ? (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-game-target-pick"
                    aria-pressed={active}
                    aria-label={displayName(target)}
                    data-active={active || undefined}
                    onClick={() => pick(target.key)}
                  >
                    <TargetMark target={target} />
                  </Button>
                ) : (
                  <span role="img" aria-label={displayName(target)}>
                    <TargetMark target={target} />
                  </span>
                )}
              </Tooltip>
            </li>
          );
        })}
      </ul>
      {selectedTarget && <span className="om-game-targets-picked">{displayName(selectedTarget)}</span>}
      <Popover
        open={open}
        onOpenChange={changeOpen}
        openOnHover
        initialFocus={false}
        aria-label={t('Platforms')}
        trigger={<Button variant="plain" type="button" className="om-game-targets-all">{t('View all')}</Button>}
      >
        <div className="om-game-targets-directory">
          {[
            { title: t('Platforms'), entries: platforms, pickable: picking },
            { title: t('Ad networks'), entries: networks, pickable: false },
          ].map(({ title, entries, pickable }) => (
            <section key={title}>
              <h3>{title}</h3>
              <ul aria-label={title}>
                {entries.map(target => (
                  <li key={target.key}>
                    {pickable ? (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-game-targets-option"
                        aria-pressed={selected === target.key}
                        data-active={selected === target.key || undefined}
                        onClick={() => { pick(target.key); pinned.current = false; setOpen(false); }}
                      >
                        <TargetMark target={target} />
                        <span>{displayName(target)}</span>
                      </Button>
                    ) : (
                      <>
                        <TargetMark target={target} />
                        <span>{displayName(target)}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Popover>
    </div>
  );
}
