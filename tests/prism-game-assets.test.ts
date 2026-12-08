import assert from 'node:assert/strict';
import test from 'node:test';
import { GAME_ASSETS_RESOURCE_ID, loadPrismGameAssets, resetPrismGameAssetsCacheForTests } from '../shared/prism-game-assets.ts';
import { catalogDimension, resetModelCatalogCacheForTests, searchModels } from '../gateway/model-catalog.ts';

const samplePublication = {
  resourceId: GAME_ASSETS_RESOURCE_ID,
  environment: 'dev',
  channel: 'default',
  publicationId: '846ae052-daaf-4983-886f-e24336a4a25a',
  defaultLocale: 'zh-CN',
  content: {
    'zh-CN': {
      pageId: 'game-assets',
      title: 'OpenGame 免费游戏资产库',
      description: '精选 CC0 资产',
      categories: [
        { id: 'texture', name: '无缝贴图', assetType: 'texture', sortWeight: 100, isVisible: true },
        { id: 'audio', name: '游戏音效', assetType: 'audio', sortWeight: 90, isVisible: true },
      ],
      assets: [
        {
          id: 'tex-polyhaven-red-brick',
          name: '红砖墙无缝贴图',
          summary: '写实红砖 PBR 材质',
          categoryId: 'texture',
          assetType: 'texture',
          provider: 'polyhaven',
          author: 'Poly Haven',
          license: 'CC0 1.0',
          sourceUrl: 'https://polyhaven.com/a/red_brick',
          downloadUrl: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/red_brick/red_brick_diff_1k.jpg',
          previewUrl: 'https://cdn.polyhaven.com/asset_img/thumbs/red_brick.png?width=512',
          fileFormat: 'jpg',
          tags: ['砖墙', 'brick'],
          downloadable: true,
          sortWeight: 100,
          isVisible: true,
        },
        {
          id: 'kenney-interface-sounds',
          name: 'Kenney 通用界面音效包',
          summary: '100 条点击与弹窗 UI 音效',
          categoryId: 'audio',
          assetType: 'audio',
          provider: 'kenney',
          author: 'Kenney',
          license: 'CC0 1.0',
          sourceUrl: 'https://kenney.nl/assets/interface-sounds',
          previewUrl: 'https://kenney.nl/media/pages/assets/interface-sounds/preview.png',
          fileFormat: 'zip',
          tags: ['ui', '界面'],
          downloadable: false,
          sortWeight: 90,
          isVisible: true,
        },
      ],
    },
    en: {
      pageId: 'game-assets',
      title: 'OpenGame Free Game Asset Library',
      description: 'Curated CC0 assets',
      categories: [
        { id: 'texture', name: 'Seamless Textures', assetType: 'texture', sortWeight: 100, isVisible: true },
        { id: 'audio', name: 'Game Audio', assetType: 'audio', sortWeight: 90, isVisible: true },
      ],
      assets: [
        {
          id: 'tex-polyhaven-red-brick',
          name: 'Red Brick',
          summary: 'Tileable 1K CC0 PBR texture',
          categoryId: 'texture',
          assetType: 'texture',
          provider: 'polyhaven',
          author: 'Poly Haven',
          license: 'CC0 1.0',
          sourceUrl: 'https://polyhaven.com/a/red_brick',
          downloadUrl: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/red_brick/red_brick_diff_1k.jpg',
          previewUrl: 'https://cdn.polyhaven.com/asset_img/thumbs/red_brick.png?width=512',
          fileFormat: 'jpg',
          tags: ['brick', 'texture'],
          downloadable: true,
          sortWeight: 100,
          isVisible: true,
        },
        {
          id: 'kenney-interface-sounds',
          name: 'Kenney Interface Sounds',
          summary: '100 CC0 UI clicks and feedback sounds',
          categoryId: 'audio',
          assetType: 'audio',
          provider: 'kenney',
          author: 'Kenney',
          license: 'CC0 1.0',
          sourceUrl: 'https://kenney.nl/assets/interface-sounds',
          previewUrl: 'https://kenney.nl/media/pages/assets/interface-sounds/preview.png',
          fileFormat: 'zip',
          tags: ['ui', 'audio'],
          downloadable: false,
          sortWeight: 90,
          isVisible: true,
        },
      ],
    },
  },
};

test('catalogDimension accepts 2d, 3d, texture, and audio', () => {
  assert.equal(catalogDimension(undefined), '3d');
  assert.equal(catalogDimension('2d'), '2d');
  assert.equal(catalogDimension('texture'), 'texture');
  assert.equal(catalogDimension('audio'), 'audio');
  assert.throws(() => catalogDimension('video'));
});

test('loadPrismGameAssets parses localized Prism publication and filters visible items', async () => {
  resetPrismGameAssetsCacheForTests();
  const mockFetch = async () => Response.json(samplePublication);
  const zh = await loadPrismGameAssets({ locale: 'zh-CN', environment: 'dev', fetch: mockFetch as typeof fetch });
  assert.ok(zh);
  assert.equal(zh.assets.length, 2);
  assert.equal(zh.assets[0].name, '红砖墙无缝贴图');

  const en = await loadPrismGameAssets({ locale: 'en', environment: 'dev', fetch: mockFetch as typeof fetch });
  assert.ok(en);
  assert.equal(en.assets[0].name, 'Red Brick');
});

test('searchModels serves Prism CMS audio and texture items by locale', async (t) => {
  resetModelCatalogCacheForTests();
  const prevEnv = process.env.OPENGAME_PRISM_ASSETS_ENV;
  process.env.OPENGAME_PRISM_ASSETS_ENV = 'dev';
  t.after(() => {
    if (prevEnv === undefined) delete process.env.OPENGAME_PRISM_ASSETS_ENV;
    else process.env.OPENGAME_PRISM_ASSETS_ENV = prevEnv;
    resetModelCatalogCacheForTests();
  });

  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = String(input);
    if (url.includes(GAME_ASSETS_RESOURCE_ID)) return Response.json(samplePublication);
    return Response.json({ results: [], providers: [] });
  });

  const audioZh = await searchModels('界面', 'audio', undefined, 'zh-CN');
  assert.equal(audioZh.models.length, 1);
  assert.equal(audioZh.models[0].id, 'cms:kenney-interface-sounds');
  assert.equal(audioZh.models[0].title, 'Kenney 通用界面音效包');
  assert.equal(audioZh.models[0].downloadable, false);

  const texEn = await searchModels('brick', 'texture', undefined, 'en');
  assert.equal(texEn.models.length, 1);
  assert.equal(texEn.models[0].id, 'cms:tex-polyhaven-red-brick');
  assert.equal(texEn.models[0].title, 'Red Brick');
  assert.equal(texEn.models[0].downloadable, true);
});
