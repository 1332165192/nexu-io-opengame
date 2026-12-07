// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { HomeAssets3D, type HomeAsset } from './HomeAssets3D';

const handoff = vi.hoisted(() => vi.fn());
vi.mock('./superAgentHandoff', () => ({ queueSuperAgentHandoff: handoff }));
vi.mock('./reporting', () => ({ send: vi.fn(), slugField: (key: string, value?: string) => (value ? { [key]: value } : {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asset = (category: string, name: string): HomeAsset => ({
  id: `opengame-kits:${category}/${name}`, title: `${category} ${name}`, category,
  thumbnailUrl: `/motion-api/model-catalog/kit-preview/${category}/${name}.png`,
});
const assets = [
  ...Array.from({ length: 9 }, (_, i) => asset('environment', `prop_${i}`)),
  asset('vehicles', 'city_bus'), asset('vehicles', 'cargo_van'), asset('weapons', 'blaster'),
];

let container: HTMLDivElement | null = null;
afterEach(() => { container?.remove(); container = null; handoff.mockReset(); });

async function mount(load: () => Promise<HomeAsset[]>, onOpenAgent = vi.fn()) {
  container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<I18nProvider><HomeAssets3D load={load} onOpenAgent={onOpenAgent} /></I18nProvider>); });
  await act(async () => { await Promise.resolve(); });
  return { el: container, onOpenAgent };
}
const titles = (el: HTMLElement) => [...el.querySelectorAll('.om-home-asset strong')].map(node => node.textContent);
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find(node => node.textContent === text)!;

describe('HomeAssets3D', () => {
  it('shows two rows, unfolds the rest and filters by category', async () => {
    const { el } = await mount(async () => assets);
    expect(titles(el)).toHaveLength(10);
    await act(async () => { button(el, 'View all').click(); });
    expect(titles(el)).toHaveLength(12);
    await act(async () => { button(el, 'Vehicles').click(); });
    expect(titles(el)).toEqual(['vehicles city_bus', 'vehicles cargo_van']);
  });

  it('opens a new game chat with the prop named, without sending it', async () => {
    const { el, onOpenAgent } = await mount(async () => assets);
    await act(async () => { (el.querySelector('.om-home-asset') as HTMLButtonElement).click(); });
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({ mode: 'game', newChat: true, autoSend: false, prompt: expect.stringContaining('opengame-kits:environment/prop_0') }));
    expect(onOpenAgent).toHaveBeenCalledOnce();
  });

  it('stays out of the way when the catalog fails or is empty', async () => {
    expect((await mount(async () => { throw new Error('offline'); })).el.querySelector('.om-home-assets')).toBeNull();
    container?.remove();
    expect((await mount(async () => [])).el.querySelector('.om-home-assets')).toBeNull();
  });
});
