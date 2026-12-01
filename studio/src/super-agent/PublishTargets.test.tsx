// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { PublishTargets } from './PublishTargets';
import { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform } from './gamePublish/platforms';
import { PLAYABLE_NETWORKS } from './gamePublish/playableNetworks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('features five publishing destinations and opens the full platform and ad network lists', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><PublishTargets /></I18nProvider>));
    const names = [...host.querySelectorAll('[role="img"]')].map(mark => mark.getAttribute('aria-label'));
    expect(names).toEqual(['WeChat Mini Game', 'Douyin Mini Game', 'QQ Mini Game', 'TapTap', 'Xiaohongshu Mini Tool']);
    const trigger = host.querySelector('button')!;
    expect(trigger.textContent).toBe('View all');
    await act(async () => trigger.click());

    const platforms = [...document.querySelectorAll('.om-game-targets-directory ul[aria-label="Platforms"] li')].map(li => li.lastElementChild?.textContent);
    expect(platforms).toContain('OpenDesign');
    const marks = new Set<string>();
    for (const id of ENABLED_PUBLISH_PLATFORMS) {
      const target = gamePublishPlatform(id)!;
      const mark = target.icon ?? target.badge;
      if (!marks.has(mark)) expect(platforms).toContain(target.name);
      marks.add(mark);
    }
    expect(platforms.length).toBe(marks.size + 1);
    const networks = [...document.querySelectorAll('.om-game-targets-directory ul[aria-label="Ad networks"] li')].map(li => li.lastElementChild?.textContent);
    expect(networks).toEqual(PLAYABLE_NETWORKS.filter(item => item.id !== 'mraid').map(item => item.short ?? item.name));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('carries the auto-publish switch only when the composer passes a handler', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const changes: boolean[] = [];
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><PublishTargets /></I18nProvider>));
    expect(host.querySelector('[role="switch"]')).toBeNull();

    await act(async () => root.render(<I18nProvider initialLocale="en"><PublishTargets autoPublish={false} onAutoPublishChange={next => changes.push(next)} /></I18nProvider>));
    const toggle = host.querySelector<HTMLElement>('[role="switch"]')!;
    expect(toggle.getAttribute('aria-label')).toBe('Auto-publish when done');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await act(async () => toggle.click());
    expect(changes).toEqual([true]);

    await act(async () => root.render(<I18nProvider initialLocale="en"><PublishTargets autoPublish onAutoPublishChange={next => changes.push(next)} /></I18nProvider>));
    expect(host.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('.om-game-targets')!.hasAttribute('data-auto-publish')).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
