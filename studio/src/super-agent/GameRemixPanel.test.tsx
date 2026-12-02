// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { countHeroAiUse, getRemixState, remixTemplateFor, resetGameSkinsForTest, startAgentEdit } from '../motion/game/gameSkins';

vi.mock('../motion/game/gameTracking', () => ({ reportGameRemixClick: vi.fn(), reportGameRemixShown: vi.fn(), reportGameRemixResult: vi.fn() }));
vi.mock('../motion/pageTracking', () => ({ reportEntitlementGateClick: vi.fn(), reportEntitlementGateView: vi.fn() }));
const openBalanceGate = vi.fn();
vi.mock('../motion/monetization/monetizationGateBus', () => ({ openBalanceGate: (...args: unknown[]) => openBalanceGate(...args) }));
const { GameRemixPanel, GameSkinStrip } = await import('./GameRemixPanel');
const { GameRemixChatNote } = await import('./GameRemixChatNote');
type Props = import('./GameRemixPanel').GameRemixPanelProps;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const goldMiner = remixTemplateFor('gold-miner')!;
const base: Props = {
  mode: 'trial', game: null, gameId: 'gold-miner', title: 'Gold Miner', template: goldMiner,
  selection: { skinId: 'original', params: {} }, onChangeSelection: () => {},
};
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const show = (props: Partial<Props>) => act(() => root.render(<I18nProvider initialLocale="en"><GameRemixPanel {...base} {...props} /></I18nProvider>));
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const all = (testId: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const click = (el: Element | null) => act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

describe('GameRemixPanel', () => {
  beforeEach(() => {
    sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('switches the look on one click and keeps a single make-it-mine button', () => {
    const onChangeSelection = vi.fn();
    const onMakeMine = vi.fn();
    show({ onChangeSelection, onMakeMine });
    click(container.querySelector('.om-remix-skin[data-skin="sea"]'));
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'sea', params: {} });
    expect(container.querySelector<HTMLImageElement>('.om-remix-skin[data-skin="sea"] img')!.getAttribute('src')).toBe('/motion-api/games/gold-miner/play/skins/sea/assets/mo_big_gold.png');
    click(q('remix-make-mine'));
    expect(onMakeMine).toHaveBeenCalledTimes(1);
    expect(q('remix-mock-note')).toBeTruthy();
  });

  it('shows one design-system slider per declared number and puts the defaults back in one click', () => {
    const onChangeSelection = vi.fn();
    show({ selection: { skinId: 'original', params: { time: 90 } }, onChangeSelection });
    expect(container.querySelectorAll('.om-remix-param [data-odui-component="slider"]')).toHaveLength(6);
    expect(container.querySelector('[data-param="time"] output')!.textContent).toBe('90 s');
    expect(container.querySelector('[data-param="time"]')!.hasAttribute('data-changed')).toBe(true);
    expect(container.querySelector('[data-param="goal"] output')!.textContent).toBe('×1.0');
    click(q('remix-reset-params'));
    expect(onChangeSelection).toHaveBeenLastCalledWith({ skinId: 'original', params: {} });
  });

  it('swaps in a ready-made hero at once and keeps the rest of the pick', () => {
    const onChangeSelection = vi.fn();
    show({ selection: { skinId: 'sea', params: { time: 90 } }, onChangeSelection });
    const heroes = [...container.querySelectorAll<HTMLElement>('.om-remix-hero[data-kind]')].map(el => el.dataset.hero);
    expect(heroes).toEqual(['default', 'h2', 'h3']);
    click(container.querySelector('.om-remix-hero[data-hero="h2"]'));
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'sea', params: { time: 90 }, hero: 'heroes/h2.png' });
    show({ selection: { skinId: 'sea', params: { time: 90 }, hero: 'heroes/h2.png' }, onChangeSelection });
    click(container.querySelector('.om-remix-hero[data-hero="default"]'));
    expect(onChangeSelection).toHaveBeenLastCalledWith({ skinId: 'sea', params: { time: 90 } });
  });

  it('asks for sign-in before drawing a hero and keeps the description', () => {
    show({ account: { signedIn: false, showMockControls: true } });
    click(q('remix-hero-ai'));
    click(all('remix-hero-example')[0]);
    click(q('remix-hero-generate'));
    expect(getRemixState().pendingHeroAi).toEqual({ gameId: 'gold-miner', prompt: 'A corgi driving a tiny excavator' });
    show({ account: { signedIn: false, showMockControls: true } });
    expect(q('remix-hero-sign-in')!.textContent).toContain('A corgi driving a tiny excavator');
    expect(q('remix-hero-mock-sign-in')).toBeTruthy();
  });

  it('draws once signed in, keeps the result among the heroes, then offers plans when the free tries are used', async () => {
    vi.useFakeTimers();
    const onChangeSelection = vi.fn();
    const account = { signedIn: true };
    show({ account, onChangeSelection });
    click(q('remix-hero-ai'));
    click(all('remix-hero-example')[1]);
    click(q('remix-hero-generate'));
    expect(q('remix-hero-drawing')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    vi.useRealTimers();
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: {}, hero: 'heroes/h5.png' });
    expect(getRemixState().heroLibrary['gold-miner'].map(item => item.kind)).toEqual(['ai']);
    expect(getRemixState().heroAiUsed).toBe(1);
    expect(q('remix-hero-drawn')).toBeTruthy();
    click(q('remix-hero-ai'));
    click(q('remix-hero-ai'));
    expect(q('remix-hero-plans')).toBeTruthy();
    click(q('remix-hero-see-plans'));
    expect(openBalanceGate).toHaveBeenCalledWith(expect.objectContaining({ hookId: 'game_remix_hero_ai', modality: 'image', reason: 'quota_exceeded' }));
    click(q('remix-hero-keep-current'));
    expect(q('remix-hero-ai-panel')).toBeNull();
  });

  it('shows the plans card straight away when no free drawing is left', () => {
    countHeroAiUse();
    show({ account: { signedIn: true } });
    click(q('remix-hero-ai'));
    expect(q('remix-hero-plans')).toBeTruthy();
    expect(q('remix-hero-generate')).toBeNull();
  });

  it('celebrates a cleared level beside the game', () => {
    show({ cleared: { event: 'level_clear', level: 2, score: 900, goal: 650 } });
    expect(q('remix-cleared')!.textContent).toContain('Level 2 cleared!');
    expect(q('remix-cleared')!.textContent).toContain('$900');
  });

  it('holds the pick behind sign-in and shows what was kept', () => {
    const onSignIn = vi.fn();
    show({ selection: { skinId: 'sea', params: {} }, makeMineState: 'needs-sign-in', account: { signedIn: false, onSignIn, showMockControls: true } });
    expect(q('remix-sign-in-gate')!.textContent).toContain('Deep-sea treasure look');
    expect(q('remix-make-mine')).toBeNull();
    expect(q('remix-mock-sign-in')).toBeTruthy();
    click(q('remix-sign-in-gate')!.querySelector('button'));
    expect(onSignIn).toHaveBeenCalled();
  });

  it('gives a copy the light edits, three ready-made requests and sharing', () => {
    const onSendPrompt = vi.fn();
    const onShare = vi.fn();
    show({ mode: 'copy', gameId: 'copy-1', canCompare: true, onSendPrompt, onShare });
    expect(q('remix-light-edits')).toBeTruthy();
    expect(all('remix-suggestion')).toHaveLength(3);
    click(q('remix-share'));
    expect(onShare).toHaveBeenCalled();
    click(all('remix-suggestion')[0]);
    expect(onSendPrompt).toHaveBeenCalledWith('Add a moving mouse that costs time when you catch it');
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
    show({ mode: 'copy', gameId: 'copy-2', template: null, selection: null });
    expect(q('remix-light-edits')).toBeNull();
    expect(all('remix-suggestion')).toHaveLength(3);
  });

  it('asks for look thumbnails on a tile only once the player points at the strip', () => {
    const onPick = vi.fn();
    act(() => root.render(<I18nProvider initialLocale="en"><GameSkinStrip template={goldMiner} onPick={onPick} /></I18nProvider>));
    expect(container.querySelectorAll('.om-remix-strip img')).toHaveLength(0);
    act(() => { container.querySelector('.om-remix-strip')!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); });
    expect(container.querySelectorAll('.om-remix-strip img')).toHaveLength(4);
    click(container.querySelector('.om-remix-strip-item[data-skin="candy"]'));
    expect(onPick).toHaveBeenCalledWith('candy');
  });

  it('shows no strip for a single look', () => {
    act(() => root.render(<I18nProvider initialLocale="en"><GameSkinStrip template={{ ...goldMiner, skins: goldMiner.skins.slice(0, 1) }} onPick={() => {}} /></I18nProvider>));
    expect(container.querySelector('.om-remix-strip')).toBeNull();
  });
});
