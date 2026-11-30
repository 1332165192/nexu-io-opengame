import type { ReactNode } from 'react';
import { RemixIcon } from '../icons/RemixIcons';

export function MediaMenuDisclosure({ title, children }: { title: string; children: ReactNode }) {
  return <details className="om-media-menu-disclosure">
    <summary className="om-nav-item">{title}<RemixIcon name="arrow-down-s-line" size={15} /></summary>
    {children}
  </details>;
}
