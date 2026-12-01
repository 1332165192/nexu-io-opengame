import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';

export function ExploreGridPreview({ cards, className, fullRows = 1, onViewAll }: {
  cards: ReactNode[];
  className?: string;
  fullRows?: 1 | 2;
  onViewAll: (trigger: HTMLButtonElement) => void;
}) {
  const { t } = useI18n();
  const grid = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(3);
  useLayoutEffect(() => {
    const preview = grid.current!;
    function measure() {
      const count = Number(getComputedStyle(preview).getPropertyValue('--feed-columns'));
      if (count > 0) setColumns(count);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(preview);
    measure();
    return () => observer.disconnect();
  }, []);

  const visibleCount = columns * fullRows;
  const teaser = cards.slice(visibleCount, visibleCount + columns);
  return <div className={className ? 'om-explore-grid-preview ' + className : 'om-explore-grid-preview'} data-full-rows={fullRows} ref={grid}>
    {cards.length > 0 && <div className="om-feed-group">{cards.slice(0, visibleCount)}</div>}
    <div className="om-explore-grid-tail">
      {teaser.length > 0 && <div className="om-feed-group om-explore-grid-teaser" inert>{teaser}</div>}
      <Button type="button" variant="plain" className="om-nav-item om-explore-grid-action"
        onClick={event => onViewAll(event.currentTarget)}>
        {t('View all')}<RemixIcon name="arrow-right-s-line" size={20} />
      </Button>
    </div>
  </div>;
}
