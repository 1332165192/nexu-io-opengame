// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { MotionOnboardingPrompt } from './MotionOnboardingPrompt';
import { send } from './reporting';
import { queueSuperAgentHandoff } from './superAgentHandoff';

vi.mock('./reporting', () => ({ send: vi.fn() }));
vi.mock('./superAgentHandoff', () => ({ queueSuperAgentHandoff: vi.fn() }));

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const render = async (onOpenAgent = vi.fn()) => {
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionOnboardingPrompt onOpenAgent={onOpenAgent} templates={new Map()} /></I18nProvider>));
  return onOpenAgent;
};
const textarea = () => host.querySelector('textarea')!;
const scene = (index: number) => host.querySelectorAll<HTMLButtonElement>('.om-motion-onboarding-scenes button')[index]!;
const selected = () => textarea().value.slice(textarea().selectionStart, textarea().selectionEnd);

test('adopting a scene fills its brief and selects the first slot, also when adopted twice', async () => {
  await render();
  await act(async () => scene(0).click());
  expect(textarea().value).toBe('Make a 15-second launch video for [product name], highlighting [one new feature]');
  expect(selected()).toBe('[product name]');
  textarea().setSelectionRange(textarea().value.length, textarea().value.length);
  await act(async () => scene(0).click());
  expect(selected()).toBe('[product name]');
});

test('sending hands the brief with its template to a new Motion chat', async () => {
  const onOpenAgent = await render();
  await act(async () => scene(1).click());
  await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
  expect(queueSuperAgentHandoff).toHaveBeenCalledWith(expect.objectContaining({ mode: 'motion', autoSend: true, newChat: true,
    prompt: expect.stringContaining('[product name]') }));
  expect(onOpenAgent).toHaveBeenCalledOnce();
  expect(textarea().value).toBe('');
});

test('a scene card pressed from the keyboard reports a keyboard adoption', async () => {
  await render();
  await act(async () => scene(2).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })));
  expect(send).toHaveBeenCalledWith('ui_click', expect.objectContaining({ element: 'select_scene', interaction_method: 'keyboard', position: 3 }));
  await act(async () => scene(2).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(send).toHaveBeenLastCalledWith('ui_click', expect.objectContaining({ interaction_method: 'pointer' }));
});
