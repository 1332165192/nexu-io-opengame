// Reports each Community item once per list while the component is mounted, when at least half of it has been on screen.
// Cards opt in with `data-impression-id` and `data-impression-position`.
import { useEffect, useRef } from 'react';
import type { CommunityFeedItem } from './gameCommunityFeedData';
import { reportCommunityImpression, type CommunityList } from './gameTracking';

export function useCommunityImpressions<T extends HTMLElement>(list: CommunityList, items: readonly CommunityFeedItem[]) {
  const rootRef = useRef<T | null>(null);
  const reported = useRef(new Set<string>());
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const byId = new Map(items.map(item => [item.id, item]));
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const node = entry.target as HTMLElement;
        const id = node.dataset.impressionId ?? '';
        const item = byId.get(id);
        if (!item || reported.current.has(id)) continue;
        reported.current.add(id);
        reportCommunityImpression(item, Number(node.dataset.impressionPosition) || 0, list);
        observer.unobserve(node);
      }
    }, { threshold: 0.5 });
    root.querySelectorAll<HTMLElement>('[data-impression-id]').forEach(node => {
      if (!reported.current.has(node.dataset.impressionId ?? '')) observer.observe(node);
    });
    return () => observer.disconnect();
  }, [list, items]);
  return rootRef;
}
