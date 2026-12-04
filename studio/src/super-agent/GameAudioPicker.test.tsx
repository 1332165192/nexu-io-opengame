// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { buildRemixStateInput, isOriginalSelection, remixTemplateFor, resetGameSkinsForTest, type GameSkinSelection } from '../motion/game/gameSkins';
import { GameRemixPanel } from './GameRemixPanel';
import { MAX_REMIX_AUDIO_BYTES } from '../../../shared/game-audio-packs';

vi.mock('../motion/game/gameTracking', () => ({
  reportGameRemixClick: vi.fn(),
  reportGameRemixShown: vi.fn(),
  reportGameRemixResult: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const click = async (el: Element | null) => act(async () => {
  el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await Promise.resolve();
});

describe('GameAudioPicker across quick-remix templates', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetGameSkinsForTest();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders 6 sound packs on every template type and stays quiet on original skin', () => {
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
      expect(q('remix-audio-rec')).toBeNull();
      expect(q('remix-audio-bgm-toggle')).toBeNull();
    }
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
});
