// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { buildRemixStateInput, isOriginalSelection, remixTemplateFor, resetGameSkinsForTest, type GameSkinSelection } from '../motion/game/gameSkins';
import { MAX_REMIX_AUDIO_BYTES } from '../../../shared/game-audio-packs';

vi.mock('../motion/game/gameTracking', () => ({
  reportGameRemixClick: vi.fn(),
  reportGameRemixShown: vi.fn(),
  reportGameRemixResult: vi.fn(),
}));

const audioGen = vi.hoisted(() => ({
  gate: null as string | null,
  provider: 'account',
  calls: [] as Array<{ prompt: string; runningJobId?: string; unsavedJobId?: string; saved?: unknown }>,
  next: null as null | (() => Promise<unknown>),
}));

vi.mock('./GameRemixGate', async importOriginal => ({
  ...(await importOriginal<typeof import('./GameRemixGate')>()),
  remixAudioGate: vi.fn(async () => (
    audioGen.gate
      ? { gate: audioGen.gate }
      : { gate: null, model: { id: `${audioGen.provider}:elevenlabs-music-v2`, provider: audioGen.provider, modelId: 'elevenlabs-music-v2', mode: 'text-to-audio', modality: 'audio', audioKind: 'music' } }
  )),
}));

vi.mock('../motion/game/audioGeneration', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/game/audioGeneration')>()),
  generateGameBgm: vi.fn(async (_model: unknown, prompt: string, opts: { runningJobId?: string; unsavedJobId?: string; saved?: unknown } = {}) => {
    audioGen.calls.push({ prompt, runningJobId: opts.runningJobId, unsavedJobId: opts.unsavedJobId, saved: opts.saved });
    if (audioGen.next) return audioGen.next();
    return {
      dataUrl: 'data:audio/mpeg;base64,SUQzAwAAAAAA',
      model: `${audioGen.provider}:elevenlabs-music-v2`,
      jobId: 'job-1',
      durationMs: 1200,
    };
  }),
}));

type MockCardProps = { card: { kind: string; entry: string }; onResume?: () => void };
vi.mock('./AccountHandoffCard', () => ({
  AccountHandoffCard: ({ card, onResume }: MockCardProps) => (
    <button data-testid="handoff-card" data-kind={card.kind} data-entry={card.entry} onClick={() => onResume?.()}>handoff</button>
  ),
}));
vi.mock('./ExecutionTimeline', () => ({
  GateActionCard: ({ card, onResume }: MockCardProps) => (
    <button data-testid="gate-action-card" data-kind={card.kind} onClick={() => onResume?.()}>top up</button>
  ),
}));

const { GameRemixPanel } = await import('./GameRemixPanel');
const { HeroDrawError } = await import('../motion/game/heroDrawing');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const all = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const click = async (el: Element | null) => act(async () => {
  el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await Promise.resolve();
});
const flush = () => act(async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
});

describe('GameAudioPicker across quick-remix templates', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetGameSkinsForTest();
    audioGen.gate = null;
    audioGen.provider = 'account';
    audioGen.calls = [];
    audioGen.next = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders 6 sound packs on every template type (including PR #441) and stays quiet on original skin', () => {
    for (const id of [
      'tile-stack', 'arrow-out-3d', 'gold-miner', 'comet-guard',
      '3d-mahjong', 'block-blast', 'bus-queue-sort', 'knit-yarn-unravel', 'parking-jam-hero', 'screw-puzzle',
    ]) {
      const template = remixTemplateFor(id)!;
      expect(template, id).not.toBeNull();
      act(() => root.render(
        <I18nProvider initialLocale="en">
          <GameRemixPanel
            mode="trial"
            game={null}
            gameId={id}
            title={id}
            template={template}
            selection={{ skinId: 'original', params: {} }}
            onChangeSelection={vi.fn()}
          />
        </I18nProvider>,
      ));
      expect(q('remix-audio'), id).not.toBeNull();
      expect(container.querySelectorAll('.om-remix-audio-card')).toHaveLength(6);
      expect(container.querySelectorAll('[data-testid^="remix-sound-play-"]')).toHaveLength(0);
      expect(q('remix-audio-ai'), id).not.toBeNull();
      expect(q('remix-audio-rec')).toBeNull();
      expect(q('remix-audio-bgm-toggle')).toBeNull();
    }
  });

  it('defaults SFX-only templates like gold-miner to no extra BGM and allows opting in manually', async () => {
    const template = remixTemplateFor('gold-miner')!;
    let selection: GameSkinSelection = { skinId: 'original', params: {} };
    const render = () => act(() => root.render(
      <I18nProvider initialLocale="en">
        <GameRemixPanel
          mode="trial"
          game={null}
          gameId="gold-miner"
          title="Gold Miner"
          template={template}
          selection={selection}
          onChangeSelection={next => { selection = next; render(); }}
        />
      </I18nProvider>,
    ));
    render();
    await click(q('remix-sound-retro8bit'));
    expect(selection.soundId).toBe('retro8bit');
    expect(selection.soundBgm).toBeUndefined();
    expect(q('remix-audio-bgm-toggle')?.getAttribute('aria-pressed')).toBe('false');

    await click(q('remix-audio-bgm-toggle'));
    expect(selection.soundBgm).toBe(true);
    expect(buildRemixStateInput(template, selection)).toMatchObject({
      skinId: 'original',
      soundId: 'retro8bit',
      soundBgm: true,
    });
  });

  it('recommends a matching pack for themed skins, toggles BGM on/off, and resets cleanly to original', async () => {
    const template = remixTemplateFor('tile-stack')!;
    let selection: GameSkinSelection = { skinId: 'guochao-ink', params: {} };
    const render = () => act(() => root.render(
      <I18nProvider initialLocale="en">
        <GameRemixPanel
          mode="trial"
          game={null}
          gameId="tile-stack"
          title="Tile Stack"
          template={template}
          selection={selection}
          onChangeSelection={next => { selection = next; render(); }}
        />
      </I18nProvider>,
    ));
    render();
    expect(q('remix-audio-rec')?.textContent).toContain('Guofeng chimes');
    await click(q('remix-audio-rec-apply'));
    expect(selection.soundId).toBe('guofeng');
    expect(q('remix-audio-rec')).toBeNull();
    expect(q('remix-audio-bgm-toggle')?.getAttribute('aria-pressed')).toBe('true');

    // Toggle BGM off -> SFX only
    await click(q('remix-audio-bgm-toggle'));
    expect(selection.soundBgm).toBe(false);
    expect(buildRemixStateInput(template, selection)).toMatchObject({
      skinId: 'guochao-ink',
      soundId: 'guofeng',
      soundBgm: false,
    });

    // Switch back to original sound + original skin -> treated as original selection again
    await click(q('remix-sound-original'));
    expect(selection.soundId).toBeUndefined();
    expect(selection.soundBgm).toBeUndefined();
    expect(isOriginalSelection(template, { ...selection, skinId: 'original' })).toBe(true);
  });

  it('rejects oversized custom BGM files cleanly with an inline error', async () => {
    const template = remixTemplateFor('gold-miner')!;
    const onChange = vi.fn();
    act(() => root.render(
      <I18nProvider initialLocale="en">
        <GameRemixPanel
          mode="trial"
          game={null}
          gameId="gold-miner"
          title="Gold Miner"
          template={template}
          selection={{ skinId: 'original', params: {} }}
          onChangeSelection={onChange}
        />
      </I18nProvider>,
    ));
    const input = q('remix-bgm-input') as HTMLInputElement;
    const huge = new File([new Uint8Array(MAX_REMIX_AUDIO_BYTES + 1)], 'huge.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [huge], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(q('remix-bgm-error')?.textContent).toContain('3 MB');
  });

  it('matches PR #419 AI flow: gates sign-in, resumes automatically, sets BGM and auto-pairs SFX', async () => {
    audioGen.gate = 'sign_in';
    const template = remixTemplateFor('screw-puzzle')!;
    let selection: GameSkinSelection = { skinId: 'original', params: {} };
    const render = () => act(() => root.render(
      <I18nProvider initialLocale="en">
        <GameRemixPanel
          mode="trial"
          game={null}
          gameId="screw-puzzle"
          title="Screw Jam"
          template={template}
          selection={selection}
          onChangeSelection={next => { selection = next; render(); }}
        />
      </I18nProvider>,
    ));
    render();
    await click(q('remix-audio-ai'));
    expect(all('remix-audio-example')).toHaveLength(4);
    expect(q('remix-audio-cost')?.textContent).toContain("Uses your account's AI credits");
    expect(q('remix-audio-cost')?.textContent).not.toMatch(/\$\d/);

    // Pick "Kyoto tea house guzheng" example
    await click(all('remix-audio-example')[1]);
    await click(q('remix-audio-generate'));
    await flush();
    expect(q('handoff-card')?.dataset.kind).toBe('sign_in');
    expect(audioGen.calls).toHaveLength(0);

    // Resume once signed in
    audioGen.gate = null;
    await click(q('handoff-card'));
    await flush();
    expect(audioGen.calls).toHaveLength(1);
    expect(selection.bgm).toBe('data:audio/mpeg;base64,SUQzAwAAAAAA');
    expect(selection.soundId).toBe('guofeng');
    expect(selection.soundBgm).toBe(true);
    expect(q('remix-audio-generated')?.textContent).toContain('Kyoto tea house');
  });

  it('shows top-up gate on account balance refusal and reuses runningJobId on timeout retry', async () => {
    const template = remixTemplateFor('tile-stack')!;
    let selection: GameSkinSelection = { skinId: 'original', params: {} };
    const render = () => act(() => root.render(
      <I18nProvider initialLocale="en">
        <GameRemixPanel
          mode="trial"
          game={null}
          gameId="tile-stack"
          title="Tile Stack"
          template={template}
          selection={selection}
          onChangeSelection={next => { selection = next; render(); }}
        />
      </I18nProvider>,
    ));
    render();
    audioGen.next = async () => {
      throw new HeroDrawError('timeout', undefined, false, undefined, undefined, 'running-99');
    };
    await click(q('remix-audio-ai'));
    await click(all('remix-audio-example')[0]);
    await click(q('remix-audio-generate'));
    await flush();
    expect(q('remix-audio-failed')).not.toBeNull();

    audioGen.next = async () => {
      throw new HeroDrawError('failed', 'Insufficient balance', false, undefined, undefined, undefined, 'insufficient_balance');
    };
    await click(q('remix-audio-retry-popover'));
    await flush();
    expect(audioGen.calls.at(-1)?.runningJobId).toBe('running-99');
    expect(q('gate-action-card')?.dataset.kind).toBe('top_up');
  });
});
