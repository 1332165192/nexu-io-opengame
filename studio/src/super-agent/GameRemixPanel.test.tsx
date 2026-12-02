// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { getRemixState, remixTemplateFor, resetGameSkinsForTest, startAgentEdit } from '../motion/game/gameSkins';

vi.mock('../motion/game/gameTracking', () => ({ reportGameRemixClick: vi.fn(), reportGameRemixShown: vi.fn(), reportGameRemixResult: vi.fn() }));
const account = { current: { state: 'signed-out' } as { state: string; plan?: string } };
vi.mock('../motion/gatewayClient', () => ({ gatewayRequest: vi.fn(async () => account.current) }));
// The Super Agent's own card is covered by its own tests; here it only needs to show which card was asked for.
vi.mock('./AccountHandoffCard', () => ({
  AccountHandoffCard: ({ card, onResume }: { card: { kind: string; entry: string }; onResume?: (card: unknown, account: { key: string }) => void }) => (
    <button data-testid="handoff-card" data-kind={card.kind} data-entry={card.entry} onClick={() => onResume?.(card, { key: 'k' })}>handoff</button>
  ),
}));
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
// The AI hero popover renders in a portal, so look in the whole document.
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const all = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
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

  const askForHero = async () => {
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    click(all('remix-hero-example')[1]);
    await act(async () => { q('remix-hero-generate')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
  };

  it('shows the Super Agent sign-in card before drawing, keeps the description, and draws once it resumes', async () => {
    vi.useFakeTimers();
    account.current = { state: 'signed-out' };
    const onChangeSelection = vi.fn();
    show({ onChangeSelection });
    await askForHero();
    expect(q('handoff-card')!.dataset.kind).toBe('sign_in');
    expect(q('handoff-card')!.dataset.entry).toBe('agent_media_signed_out');
    expect(q('remix-hero-gate')!.textContent).toContain('A robot miner with a glowing helmet');
    click(q('handoff-card'));
    expect(q('remix-hero-drawing')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    vi.useRealTimers();
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: {}, hero: 'heroes/h5.png' });
    expect(getRemixState().heroLibrary['gold-miner'].map(item => item.kind)).toEqual(['ai']);
    expect(q('remix-hero-drawn')).toBeTruthy();
    expect(container.contains(q('remix-hero-drawn'))).toBe(true);
  });

  it('opens drawing as a popover; closing it keeps the description and lets the drawing finish in the panel', async () => {
    vi.useFakeTimers();
    account.current = { state: 'signed-in', plan: 'plus' };
    const onChangeSelection = vi.fn();
    show({ onChangeSelection });
    expect(container.querySelector('[data-testid="remix-hero-ai-panel"]')).toBeNull();
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    const panel = q('remix-hero-ai-panel')!;
    expect(panel).toBeTruthy();
    expect(container.contains(panel)).toBe(false);
    click(all('remix-hero-example')[2]);
    click(q('remix-hero-ai-close'));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { q('remix-hero-ai')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
    expect((q('remix-hero-prompt') as HTMLInputElement).value).toBe('A panda in a hot-air balloon');
    await act(async () => { q('remix-hero-generate')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
    expect(q('remix-hero-drawing')).toBeTruthy();
    click(q('remix-hero-ai-close'));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(q('remix-hero-drawing-inline')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    vi.useRealTimers();
    expect(onChangeSelection).toHaveBeenCalledWith({ skinId: 'original', params: {}, hero: 'heroes/h5.png' });
    expect(container.contains(q('remix-hero-drawn'))).toBe(true);
  });

  it('shows the upgrade card for a plan without AI media, with a way to carry on without drawing', async () => {
    account.current = { state: 'signed-in', plan: 'free' };
    show({});
    await askForHero();
    expect(q('handoff-card')!.dataset.kind).toBe('upgrade_free');
    click(q('remix-hero-keep-current'));
    expect(q('remix-hero-ai')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('draws straight away on a plan that includes AI media', async () => {
    vi.useFakeTimers();
    account.current = { state: 'signed-in', plan: 'plus' };
    show({});
    await askForHero();
    expect(q('handoff-card')).toBeNull();
    expect(q('remix-hero-drawing')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    vi.useRealTimers();
    expect(getRemixState().heroAiUsed).toBe(0);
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
