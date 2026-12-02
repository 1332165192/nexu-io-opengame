// Reports each Community item once per list while the component is mounted, when at least half of it has been on screen.
// Cards opt in with `data-impression-id` and `data-impression-position`. The returned ref is a callback ref, so a list
// that mounts later (for example after returning from a post's detail) is observed as soon as it appears.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommunityFeedItem } from './gameCommunityFeedData';
import { reportCommunityImpression, type CommunityList } from './gameTracking';

const VISIBLE_SHARE = 0.5;

/**
 * `scope` separates orders of the same list (an item seen under Recommended is counted again under Latest). `shared` lets
 * several mounts of one list (the related posts of each opened post) count an item once per Community visit.
 */
export function useCommunityImpressions<T extends HTMLElement>(list: CommunityList, items: readonly CommunityFeedItem[],
  options: { scope?: string; shared?: Set<string> } = {}) {
  const [root, setRoot] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setRoot(node), []);
  const own = useRef(new Set<string>());
  const reported = options.shared ?? own.current;
  const scope = options.scope ?? '';
  const key = (id: string) => `${scope}:${id}`;
  useEffect(() => {
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const byId = new Map(items.map(item => [item.id, item]));
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        // The first callback fires for every observed card, visible or not, so the share is checked here too.
        if (!entry.isIntersecting || entry.intersectionRatio < VISIBLE_SHARE) continue;
        const node = entry.target as HTMLElement;
        const id = node.dataset.impressionId ?? '';
        const item = byId.get(id);
        if (!item || reported.has(key(id))) continue;
        reported.add(key(id));
        reportCommunityImpression(item, Number(node.dataset.impressionPosition) || 0, list);
        observer.unobserve(node);
      }
    }, { threshold: VISIBLE_SHARE });
    root.querySelectorAll<HTMLElement>('[data-impression-id]').forEach(node => {
      if (!reported.has(key(node.dataset.impressionId ?? ''))) observer.observe(node);
    });
    return () => observer.disconnect();
  }, [root, list, items, scope, reported]);
  return ref;
}
