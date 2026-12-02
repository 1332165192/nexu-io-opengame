import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
  type VirtualItem,
} from '@tanstack/react-virtual';
import { findScrollContainer } from '../utils/scrollActivity';

export const DEFAULT_VIRTUALIZE_THRESHOLD = 16;

export type VirtualListPhase = 'pending' | 'virtual' | 'fallback';

export interface VirtualContainerMetrics {
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly scrollElement: HTMLElement | null;
  readonly containerWidth: number;
  readonly viewportHeight: number;
  readonly scrollMargin: number;
  readonly phase: VirtualListPhase;
}

export interface JustifiedRowItem<T> {
  readonly item: T;
  readonly aspectRatio: number;
}

export interface JustifiedRow<T> {
  readonly items: readonly T[];
  readonly height: number;
  readonly isLastRow: boolean;
}

/** Computes responsive column count matching CSS `repeat(auto-fill, minmax(minColumnWidth, 1fr))`. */
export function computeGridColumns(
  containerWidth: number,
  minColumnWidth: number,
  gap: number,
  forceColumns?: number,
): number {
  if (forceColumns !== undefined && forceColumns >= 1) {
    return Math.floor(forceColumns);
  }
  if (containerWidth <= 0 || !Number.isFinite(minColumnWidth) || minColumnWidth <= 0) {
    return 1;
  }
  const safeGap = Math.max(0, gap);
  return Math.max(1, Math.floor((containerWidth + safeGap) / (minColumnWidth + safeGap)));
}

/** Mirrors `.om-gen-history` CSS custom property `--gen-row-h` for justified row packing. */
export function resolveGenerationRowHeight({
  modality,
  density,
  containerWidth,
  viewportHeight,
  isFew,
}: {
  modality: 'image' | 'video';
  density: 'compact' | 'comfortable' | 'large';
  containerWidth: number;
  viewportHeight: number;
  isFew: boolean;
}): number {
  if (containerWidth > 0 && containerWidth <= 520) {
    return 180;
  }
  const vh = viewportHeight > 0 ? viewportHeight : 900;
  if (isFew && density !== 'compact') {
    return Math.round(Math.min(vh * 0.62, 640));
  }
  if (modality === 'video') {
    if (density === 'compact') return 180;
    if (density === 'large') return Math.round(Math.min(520, Math.max(300, vh * 0.5)));
    return Math.round(Math.min(400, Math.max(220, vh * 0.38)));
  }
  if (density === 'compact') return 160;
  if (density === 'large') return 360;
  return 240;
}

/**
 * Packs aspect-ratio-sized media cards into equal-height justified rows matching
 * `.om-gen-flow`'s flex-wrap geometry so each row can be virtualized independently.
 */
export function packJustifiedGenerationRows<T>(
  entries: readonly JustifiedRowItem<T>[],
  containerWidth: number,
  targetRowHeight: number,
  gap: number,
): JustifiedRow<T>[] {
  if (entries.length === 0) return [];
  const safeWidth = Math.max(1, containerWidth);
  const safeRowHeight = Math.max(60, targetRowHeight);
  const safeGap = Math.max(0, gap);

  const rows: JustifiedRow<T>[] = [];
  let current: JustifiedRowItem<T>[] = [];
  let currentNaturalWidth = 0;

  const flush = (isLastRow: boolean) => {
    if (current.length === 0) return;
    const sumAr = current.reduce((total, entry) => total + entry.aspectRatio, 0);
    const availableWidth = Math.max(1, safeWidth - safeGap * (current.length - 1));
    const exactHeight = availableWidth / Math.max(0.1, sumAr);
    const height = isLastRow
      ? Math.round(Math.min(safeRowHeight, exactHeight))
      : Math.round(Math.min(safeRowHeight * 1.5, exactHeight));
    rows.push({
      items: current.map(entry => entry.item),
      height: Math.max(60, height),
      isLastRow,
    });
    current = [];
    currentNaturalWidth = 0;
  };

  for (const entry of entries) {
    const ar = Number.isFinite(entry.aspectRatio) && entry.aspectRatio > 0
      ? Math.min(3, Math.max(0.35, entry.aspectRatio))
      : 1;
    const normalized: JustifiedRowItem<T> = { item: entry.item, aspectRatio: ar };
    const itemWidth = safeRowHeight * ar;
    const nextWidth = current.length === 0
      ? itemWidth
      : currentNaturalWidth + safeGap + itemWidth;

    if (current.length > 0 && nextWidth > safeWidth) {
      flush(false);
    }
    current.push(normalized);
    currentNaturalWidth = current.length === 1 ? itemWidth : currentNaturalWidth + safeGap + itemWidth;
  }

  flush(true);
  return rows;
}

/** Preserves pinned row indexes (focused, active, open menu/popover) inside the virtual range. */
export function extractPinnedVirtualRange(
  range: Range,
  pinnedRowIndexes: readonly number[],
): number[] {
  const base = defaultRangeExtractor(range);
  if (pinnedRowIndexes.length === 0) return base;
  const merged = new Set(base);
  for (const index of pinnedRowIndexes) {
    if (index >= 0 && index < range.count) {
      merged.add(index);
    }
  }
  return merged.size === base.length
    ? base
    : [...merged].sort((left, right) => left - right);
}

function computeScrollMargin(listEl: HTMLElement, scrollEl: HTMLElement): number {
  const listRect = listEl.getBoundingClientRect();
  if (scrollEl === document.documentElement || scrollEl === document.body) {
    return Math.max(0, Math.round(listRect.top + window.scrollY));
  }
  const scrollRect = scrollEl.getBoundingClientRect();
  return Math.max(0, Math.round(listRect.top - scrollRect.top + scrollEl.scrollTop));
}

/**
 * Observes a list container's width, nearest vertical scroll container, viewport height,
 * and relative `scrollMargin`. Transitions synchronously before first paint in browsers
 * and falls back cleanly when layout geometry is zero (such as unit-test DOMs).
 */
export function useVirtualContainerMetrics(enabled: boolean): VirtualContainerMetrics {
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const [state, setState] = useState<{
    scrollElement: HTMLElement | null;
    containerWidth: number;
    viewportHeight: number;
    scrollMargin: number;
    measuredForNode: HTMLDivElement | null;
  }>({
    scrollElement: null,
    containerWidth: 0,
    viewportHeight: 0,
    scrollMargin: 0,
    measuredForNode: null,
  });

  const containerRef = useCallback((node: HTMLDivElement | null) => {
    setListEl(prev => (prev === node ? prev : node));
  }, []);

  useLayoutEffect(() => {
    if (!enabled || !listEl) return;

    const measure = () => {
      const scrollEl = findScrollContainer(listEl);
      const containerWidth = Math.round(listEl.clientWidth);
      const viewportHeight = scrollEl ? Math.round(scrollEl.clientHeight) : 0;
      const scrollMargin = scrollEl ? computeScrollMargin(listEl, scrollEl) : 0;

      setState(prev => {
        // Keep the last valid geometry when a previously measured container is temporarily
        // hidden (`display: none`, such as a KeepAlive background route or mobile tab switch),
        // so hidden routes do not fall back to mounting the entire unvirtualized list.
        if (
          prev.measuredForNode === listEl
          && prev.containerWidth > 0
          && prev.viewportHeight > 0
          && containerWidth === 0
          && viewportHeight === 0
        ) {
          return prev;
        }
        if (
          prev.measuredForNode === listEl
          && prev.scrollElement === scrollEl
          && prev.containerWidth === containerWidth
          && prev.viewportHeight === viewportHeight
          && prev.scrollMargin === scrollMargin
        ) {
          return prev;
        }
        return {
          scrollElement: scrollEl,
          containerWidth,
          viewportHeight,
          scrollMargin,
          measuredForNode: listEl,
        };
      });
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    const scrollEl = findScrollContainer(listEl);
    // Observe the list, its scroll ancestor, intermediate wrappers, and preceding siblings
    // inside the scroll container so height shifts above the list update `scrollMargin`.
    let current: HTMLElement | null = listEl;
    while (current && current !== scrollEl) {
      observer.observe(current);
      let sibling = current.previousElementSibling;
      while (sibling) {
        observer.observe(sibling);
        sibling = sibling.previousElementSibling;
      }
      current = current.parentElement;
    }
    if (scrollEl) observer.observe(scrollEl);
    return () => observer.disconnect();
  }, [enabled, listEl]);

  if (!enabled) {
    return {
      containerRef,
      scrollElement: null,
      containerWidth: state.containerWidth,
      viewportHeight: state.viewportHeight,
      scrollMargin: state.scrollMargin,
      phase: 'fallback',
    };
  }

  if (!listEl || state.measuredForNode !== listEl) {
    return {
      containerRef,
      scrollElement: null,
      containerWidth: 0,
      viewportHeight: 0,
      scrollMargin: 0,
      phase: 'pending',
    };
  }

  const canVirtualize = Boolean(
    state.scrollElement && state.containerWidth > 0 && state.viewportHeight > 0,
  );

  return {
    containerRef,
    scrollElement: state.scrollElement,
    containerWidth: state.containerWidth,
    viewportHeight: state.viewportHeight,
    scrollMargin: state.scrollMargin,
    phase: canVirtualize ? 'virtual' : 'fallback',
  };
}

export interface UseVirtualRowsOptions {
  metrics: VirtualContainerMetrics;
  rowCount: number;
  estimateRowHeight: (rowIndex: number) => number;
  getRowKey?: (rowIndex: number) => string | number;
  gap?: number;
  overscan?: number;
  pinnedRowIndexes?: readonly number[];
  /** Change this key when row geometry inputs (columns, density, modality) change. */
  measureKey?: string | number;
}

export interface UseVirtualRowsResult {
  readonly virtualized: boolean;
  readonly pending: boolean;
  readonly virtualItems: readonly VirtualItem[];
  readonly totalSize: number;
  readonly scrollMargin: number;
  readonly measureElement: (node: HTMLElement | null) => void;
  readonly scrollToIndex: (
    index: number,
    options?: { align?: 'auto' | 'start' | 'center' | 'end'; behavior?: 'auto' | 'smooth' },
  ) => void;
}

const EMPTY_PINNED: readonly number[] = [];

export function useVirtualRows({
  metrics,
  rowCount,
  estimateRowHeight,
  getRowKey,
  gap = 0,
  overscan = 3,
  pinnedRowIndexes = EMPTY_PINNED,
  measureKey,
}: UseVirtualRowsOptions): UseVirtualRowsResult {
  const virtualized = metrics.phase === 'virtual' && rowCount > 0;
  const scrollElementRef = useRef<HTMLElement | null>(null);
  scrollElementRef.current = metrics.scrollElement;

  const rangeExtractor = useCallback(
    (range: Range) => extractPinnedVirtualRange(range, pinnedRowIndexes),
    [pinnedRowIndexes],
  );

  const initialRect = useMemo(
    () => (
      metrics.containerWidth > 0 && metrics.viewportHeight > 0
        ? { width: metrics.containerWidth, height: metrics.viewportHeight }
        : undefined
    ),
    [metrics.containerWidth, metrics.viewportHeight],
  );

  const initialOffset = useCallback(() => scrollElementRef.current?.scrollTop ?? 0, []);

  const virtualizer = useVirtualizer({
    enabled: virtualized,
    useFlushSync: false,
    count: virtualized ? rowCount : 0,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: estimateRowHeight,
    getItemKey: getRowKey,
    gap,
    overscan,
    scrollMargin: metrics.scrollMargin,
    initialRect,
    initialOffset,
    rangeExtractor,
  });

  const prevMeasureSigRef = useRef<string | null>(null);
  const measureSig = `${measureKey ?? ''}|${metrics.containerWidth}`;

  useLayoutEffect(() => {
    if (!virtualized) {
      prevMeasureSigRef.current = null;
      return;
    }
    const prev = prevMeasureSigRef.current;
    prevMeasureSigRef.current = measureSig;
    if (prev === null || prev === measureSig) return;
    virtualizer.measure();
    for (const node of virtualizer.elementsCache.values()) {
      if (node.isConnected) {
        virtualizer.measureElement(node);
      }
    }
  }, [virtualized, measureSig, virtualizer]);

  const scrollToIndex = useCallback(
    (
      index: number,
      options?: { align?: 'auto' | 'start' | 'center' | 'end'; behavior?: 'auto' | 'smooth' },
    ) => {
      if (!virtualized || index < 0 || index >= rowCount) return;
      virtualizer.scrollToIndex(index, options);
    },
    [virtualized, rowCount, virtualizer],
  );

  return {
    virtualized,
    pending: metrics.phase === 'pending',
    virtualItems: virtualized ? virtualizer.getVirtualItems() : [],
    totalSize: virtualized ? virtualizer.getTotalSize() : 0,
    scrollMargin: metrics.scrollMargin,
    measureElement: virtualizer.measureElement,
    scrollToIndex,
  };
}
