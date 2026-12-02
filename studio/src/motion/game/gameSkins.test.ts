// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyParamPatches, builtInSkinTemplates, changedParams, defaultSelection, isOriginalSelection, loadSkinCatalog,
  mergeSkinTemplates, normalizeSkinManifest, paramQuery, recordGameCopy, getRemixState, resetGameSkinsForTest,
  setSkinSelection, updateGameCopy, withBaseHref,
} from './gameSkins';

const manifest = {
  templates: [{
    id: 'gold-miner', name: '黄金矿工', orientation: 'landscape', paramsVia: 'query',
    skins: [
      { id: 'original', name: '原版', entry: 'gold-miner/index.html', thumb: 'gold-miner/assets/a.png' },
      { id: 'sea', name: '深海寻宝', entry: 'gold-miner-sea/index.html', thumb: 'gold-miner-sea/assets/a.png' },
      { id: 'bad', name: '越界', entry: '../secret/index.html' },
    ],
    params: [{ key: 'time', label: '每关时间', unit: '秒', min: 20, max: 180, step: 5, default: 60 }, { key: 'gold', label: '宝物价值', unit: '倍', min: 0.5, max: 5, step: 0.1, default: 1 }],
  }],
};

describe('game skins', () => {
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(); });

  it('reads the manifest, drops unsafe paths and maps query numbers', () => {
    const [template] = normalizeSkinManifest(manifest);
    expect(template.skins.map(skin => skin.id)).toEqual(['original', 'sea']);
    expect(template.orientation).toBe('landscape');
    expect(template.params.map(param => [param.id, param.via, param.unit])).toEqual([['time', 'query', '秒'], ['gold', 'query', '×']]);
    const selection = { skinId: 'sea', params: { time: 120, gold: 1 } };
    expect(changedParams(template, selection)).toEqual({ time: 120 });
    expect(paramQuery(template, selection)).toBe('time=120');
    expect(isOriginalSelection(template, defaultSelection(template))).toBe(true);
    expect(isOriginalSelection(template, selection)).toBe(false);
  });

  it('accepts a flat list of skin rows', () => {
    const templates = normalizeSkinManifest([
      { template: 'tile-stack', skin: 'original', label: 'A', path: 'tile-stack/index.html' },
      { template: 'tile-stack', skin: 'ocean', label: 'B', path: 'tile-stack-ocean/index.html' },
    ]);
    expect(templates).toHaveLength(1);
    expect(templates[0].skins.map(skin => skin.entry)).toEqual(['tile-stack/index.html', 'tile-stack-ocean/index.html']);
  });

  it('falls back to the built-in templates and fills templates the manifest leaves out', async () => {
    const missing = await loadSkinCatalog((() => Promise.resolve(new Response('nope', { status: 404 }))) as typeof fetch);
    expect(missing.source).toBe('built-in');
    expect(missing.templates.map(item => item.id)).toEqual(['tile-stack', 'gold-miner']);
    expect(mergeSkinTemplates(normalizeSkinManifest(manifest)).map(item => item.id)).toEqual(['gold-miner', 'tile-stack']);
  });

  it('rewrites the entry HTML for patch numbers and reports anchors it cannot find', () => {
    const template = builtInSkinTemplates[1];
    const html = '<head></head><script>timeLeft: 60,\nstate.timeLeft = 60;\nlet speed = 560;</script>';
    const patched = applyParamPatches(html, template, { skinId: 'original', params: { roundSeconds: 90, goalScale: 0.5 } });
    expect(patched.html).toContain('timeLeft: 90,');
    expect(patched.html).toContain('state.timeLeft = 90;');
    expect(patched.html).toContain('let speed = 560;');
    expect(patched.missing).toEqual(['goalScale']);
    expect(withBaseHref(patched.html, 'http://x/game-skins/a/index.html')).toContain('<head><base href="http://x/game-skins/a/">');
  });

  it('remembers the pick per template and the look each copy was made with', () => {
    setSkinSelection('tile-stack', { skinId: 'ocean', params: {} });
    recordGameCopy('copy-1', { templateId: 'tile-stack', skinId: 'ocean', params: {} });
    updateGameCopy('copy-1', { skinId: 'sushi', params: { a: 2 } });
    expect(getRemixState().selections['tile-stack'].skinId).toBe('ocean');
    expect(getRemixState().copies['copy-1']).toMatchObject({ templateId: 'tile-stack', skinId: 'sushi', params: { a: 2 } });
    expect(JSON.parse(localStorage.getItem('og.remix-flow.copies.v1')!)['copy-1'].skinId).toBe('sushi');
  });
});
