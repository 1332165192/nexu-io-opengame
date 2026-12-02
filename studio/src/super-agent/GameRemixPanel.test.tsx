// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { builtInSkinTemplates, getRemixState, resetGameSkinsForTest, startAgentEdit } from '../motion/game/gameSkins';

vi.mock('../motion/game/gameTracking', () => ({ reportGameRemixClick: vi.fn(), reportGameRemixShown: vi.fn() }));
const { GameRemixPanel, GameSkinStrip } = await import('./GameRemixPanel');
const { GameRemixChatNote } = await import('./GameRemixChatNote');
type Props = import('./GameRemixPanel').GameRemixPanelProps;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const [tileStack, goldMiner] = builtInSkinTemplates;
const base: Props = {
  mode: 'trial', game: null, title: 'Tile Stack', template: tileStack,
  selection: { skinId: 'original', params: {} }, missingParams: [], onChangeSelection: () => {},
};
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const show = (props: Partial<Props>) => act(() => root.render(<I18nProvider initialLocale="en"><GameRemixPanel {...base} {...props} /></I18nProvider>));
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const all = (testId: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const click = (el: Element | null) => act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

describe('GameRemixPanel', () => {
  beforeEach(() => {
    sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(builtInSkinTemplates);
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('switches the look on one click and keeps a single make-it-mine button', () => {
    const onChangeSelection = vi.fn();
    const onMakeMine = vi.fn();
    show({ onChangeSelection, onMakeMine });
    click(container.querySelector('.om-remix-skin[data-skin="ocean"]'));
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'ocean', params: {} });
    click(q('remix-make-mine'));
    expect(onMakeMine).toHaveBeenCalledTimes(1);
    expect(q('remix-mock-note')).toBeTruthy();
  });

  it('applies a number when the slider is released, not on every step', () => {
    const onChangeSelection = vi.fn();
    show({ template: goldMiner, onChangeSelection });
    const slider = container.querySelector<HTMLInputElement>('input[data-param="roundSeconds"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '90');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onChangeSelection).not.toHaveBeenCalled();
    expect(container.querySelector('.om-remix-param output')!.textContent).toBe('90 s');
    act(() => { slider.dispatchEvent(new Event('pointerup', { bubbles: true })); });
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: { roundSeconds: 90 } });
  });

  it('holds the pick behind sign-in and shows what was kept', () => {
    const onSignIn = vi.fn();
    show({ selection: { skinId: 'ocean', params: {} }, makeMineState: 'needs-sign-in', onSignIn, showMockControls: true });
    expect(q('remix-sign-in-gate')!.textContent).toContain('Ocean look');
    expect(q('remix-make-mine')).toBeNull();
    expect(q('remix-mock-sign-in')).toBeTruthy();
    click(q('remix-sign-in-gate')!.querySelector('button'));
    expect(onSignIn).toHaveBeenCalled();
  });

  it('gives a copy the light edits, three ready-made requests and sharing', () => {
    const onSendPrompt = vi.fn();
    const onShare = vi.fn();
    show({ mode: 'copy', copyId: 'copy-1', canCompare: true, onSendPrompt, onShare });
    expect(q('remix-light-edits')).toBeTruthy();
    expect(all('remix-suggestion')).toHaveLength(3);
    click(q('remix-share'));
    expect(onShare).toHaveBeenCalled();
    click(all('remix-suggestion')[0]);
    expect(onSendPrompt).toHaveBeenCalledWith('Add an "undo one move" power-up, 3 uses per round');
    expect(getRemixState().agentEdits['copy-1']).toMatchObject({ kind: 'gameplay' });
  });

  it('tells progress and the result inside the conversation, with ready-made next requests', () => {
    startAgentEdit('copy-1', { prompt: 'Add a boss', kind: 'gameplay' });
    const onSend = vi.fn();
    const note = (busy: boolean) => act(() => root.render(<I18nProvider initialLocale="en"><GameRemixChatNote gameId="copy-1" busy={busy} onSend={onSend} /></I18nProvider>));
    note(true);
    expect(q('remix-agent-running')!.textContent).toContain('usually about 7 minutes');
    note(false);
    note(false);
    expect(q('remix-agent-done')!.textContent).toContain('Add a boss');
    click(all('remix-again')[0]);
    expect(onSend).toHaveBeenCalledWith('Add a 60-second countdown and a best-score board');
    expect(getRemixState().agentEdits['copy-1'].finishedAt).toBeUndefined();
  });

  it('says nothing in the conversation for a game that was not handed to the Agent', () => {
    act(() => root.render(<I18nProvider initialLocale="en"><GameRemixChatNote gameId="copy-9" busy={false} onSend={() => {}} /></I18nProvider>));
    expect(container.textContent).toBe('');
  });

  it('keeps Agent actions but no look section for a copy of a template without looks', () => {
    show({ mode: 'copy', copyId: 'copy-2', template: null, selection: null });
    expect(q('remix-light-edits')).toBeNull();
    expect(all('remix-suggestion')).toHaveLength(3);
  });

  it('shows no strip for a single look', () => {
    act(() => root.render(<I18nProvider initialLocale="en"><GameSkinStrip template={goldMiner} onPick={() => {}} /></I18nProvider>));
    expect(container.querySelector('.om-remix-strip')).toBeNull();
  });
});
