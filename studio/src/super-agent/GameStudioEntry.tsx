import { useLayoutEffect, useRef, useState } from 'react';

type EntryGrid = {
  columns: number;
  rows: number;
  tileSize: number;
  delays: number[];
};

export function GameStudioEntry() {
  const layerRef = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState<EntryGrid | null>(null);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const { clientWidth: width, clientHeight: height } = layer;
    if (!width || !height) return;

    const tileSize = Math.ceil(Math.max(48, width / 15, height / 9));
    const columns = Math.ceil(width / tileSize);
    const rows = Math.ceil(height / tileSize);
    const centerDistance = columns % 2 && rows % 2 ? 0 : 0.5;
    const delays = Array.from({ length: columns * rows }, (_, index) => {
      const x = index % columns - (columns - 1) / 2;
      const y = Math.floor(index / columns) - (rows - 1) / 2;
      const distance = Math.max(Math.abs(x), Math.abs(y)) - centerDistance;
      return distance === 0 ? 0 : Math.round(distance * 42) + (index * 7) % 19;
    });
    setGrid({ columns, rows, tileSize, delays });
  }, []);

  const lastTile = grid ? grid.delays.indexOf(Math.max(...grid.delays)) : -1;

  return (
    <div
      className="om-sa-game-entry"
      ref={layerRef}
      aria-hidden="true"
      style={grid ? {
        gridTemplateColumns: `repeat(${grid.columns}, ${grid.tileSize}px)`,
        gridTemplateRows: `repeat(${grid.rows}, ${grid.tileSize}px)`,
      } : undefined}
    >
      {grid?.delays.map((delay, index) => (
        <span
          key={index}
          style={{ animationDelay: `${delay}ms` }}
          onAnimationEnd={index === lastTile ? () => setGrid(null) : undefined}
        />
      ))}
    </div>
  );
}
