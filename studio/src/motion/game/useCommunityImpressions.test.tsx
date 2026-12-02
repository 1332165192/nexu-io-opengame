// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { CommunityFeedItem } from './gameCommunityFeedData';

const reported: { id: string; position: number; list: string }[] = [];
vi.mock('./gameTracking', () => ({
  reportCommunityImpression: (item: { id: string }, position: number, list: string) => reported.push({ id: item.id, position, list }),
}));
const { useCommunityImpressions } = await import('./useCommunityImpressions');

// A controllable IntersectionObserver: tests decide what share of each card is visible.
const observers: { callback: IntersectionObserverCallback; targets: Set<Element> }[] = [];
class FakeObserver {
  targets = new Set<Element>();
  constructor(public callback: IntersectionObserverCallback) { observers.push(this); }
  observe(node: Element) { this.targets.add(node); }
  unobserve(node: Element) { this.targets.delete(node); }
  disconnect() { this.targets.clear(); }
}
vi.stubGlobal('IntersectionObserver', FakeObserver);
const show = (id: string, ratio: number) => {
  for (const observer of observers) for (const target of observer.targets) {
    if ((target as HTMLElement).dataset.impressionId !== id) continue;
    observer.callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
  }
};

const items = ['a', 'b'].map(id => ({ id }) as CommunityFeedItem);
function List({ visible }: { visible: boolean }) {
  const ref = useCommunityImpressions<HTMLUListElement>('feed', items);
  return visible ? <ul ref={ref}>{items.map((item, index) => <li key={item.id} data-impression-id={item.id} data-impression-position={index + 1} />)}</ul> : null;
}
let setVisible: (value: boolean) => void = () => {};
function Host() {
  const [visible, set] = useState(false);
  setVisible = set;
  return <List visible={visible} />;
}

afterEach(() => { reported.length = 0; observers.length = 0; });

it('counts a card once it is half visible, once per list, including a list that mounts after the first render', () => {
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Host />));
  expect(observers).toHaveLength(0);
  act(() => setVisible(true));
  show('a', 0.1);
  expect(reported).toEqual([]);
  show('a', 0.6);
  show('a', 0.9);
  show('b', 0.5);
  expect(reported).toEqual([{ id: 'a', position: 1, list: 'feed' }, { id: 'b', position: 2, list: 'feed' }]);
  act(() => root.unmount());
});

function Shared({ ids, shared, scope }: { ids: string[]; shared?: Set<string>; scope?: string }) {
  const list = ids.map(id => ({ id }) as CommunityFeedItem);
  const ref = useCommunityImpressions<HTMLUListElement>('related', list, { shared, scope });
  return <ul ref={ref}>{list.map((item, index) => <li key={item.id} data-impression-id={item.id} data-impression-position={index + 1} />)}</ul>;
}

it('counts an item once across mounts that share a record, and again under another sort', () => {
  const shared = new Set<string>();
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Shared key="post-a" ids={['c']} shared={shared} />));
  show('c', 1);
  act(() => root.render(<Shared key="post-b" ids={['c']} shared={shared} />));
  show('c', 1);
  expect(reported.map(row => row.id)).toEqual(['c']);
  act(() => root.render(<Shared key="post-b" ids={['c']} shared={shared} scope="latest" />));
  show('c', 1);
  expect(reported.map(row => row.id)).toEqual(['c', 'c']);
  act(() => root.unmount());
});
