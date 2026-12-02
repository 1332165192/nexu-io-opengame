// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeGridColumns,
  extractPinnedVirtualRange,
  packJustifiedGenerationRows,
  resolveGenerationRowHeight,
  useVirtualContainerMetrics,
  useVirtualRows,
} from './useVirtualGridRows';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mountedRoots: Array<{ unmount: () => void; host: HTMLElement }> = [];

afterEach(() => {
  while (mountedRoots.length) {
    const entry = mountedRoots.pop()!;
    act(() => entry.unmount());
    entry.host.remove();
  }
});

describe('computeGridColumns', () => {
  it('matches CSS auto-fill minmax column counts across widths and gaps', () => {
    expect(computeGridColumns(1140, 276, 16)).toBe(3);
    expect(computeGridColumns(1152, 276, 16)).toBe(4);
    expect(computeGridColumns(900, 200, 20)).toBe(4);
    expect(computeGridColumns(220, 276, 16)).toBe(1);
    expect(computeGridColumns(0, 276, 16)).toBe(1);
    expect(computeGridColumns(1200, 200, 20, 2)).toBe(2);
  });
});

describe('packJustifiedGenerationRows', () => {
  it('packs mixed aspect ratios into justified rows and keeps trailing partial row left-aligned', () => {
    const entries = [
      { item: 'a', aspectRatio: 16 / 9 },
      { item: 'b', aspectRatio: 9 / 16 },
      { item: 'c', aspectRatio: 16 / 9 },
      { item: 'd', aspectRatio: 1 },
      { item: 'e', aspectRatio: 16 / 9 },
    ];
    const rows = packJustifiedGenerationRows(entries, 1000, 240, 10);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.flatMap(r => r.items)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(rows[0].isLastRow).toBe(false);
    expect(rows[rows.length - 1].isLastRow).toBe(true);
    for (const row of rows) {
      expect(row.height).toBeGreaterThanOrEqual(60);
      expect(row.height).toBeLessThanOrEqual(360);
    }
  });

  it('resolves modality and density row heights matching assets.css rules', () => {
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'compact', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(160);
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'comfortable', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(240);
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'large', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(360);
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'large', containerWidth: 480, viewportHeight: 900, isFew: false })).toBe(180);
    expect(resolveGenerationRowHeight({ modality: 'video', density: 'comfortable', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(342);
  });
});

describe('extractPinnedVirtualRange', () => {
  it('keeps out-of-viewport pinned row indexes mounted in sorted order', () => {
    const range = { startIndex: 0, endIndex: 4, overscan: 2, count: 40 };
    expect(extractPinnedVirtualRange(range, [25, 2, 99, -1])).toEqual([0, 1, 2, 3, 4, 5, 6, 25]);
  });
});

describe('useVirtualRows', () => {
  it('falls back cleanly when container geometry is zero (Happy DOM default)', () => {
    const items = Array.from({ length: 40 }, (_, i) => `item-${i}`);
    function Harness() {
      const metrics = useVirtualContainerMetrics(true);
      const rows = useVirtualRows({
        metrics,
        rowCount: items.length,
        estimateRowHeight: () => 100,
      });
      return (
        <div ref={metrics.containerRef} data-virtualized={String(rows.virtualized)}>
          {!rows.pending && !rows.virtualized && items.map(id => <div key={id} className="row">{id}</div>)}
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mountedRoots.push({ unmount: () => root.unmount(), host });

    act(() => root.render(<Harness />));
    expect(host.querySelector('[data-virtualized]')?.getAttribute('data-virtualized')).toBe('false');
    expect(host.querySelectorAll('.row').length).toBe(40);
  });

  it('virtualizes rows and preserves pinned rows when scroll container has real geometry', () => {
    const items = Array.from({ length: 60 }, (_, i) => `row-${i}`);

    function Harness() {
      const metrics = useVirtualContainerMetrics(true);
      const rows = useVirtualRows({
        metrics,
        rowCount: items.length,
        estimateRowHeight: () => 200,
        overscan: 2,
        pinnedRowIndexes: [45],
      });
      return (
        <div style={{ overflowY: 'auto', height: 600, width: 1000 }} data-scroll-host>
          <div ref={metrics.containerRef} data-virtualized={String(rows.virtualized)} style={rows.virtualized ? { position: 'relative', height: rows.totalSize } : undefined}>
            {rows.virtualized
              ? rows.virtualItems.map(vr => (
                  <div key={items[vr.index]} className="vrow" data-index={vr.index}>
                    {items[vr.index]}
                  </div>
                ))
              : null}
          </div>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);

    // Provide deterministic geometry on the scroll container and list container.
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return 1000; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 600; } });

    try {
      const root = createRoot(host);
      mountedRoots.push({ unmount: () => root.unmount(), host });
      act(() => root.render(<Harness />));

      const grid = host.querySelector('[data-virtualized]');
      expect(grid?.getAttribute('data-virtualized')).toBe('true');

      const renderedIndexes = Array.from(host.querySelectorAll<HTMLElement>('.vrow')).map(el => Number(el.dataset.index));
      expect(renderedIndexes.length).toBeGreaterThan(0);
      expect(renderedIndexes.length).toBeLessThan(20);
      expect(renderedIndexes).toContain(0);
      expect(renderedIndexes).toContain(45);
    } finally {
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
    }
  });

  it('retains virtualized state when temporarily hidden (0x0 KeepAlive) and updates scrollMargin on preceding sibling resize', () => {
    const items = Array.from({ length: 60 }, (_, i) => `row-${i}`);
    const observed = new Set<Element>();
    const resizeCallbacks = new Set<() => void>();
    const origRO = globalThis.ResizeObserver;

    class MockResizeObserver {
      private trigger: () => void;
      constructor(cb: ResizeObserverCallback) {
        this.trigger = () => cb([], this as unknown as ResizeObserver);
        resizeCallbacks.add(this.trigger);
      }
      observe(el: Element) { observed.add(el); }
      unobserve(el: Element) { observed.delete(el); }
      disconnect() { resizeCallbacks.delete(this.trigger); }
    }
    const emitAllResizes = () => {
      for (const trigger of [...resizeCallbacks]) trigger();
    };
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    let visible = true;
    let listTop = 100;
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return visible ? 1000 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return visible ? 600 : 0; } });

    function Harness() {
      const metrics = useVirtualContainerMetrics(true);
      const rows = useVirtualRows({
        metrics,
        rowCount: items.length,
        estimateRowHeight: () => 200,
        overscan: 1,
      });
      return (
        <div style={{ overflowY: 'auto', height: 600, width: 1000 }} data-scroller>
          <div data-header-sibling />
          <div>
            <div ref={metrics.containerRef} data-virtualized={String(rows.virtualized)} data-scroll-margin={String(rows.scrollMargin)}>
              {rows.virtualized ? rows.virtualItems.map(vr => <div key={vr.index} className="vrow" />) : null}
            </div>
          </div>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const origBCR = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockBCR() {
      if (this.hasAttribute('data-virtualized')) {
        return { top: listTop, left: 0, right: 1000, bottom: listTop + 600, width: 1000, height: 600, x: 0, y: listTop, toJSON() {} };
      }
      return { top: 0, left: 0, right: 1000, bottom: 600, width: 1000, height: 600, x: 0, y: 0, toJSON() {} };
    };

    try {
      const root = createRoot(host);
      mountedRoots.push({ unmount: () => root.unmount(), host });
      act(() => root.render(<Harness />));

      const grid = host.querySelector<HTMLElement>('[data-virtualized]')!;
      const headerSibling = host.querySelector<HTMLElement>('[data-header-sibling]')!;
      expect(grid.dataset.virtualized).toBe('true');
      expect(grid.dataset.scrollMargin).toBe('100');
      expect(observed.has(headerSibling)).toBe(true);

      // Preceding sibling expands by 180px: ResizeObserver refreshes scrollMargin.
      listTop = 280;
      act(() => emitAllResizes());
      expect(grid.dataset.scrollMargin).toBe('280');

      // Container temporarily hidden (KeepAlive display: none -> 0x0): stays virtualized.
      visible = false;
      act(() => emitAllResizes());
      expect(grid.dataset.virtualized).toBe('true');
      expect(host.querySelectorAll('.vrow').length).toBeLessThan(20);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origBCR;
      globalThis.ResizeObserver = origRO;
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
    }
  });
});
