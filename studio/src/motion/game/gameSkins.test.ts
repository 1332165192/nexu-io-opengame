// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  allParams, changedParams, defaultSelection, gamePlayFileUrl, getRemixState, heroPreviewUrl, isOriginalSelection, playQuery, readRemixSpec,
  recordGameCopy, remixTemplateFor, resetGameSkinsForTest, setSkinSelection, updateGameCopy,
} from './gameSkins';

const card = {
  id: 'demo', orientation: 'landscape' as const,
  remix: {
    skins: [
      { id: 'original', name: 'Classic', thumb: 'assets/a.png' },
      { id: 'sea', name: 'Sea', thumb: 'skins/sea/assets/a.png', hero: 'skins/sea/assets/car.png', heroes: [{ id: 'h1', name: 'Boat', src: 'heroes/h1.png' }, { id: 'h9', name: 'Escapes', src: '/etc/passwd' }] },
      { id: 'bad', name: 'Escapes', thumb: '../secret.png' },
    ],
    params: [
      { id: 'time', label: 'Time', unit: 's', min: 20, max: 180, step: 5, default: 60 },
      { id: 'gold', label: 'Value', unit: '×', min: 0.5, max: 5, step: 0.1, default: 1 },
      { id: 'broken', label: 'Broken', min: 5, max: 1, step: 1, default: 1 },
    ],
    heroAsset: 'car',
    heroAi: { enabled: true },
  },
};

describe('game remix spec', () => {
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(); });

  it('keeps well-formed looks and numbers and drops the rest', () => {
    const template = readRemixSpec(card)!;
    expect(template.skins.map(skin => skin.id)).toEqual(['original', 'sea']);
    expect(template.params.map(param => param.id)).toEqual(['time', 'gold']);
    expect(template.heroAsset).toBe('car');
    expect(template.skins[1].heroes).toEqual([{ id: 'h1', name: 'Boat', src: 'heroes/h1.png' }]);
    expect(template.heroAi).toEqual({ enabled: true });
    expect(heroPreviewUrl('copy-1', 'heroes/h1.png')).toBe('/motion-api/games/copy-1/play/heroes/h1.png');
    expect(heroPreviewUrl('copy-1', 'data:image/png;base64,AA')).toBe('data:image/png;base64,AA');
    expect(readRemixSpec({ id: 'plain', orientation: 'portrait' })).toBeNull();
    expect(readRemixSpec({ id: 'empty', orientation: 'portrait', remix: { skins: [card.remix.skins[0]], params: [] } })).toBeNull();
  });

  it('turns the pick into the query the game reads and the numbers it is sent live', () => {
    const template = readRemixSpec(card)!;
    const selection = { skinId: 'sea', params: { time: 120, gold: 1, unknown: 9 } };
    expect(changedParams(template, selection)).toEqual({ time: 120 });
    expect(allParams(template, selection)).toEqual({ time: 120, gold: 1 });
    expect(playQuery(template, selection)).toBe('skin=sea&time=120');
    expect(playQuery(template, defaultSelection(template))).toBe('');
    expect(playQuery(template, { skinId: 'missing', params: { time: 999 } })).toBe('time=180');
    expect(isOriginalSelection(template, defaultSelection(template))).toBe(true);
    expect(isOriginalSelection(template, { ...defaultSelection(template), hero: 'data:image/png;base64,AA' })).toBe(false);
    expect(gamePlayFileUrl('copy 1', 'skins/sea/assets/a.png')).toBe('/motion-api/games/copy%201/play/skins/sea/assets/a.png');
  });

  it('reads the looks the gold miner template declares in its card', () => {
    const template = remixTemplateFor('gold-miner')!;
    expect(template.skins.map(skin => skin.id)).toEqual(['original', 'sea', 'space', 'candy']);
    expect(template.params.map(param => param.id)).toEqual(['time', 'hook', 'swing', 'gold', 'goal', 'bombs']);
    expect(template.heroAsset).toBe('car');
    expect(template.skins.every(skin => skin.heroes?.length === 2 && skin.hero)).toBe(true);
    // A theme's thumbnail is a picture of a round in that theme: its scene with its own hero.
    expect(template.skins.every(skin => skin.thumb === `themes/${skin.id}.webp`)).toBe(true);
    expect(template.heroAi?.enabled).toBe(true);
    expect(remixTemplateFor('tile-stack')?.skins.map(skin => skin.id)).toEqual([
      'original', 'meme-doodle', 'tactile-toy', 'hyper-cartoon', 'cozy-handpainted',
      'guochao-ink', 'spooky-toon', 'wasteland-comic', 'retro-pixel',
    ]);
    expect(remixTemplateFor('arrow-out-3d')?.skins.map(skin => skin.id)).toEqual([
      'original', 'meme-doodle', 'tactile-toy', 'hyper-cartoon', 'cozy-handpainted',
      'guochao-ink', 'spooky-toon', 'wasteland-comic', 'retro-pixel',
    ]);
    expect(remixTemplateFor('block-blast')).toBeNull();
  });

  it('remembers the pick per template and what each copy was made with', () => {
    setSkinSelection('demo', { skinId: 'sea', params: {} });
    recordGameCopy('copy-1', { templateId: 'demo', skinId: 'sea', params: {}, hero: 'data:image/png;base64,AA' });
    updateGameCopy('copy-1', { skinId: 'original', params: { time: 90 } });
    expect(getRemixState().selections.demo.skinId).toBe('sea');
    expect(getRemixState().copies['copy-1']).toMatchObject({ templateId: 'demo', skinId: 'original', params: { time: 90 } });
    expect(getRemixState().copies['copy-1'].hero).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('og.remix-flow.copies.v2')!)['copy-1'].skinId).toBe('original');
  });
});
