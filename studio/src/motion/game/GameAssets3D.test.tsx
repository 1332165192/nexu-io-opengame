// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../../utils/cloudRuntime';
import { GameAssets3D, type GameAsset } from './GameAssets3D';

vi.mock('../reporting', () => ({ send: vi.fn(), slugField: (key: string, value?: string) => (value ? { [key]: value } : {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asset = (category: string, name: string): GameAsset => ({
  id: `opengame-kits:${category}/${name}`, title: `${category} ${name}`, category,
  thumbnailUrl: `/motion-api/model-catalog/kit-preview/${category}/${name}.png`,
});
const assets = [asset('environment', 'castle_gate'), asset('vehicles', 'city_bus'), asset('vehicles', 'cargo_van'), asset('weapons', 'blaster')];

let container: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  container = null;
  setCachedCloudDisklessMode(null);
  vi.unstubAllGlobals();
});

async function mount(load?: () => Promise<GameAsset[]>, onUse = vi.fn(), onRequireSignIn = vi.fn()) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(<I18nProvider><GameAssets3D load={load} onUse={onUse} onRequireSignIn={onRequireSignIn} /></I18nProvider>); });
  await act(async () => { await Promise.resolve(); });
  return { el: container, onUse, onRequireSignIn };
}
const titles = (el: HTMLElement) => [...el.querySelectorAll('.om-game-asset strong')].map(node => node.textContent);
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find(node => node.textContent === text)!;

describe('GameAssets3D', () => {
  it('waits for a hosted session before fetching kit pages or preview images and clears them on sign-out', async () => {
    setCachedCloudDisklessMode(true);
    const fetchPage = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), location.origin);
      expect(url.pathname).toBe('/motion-api/model-catalog/search');
      expect(url.searchParams.get('q')).toBe('opengame-kits');
      expect(url.searchParams.get('dimension')).toBe('3d');
      return url.searchParams.get('cursor') === 'kits/2'
        ? Response.json({ models: [assets[1]] })
        : Response.json({ models: [assets[0]], nextCursor: 'kits/2' });
    });
    vi.stubGlobal('fetch', fetchPage);
    const { el, onRequireSignIn } = await mount();
    expect(fetchPage).not.toHaveBeenCalled();
    await act(async () => setCloudAuthHint('guest'));
    expect(el.querySelector('img')).toBeNull();
    await act(async () => button(el, 'Sign in to continue').click());
    expect(onRequireSignIn).toHaveBeenCalledOnce();
    expect(fetchPage).not.toHaveBeenCalled();

    await act(async () => setCloudAuthHint('authenticated'));
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(titles(el)).toEqual([assets[0].title, assets[1].title]);
    expect(el.querySelector('img')?.getAttribute('src')).toBe(assets[0].thumbnailUrl);

    await act(async () => setCloudAuthHint('guest'));
    expect(el.querySelector('img')).toBeNull();
    expect(titles(el)).toEqual([]);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('lists every prop and filters by category', async () => {
    const { el } = await mount(async () => assets);
    expect(titles(el)).toHaveLength(4);
    await act(async () => { button(el, 'Vehicles').click(); });
    expect(titles(el)).toEqual(['vehicles city_bus', 'vehicles cargo_van']);
  });

  it('hands back a brief that names the prop', async () => {
    const { el, onUse } = await mount(async () => assets);
    await act(async () => { (el.querySelector('.om-game-asset') as HTMLButtonElement).click(); });
    expect(onUse).toHaveBeenCalledWith(expect.stringContaining('opengame-kits:environment/castle_gate'), assets[0]);
  });

  it('offers a retry when the catalog fails', async () => {
    let calls = 0;
    const { el } = await mount(async () => { calls += 1; if (calls === 1) throw new Error('offline'); return assets; });
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => { button(el, 'Retry').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(titles(el)).toHaveLength(4);
  });
});
