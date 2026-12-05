import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import {
  GAME_SDK_ALL_GLOBAL_NAMES,
  GAME_SDK_CONFIG,
  buildCrazyGamesAdsConfig,
  buildCrazyGamesSdkBridgeScript,
  buildTelegramAdsConfig,
  buildTelegramSdkBridgeScript,
  createAdsModule,
  createCrazyGamesAdAdapter,
  createDeviceModule,
  createEngagementModule,
  createGameBridge,
  createMockAdAdapter,
  createPokiAdAdapter,
  createSdkAbortController,
  createShareModule,
  createStorageModule,
  createUiModule,
  createYouTubeAdAdapter,
  detectSdkEnvironment,
  detectSdkHostPlatform,
  extractExecutableScriptTags,
  hasExecutableBridgeScript,
  injectCrazyGamesBridgeHtml,
  injectScriptTagsHtml,
  injectTelegramBridgeHtml,
  installGameBridge,
  installStandardGameBridge,
  isValidAdsgramBlockId,
  maskNonExecutableHtml,
} from '../packages/opengame-sdk/src/index.ts';

test('GAME_SDK_CONFIG mounts OpenDesignGameSDK primary global and preserves compatibility aliases', () => {
  assert.equal(GAME_SDK_CONFIG.globalName, 'OpenDesignGameSDK');
  assert.deepEqual(GAME_SDK_ALL_GLOBAL_NAMES, [
    'OpenDesignGameSDK',
    'OpenGameSDK',
    'GameBridge',
    'OpenGamePlaygama',
  ]);

  const scope: Record<string, unknown> = {};
  const bridge = installGameBridge(createGameBridge({ globalScope: scope }), scope);

  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    assert.equal(scope[name], bridge, `globalThis.${name} should reference the mounted bridge`);
  }
});

test('detectSdkHostPlatform resolves host priority including playgama and detectSdkEnvironment reports preview/prod mode', () => {
  assert.equal(detectSdkHostPlatform({}), 'unknown');
  assert.equal(detectSdkHostPlatform({ window: {}, document: {} }), 'web');
  assert.equal(detectSdkHostPlatform({ bridge: { initialize: async () => {}, advertisement: {} } }), 'playgama');
  assert.equal(detectSdkHostPlatform({ playgamaBridge: { initialize: async () => {}, platform: {} } }), 'playgama');
  // openpaas takes precedence over playgama/wechat if both exist
  assert.equal(detectSdkHostPlatform({ sud: { getContainerInfo: () => ({}) }, bridge: { initialize: async () => {}, advertisement: {} } }), 'openpaas');
  // playgama takes precedence over standard MiniGame/Web portals
  assert.equal(detectSdkHostPlatform({ bridge: { initialize: async () => {}, advertisement: {} }, wx: { getSystemInfoSync: () => ({}) } }), 'playgama');
  assert.equal(detectSdkHostPlatform({ wx: { getSystemInfoSync: () => ({}) } }), 'wechat');
  assert.equal(detectSdkHostPlatform({ tt: { getSystemInfoSync: () => ({}) } }), 'douyin');
  assert.equal(detectSdkHostPlatform({ Telegram: { WebApp: { initData: 'abc', platform: 'ios' } } }), 'telegram');
  assert.equal(detectSdkHostPlatform({ ytgame: { IN_PLAYABLES_ENV: true } }), 'youtube');
  assert.equal(detectSdkHostPlatform({ CrazyGames: { SDK: { ad: {} } } }), 'crazygames');
  assert.equal(detectSdkHostPlatform({ PokiSDK: { rewardedBreak: async () => false } }), 'poki');

  const env = detectSdkEnvironment({
    globalScope: { bridge: { initialize: async () => {}, advertisement: {} } },
    mode: 'preview',
  });
  assert.equal(env.host, 'playgama');
  assert.equal(env.mode, 'preview');
  assert.equal(env.hasDom, false);
});

test('Core kernel AudioGuard, AbortController fallback, lifecycle dispatching, LIFO pause handlers, and event bus', async () => {
  const hostAudioOps: string[] = [];
  const scope: Record<string, unknown> = {
    __OM_AUDIO_GUARD_CTRL__: {
      acquireMute: (reason: string) => hostAudioOps.push(`acquire:${reason}`),
      releaseMute: (reason: string) => hostAudioOps.push(`release:${reason}`),
    },
  };
  let capturedAudio: {
    acquireMute: (source: string) => boolean;
    releaseMute: (source: string) => void;
    isMuted: () => boolean;
  } | null = null;
  const bridge = createGameBridge({ globalScope: scope }).use({
    name: 'audioProbe',
    setup: (ctx) => {
      capturedAudio = ctx.audio;
      return { api: ctx.audio };
    },
  });

  // Ref-counted AudioGuard lock across concurrent callers
  assert.ok(capturedAudio);
  assert.equal(capturedAudio.isMuted(), false);
  capturedAudio.acquireMute('ads');
  capturedAudio.acquireMute('host_suspend');
  assert.equal(capturedAudio.isMuted(), true);
  capturedAudio.releaseMute('ads');
  assert.equal(capturedAudio.isMuted(), true);
  capturedAudio.releaseMute('host_suspend');
  assert.equal(capturedAudio.isMuted(), false);
  assert.deepEqual(hostAudioOps, [
    'acquire:ads',
    'acquire:host_suspend',
    'release:ads',
    'release:host_suspend',
  ]);

  // AbortController fallback
  const abortCtrl = createSdkAbortController();
  let abortFired = 0;
  abortCtrl.signal.addEventListener('abort', () => {
    abortFired += 1;
  }, { once: true });
  abortCtrl.abort();
  assert.equal(abortCtrl.signal.aborted, true);
  assert.equal(abortFired, 1);

  // Lifecycle & event bus
  const receivedEvents: string[] = [];
  const off = bridge.onEvent((ev) => {
    if (ev.module === 'core') receivedEvents.push(ev.type);
  });
  bridge.lifecycle.ready();
  bridge.lifecycle.ready(); // idempotent ready() should emit firstFrameReady + ready only once
  bridge.lifecycle.gameplayStart();
  bridge.lifecycle.gameplayStop();
  assert.deepEqual(receivedEvents, ['firstFrameReady', 'ready', 'gameplayStart', 'gameplayStop']);
  off();

  // Mock adapter + LIFO pause ordering
  const mock = createMockAdAdapter({ mode: 'rewarded' });
  bridge.use(createAdsModule({ adapter: mock.adapter }));
  const order: string[] = [];
  bridge.setPauseHandler({
    onPause: () => order.push('g:pause'),
    onResume: () => order.push('g:resume'),
  });
  const adRes = await bridge.ads.showRewarded('revive', {
    onPause: () => order.push('c:pause'),
    onResume: () => order.push('c:resume'),
  });
  assert.equal(adRes.rewarded, true);
  assert.deepEqual(order, ['g:pause', 'c:pause', 'c:resume', 'g:resume']);
});

test('CrazyGames zero-ID adapter + installStandardGameBridge: deferred pause, premature reward guard, cooldown, happytime', async () => {
  const lifecycleCalls: string[] = [];
  const pauseLog: string[] = [];
  const mutes: string[] = [];
  const unmutes: string[] = [];
  let initCalls = 0;
  let behavior: 'unfilled' | 'reward' | 'premature' | 'cooldown' | 'midgame' = 'unfilled';

  const scope: Record<string, unknown> = {
    __OM_AUDIO_GUARD_CTRL__: {
      acquireMute: (reason: string) => mutes.push(reason),
      releaseMute: (reason: string) => unmutes.push(reason),
    },
    CrazyGames: {
      SDK: {
        init: async () => {
          initCalls += 1;
        },
        game: {
          gameplayStart: () => lifecycleCalls.push('start'),
          gameplayStop: () => lifecycleCalls.push('stop'),
          happytime: () => lifecycleCalls.push('happytime'),
        },
        ad: {
          requestAd(
            type: 'rewarded' | 'midgame',
            callbacks: {
              adStarted?: () => void;
              adFinished?: () => void;
              adError?: (error: unknown, errorData?: unknown) => void;
            },
          ) {
            if (behavior === 'unfilled') {
              callbacks.adError?.({ code: 'unfilled' });
              return;
            }
            if (behavior === 'cooldown') {
              callbacks.adError?.({ code: 'cooldown' });
              return;
            }
            if (behavior === 'premature') {
              // Premature adFinished without adStarted must refuse reward.
              callbacks.adFinished?.();
              return;
            }
            if (type === 'midgame' || behavior === 'reward') {
              callbacks.adStarted?.();
              callbacks.adFinished?.();
            }
          },
        },
      },
    },
  };

  const bridge = installStandardGameBridge({ globalScope: scope });
  assert.equal(scope.OpenDesignGameSDK, bridge);
  assert.equal(scope.GameBridge, bridge);

  bridge.lifecycle.gameplayStart();
  bridge.engagement.celebrate();
  bridge.lifecycle.gameplayStop();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(lifecycleCalls, ['start', 'stop', 'happytime']);
  assert.equal(bridge.ads.provider, 'crazygames');
  assert.equal(bridge.ads.isAvailable('revive', 'rewarded'), true);

  // 1. Unfilled must NOT flicker pause or mute (deferPauseUntilStart: true)
  behavior = 'unfilled';
  const rUnfilled = await bridge.ads.showRewarded('revive', {
    onPause: () => pauseLog.push('pause'),
    onResume: () => pauseLog.push('resume'),
  });
  assert.deepEqual(rUnfilled, {
    ok: false,
    rewarded: false,
    status: 'unavailable',
    provider: 'crazygames',
    code: 'CRAZYGAMES_UNFILLED',
  });
  assert.deepEqual(pauseLog, []);
  assert.deepEqual(mutes, []);

  // 2. Rewarded happy path (init only called once)
  behavior = 'reward';
  const rOk = await bridge.ads.showRewarded('revive', {
    onPause: () => pauseLog.push('pause'),
    onResume: () => pauseLog.push('resume'),
  });
  assert.deepEqual(rOk, { ok: true, rewarded: true, status: 'rewarded', provider: 'crazygames' });
  assert.equal(initCalls, 1);
  assert.deepEqual(pauseLog, ['pause', 'resume']);
  assert.deepEqual(mutes, ['ads']);
  assert.deepEqual(unmutes, ['ads']);

  // 3. Premature adFinished without adStarted must refuse reward
  behavior = 'premature';
  const rPremature = await bridge.ads.showRewarded('revive');
  assert.equal(rPremature.rewarded, false);
  assert.equal(rPremature.status, 'dismissed');

  // 4. Cooldown & midgame
  behavior = 'cooldown';
  const rCool = await bridge.ads.showInterstitial('stage_clear');
  assert.equal(rCool.status, 'cooldown');
  behavior = 'midgame';
  const rMid = await bridge.ads.showInterstitial('stage_clear');
  assert.deepEqual(rMid, { ok: true, rewarded: false, status: 'completed', provider: 'crazygames' });

  bridge.dispose();
});

test('Poki zero-adUnitId adapter: deferPauseUntilStart, managesInterstitialCooldown, strict reward gating, adblock fallback', async () => {
  const pauseLog: string[] = [];
  let rewardedMode: 'win' | 'dismiss' | 'nofill' = 'nofill';
  let commercialStarted = false;

  const scope: Record<string, unknown> = {
    PokiSDK: {
      init: async () => {},
      gameLoadingFinished() {},
      gameplayStart() {},
      gameplayStop() {},
      async rewardedBreak(onStart?: () => void) {
        if (rewardedMode === 'nofill') return false;
        onStart?.();
        return rewardedMode === 'win';
      },
      async commercialBreak(onStart?: () => void) {
        if (commercialStarted) onStart?.();
      },
    },
  };

  const bridge = createGameBridge({ globalScope: scope }).use(
    createAdsModule({
      adapter: createPokiAdAdapter({ globalScope: scope }),
      placements: [{ id: 'stage', kind: 'interstitial', label: 'Stage', minIntervalSec: 60 }],
    }),
  );

  // No-fill never pauses
  const rNoFill = await bridge.ads.showRewarded('revive', {
    onPause: () => pauseLog.push('p'),
    onResume: () => pauseLog.push('r'),
  });
  assert.equal(rNoFill.status, 'unavailable');
  assert.deepEqual(pauseLog, []);

  // Dismissed after start
  rewardedMode = 'dismiss';
  const rDismiss = await bridge.ads.showRewarded('revive', {
    onPause: () => pauseLog.push('p'),
    onResume: () => pauseLog.push('r'),
  });
  assert.equal(rDismiss.status, 'dismissed');
  assert.equal(rDismiss.rewarded, false);
  assert.deepEqual(pauseLog, ['p', 'r']);

  // Rewarded
  rewardedMode = 'win';
  const rWin = await bridge.ads.showRewarded('revive');
  assert.deepEqual(rWin, { ok: true, rewarded: true, status: 'rewarded', provider: 'poki' });

  // Poki manages its own interstitial cooldown (second call NOT blocked locally)
  commercialStarted = true;
  const c1 = await bridge.ads.showInterstitial('stage');
  const c2 = await bridge.ads.showInterstitial('stage');
  assert.equal(c1.status, 'completed');
  assert.equal(c2.status, 'completed');

  commercialStarted = false;
  const cSkipped = await bridge.ads.showInterstitial('stage');
  assert.equal(cSkipped.status, 'cooldown');

  // Adblock on init() degrades cleanly
  const blockedBridge = createGameBridge({
    globalScope: {
      PokiSDK: {
        init: async () => {
          throw new Error('adblock');
        },
        rewardedBreak: async () => true,
        commercialBreak: async () => {},
      },
    },
  }).use(createAdsModule());
  const rBlocked = await blockedBridge.ads.showRewarded('revive');
  assert.equal(rBlocked.status, 'unavailable');
  assert.equal(rBlocked.code, 'POKI_ADBLOCK');
});

test('YouTube Playables: lifecycle, ads, cloud storage load-before-save guard, and sendScore', async () => {
  const seededCloud = {
    'og:level': '7',
    'og:coins': '10',
    externalHostKey: { keep: true },
    'other-ns:score': '42',
  };
  let cloudBlob = JSON.stringify(seededCloud);
  let saveCalls = 0;
  let failLoad = false;
  let sentScore = -1;
  const calls: string[] = [];

  const ytgame = {
    IN_PLAYABLES_ENV: true,
    game: {
      firstFrameReady: () => calls.push('firstFrameReady'),
      gameReady: () => calls.push('gameReady'),
      loadData: async () => {
        if (failLoad) throw new Error('network');
        return cloudBlob;
      },
      saveData: async (data: string) => {
        saveCalls += 1;
        cloudBlob = data;
      },
    },
    ads: {
      requestRewardedAd: async (id?: string) => {
        calls.push(`reward:${id}`);
        return true;
      },
      requestInterstitialAd: async () => {
        calls.push('interstitial');
      },
    },
    engagement: {
      sendScore: async ({ value }: { value: number }) => {
        sentScore = value;
      },
    },
    system: {
      isAudioEnabled: () => true,
      onAudioEnabledChange: () => () => {},
      onPause: () => () => {},
      onResume: () => () => {},
    },
  };

  const scope: Record<string, unknown> = { ytgame };
  const bridge = createGameBridge({ globalScope: scope })
    .use(createAdsModule({ adapter: createYouTubeAdAdapter({ globalScope: scope }) }))
    .use(createStorageModule())
    .use(createEngagementModule());

  // Set BEFORE get must hydrate first and preserve unrelated host namespace keys while writing `coins`
  const setRes = await bridge.storage.set('coins', '250');
  assert.equal(setRes.ok, true);
  assert.equal(saveCalls, 1);
  assert.deepEqual(JSON.parse(cloudBlob), { ...seededCloud, 'og:coins': '250' });
  assert.equal(await bridge.storage.get('level'), '7');

  // Failed hydration on fresh bridge must NOT clobber cloud data
  failLoad = true;
  const freshBridge = createGameBridge({ globalScope: scope }).use(createStorageModule());
  const failedWrite = await freshBridge.storage.set('coins', '999');
  assert.equal(failedWrite.ok, false);
  assert.equal(saveCalls, 1);
  assert.deepEqual(JSON.parse(cloudBlob), { ...seededCloud, 'og:coins': '250' });

  // Failed saveData() must NOT leak unpersisted mutation into the next successful save
  let failSaveOnce = true;
  const origSave = ytgame.game.saveData;
  ytgame.game.saveData = async (data: string) => {
    if (failSaveOnce) {
      failSaveOnce = false;
      throw new Error('quota_transient');
    }
    return origSave(data);
  };
  const rejectedCoins = await bridge.storage.set('coins', '9999');
  assert.equal(rejectedCoins.ok, false);
  const nextLevel = await bridge.storage.set('level', '8');
  assert.equal(nextLevel.ok, true);
  assert.deepEqual(JSON.parse(cloudBlob), { ...seededCloud, 'og:level': '8', 'og:coins': '250' });
  ytgame.game.saveData = origSave;

  // clear() must delete only SDK-namespaced keys and keep unrelated host / other-namespace entries
  const clearRes = await bridge.storage.clear();
  assert.equal(clearRes.ok, true);
  assert.deepEqual(JSON.parse(cloudBlob), { externalHostKey: { keep: true }, 'other-ns:score': '42' });
  assert.equal(await bridge.storage.get('level'), null);
  assert.equal(await bridge.storage.get('coins'), null);

  // YouTube requestRewardedAd must strictly require affirmative `true`
  const ytDenyBridge = createGameBridge({
    globalScope: {
      ytgame: {
        IN_PLAYABLES_ENV: true,
        ads: {
          requestRewardedAd: async () => undefined as unknown as boolean,
        },
      },
    },
  }).use(createAdsModule());
  const deniedYt = await ytDenyBridge.ads.showRewarded('revive');
  assert.equal(deniedYt.rewarded, false);
  assert.equal(deniedYt.status, 'dismissed');

  // Lifecycle & ads & score
  bridge.lifecycle.ready();
  assert.deepEqual(calls.slice(0, 2), ['firstFrameReady', 'gameReady']);
  const rReward = await bridge.ads.showRewarded('revive');
  assert.deepEqual(rReward, { ok: true, rewarded: true, status: 'rewarded', provider: 'youtube' });
  const rInter = await bridge.ads.showInterstitial('stage');
  assert.deepEqual(rInter, { ok: true, rewarded: false, status: 'completed', provider: 'youtube' });
  const scoreRes = await bridge.engagement.submitScore(1280.9);
  assert.deepEqual(scoreRes, { ok: true, provider: 'youtube', data: { score: 1280 } });
  assert.equal(sentScore, 1280);
});

test('Export bridges run in JSDOM with OpenDesignGameSDK primary global + aliases: CrazyGames and Telegram Adsgram', async () => {
  // 1. CrazyGames export bridge + HTML injection
  const cgConfig = buildCrazyGamesAdsConfig({
    placements: [{ id: 'revive', kind: 'rewarded', label: 'Revive' }],
  });
  assert.equal(cgConfig.zeroAdUnitId, true);
  const cgHtml = injectCrazyGamesBridgeHtml('<!doctype html><html><head></head><body></body></html>');
  assert.match(cgHtml, /data-om-crazygames-sdk="1" src="https:\/\/sdk\.crazygames\.com\/crazygames-sdk-v3\.js"/);
  assert.match(cgHtml, /data-om-crazygames-bridge="1" src="\.\/crazygames-sdk-bridge\.js"/);
  assert.equal(injectCrazyGamesBridgeHtml(cgHtml), cgHtml);
  assert.throws(() => injectCrazyGamesBridgeHtml('<html></html>', { bridgePath: 'javascript:alert(1)' }));

  const cgScript = buildCrazyGamesSdkBridgeScript({ placements: cgConfig.placements });
  const cgDom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'dangerously',
    url: 'https://games.crazygames.com/play',
  });
  try {
    let happytimeCalls = 0;
    const cgWin = cgDom.window as unknown as Record<string, any>;
    cgWin.CrazyGames = {
      SDK: {
        init: async () => {},
        game: {
          gameplayStart() {},
          gameplayStop() {},
          happytime() {
            happytimeCalls += 1;
          },
        },
        ad: {
          requestAd(_type: string, cbs: { adStarted?: () => void; adFinished?: () => void }) {
            cbs.adStarted?.();
            cbs.adFinished?.();
          },
        },
      },
    };
    cgDom.window.eval(cgScript);

    assert.ok(cgWin.OpenDesignGameSDK);
    assert.equal(cgWin.OpenGameSDK, cgWin.OpenDesignGameSDK);
    assert.equal(cgWin.GameBridge, cgWin.OpenDesignGameSDK);
    assert.equal(cgWin.OpenGamePlaygama, cgWin.OpenDesignGameSDK);
    assert.equal(cgWin.OpenDesignGameSDK.ads.provider, 'crazygames');

    const cgRes = await cgWin.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(cgRes.rewarded, true);
    cgWin.OpenDesignGameSDK.engagement.celebrate();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(happytimeCalls, 1);
  } finally {
    cgDom.window.close();
  }

  // 2. Telegram Mini App + Adsgram export bridge + HTML injection
  assert.equal(isValidAdsgramBlockId('1234', 'rewarded'), true);
  assert.equal(isValidAdsgramBlockId('int-5678', 'interstitial'), true);
  assert.equal(isValidAdsgramBlockId('int-5678', 'rewarded'), false);

  const tgConfig = buildTelegramAdsConfig({
    placements: [
      { id: 'revive', kind: 'rewarded', label: 'Revive' },
      { id: 'level_end', kind: 'interstitial', label: 'Level End' },
    ],
    blockIds: { revive: '1234', level_end: 'int-5678' },
  });
  assert.deepEqual(tgConfig.blockIds, { revive: '1234', level_end: 'int-5678' });
  const tgHtml = injectTelegramBridgeHtml('<!doctype html><html><head></head><body></body></html>');
  assert.match(tgHtml, /telegram-web-app\.js/);
  assert.match(tgHtml, /sad\.min\.js/);
  assert.match(tgHtml, /telegram-sdk-bridge\.js/);
  assert.equal(injectTelegramBridgeHtml(tgHtml), tgHtml);

  const tgScript = buildTelegramSdkBridgeScript(tgConfig);
  const tgDom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'dangerously' });
  try {
    const haptics: string[] = [];
    const tgWin = tgDom.window as unknown as Record<string, any>;
    tgWin.Telegram = {
      WebApp: {
        initData: 'query_id=1',
        platform: 'ios',
        ready() {},
        expand() {},
        HapticFeedback: {
          impactOccurred: (style: string) => haptics.push(style),
        },
      },
    };
    tgWin.Adsgram = {
      init: ({ blockId }: { blockId: string }) => ({
        show: async () => (blockId === '1234' || blockId === 'int-5678' ? { done: true } : { done: false }),
      }),
    };
    tgDom.window.eval(tgScript);

    assert.ok(tgWin.OpenDesignGameSDK);
    assert.equal(tgWin.GameBridge, tgWin.OpenDesignGameSDK);
    assert.equal(tgWin.OpenDesignGameSDK.ads.provider, 'adsgram');

    const rReward = await tgWin.OpenDesignGameSDK.ads.showRewarded('revive');
    assert.equal(rReward.ok, true);
    assert.equal(rReward.rewarded, true);

    const rInter = await tgWin.OpenDesignGameSDK.ads.showInterstitial('level_end');
    assert.equal(rInter.ok, true);
    assert.equal(rInter.status, 'completed');

    tgWin.OpenDesignGameSDK.device.vibrate('medium');
    assert.deepEqual(haptics, ['medium']);
  } finally {
    tgDom.window.close();
  }
});

test('Web fallback modules (storage/device/share/ui/engagement) and pure zero-Node-builtin package boundary', async () => {
  const mem = new Map<string, string>();
  const scope: Record<string, unknown> = {
    document: {},
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => mem.set(k, v),
      removeItem: (k: string) => mem.delete(k),
      clear: () => mem.clear(),
      key: (i: number) => [...mem.keys()][i] ?? null,
      get length() {
        return mem.size;
      },
    },
    innerWidth: 375,
    innerHeight: 667,
    devicePixelRatio: 2,
  };
  scope.window = scope;

  const bridge = createGameBridge({ globalScope: scope })
    .use(createStorageModule())
    .use(createDeviceModule())
    .use(createShareModule())
    .use(createUiModule())
    .use(createEngagementModule());

  await bridge.storage.set('best_score', '120');
  assert.equal(await bridge.storage.get('best_score'), '120');
  await bridge.storage.setJson('prefs', { sound: true });
  assert.deepEqual(await bridge.storage.getJson('prefs', { sound: false }), { sound: true });
  await bridge.storage.remove('best_score');
  assert.equal(await bridge.storage.get('best_score'), null);

  const vp = bridge.device.getViewport();
  assert.equal(vp.width, 375);
  assert.equal(vp.height, 667);

  const toastRes = await bridge.ui.showToast({ title: 'Saved' });
  assert.equal(toastRes.provider, 'web');

  const shareRes = await bridge.share.share({ title: 'Play now' });
  assert.equal(shareRes.provider, 'web');

  const scoreRes = await bridge.engagement.submitScore(900);
  assert.equal(scoreRes.ok, true);

  // Verify packages/opengame-sdk/src/** has zero Node built-ins and zero Studio/Gateway imports
  const sdkRoot = path.resolve(import.meta.dirname, '..', 'packages', 'opengame-sdk', 'src');
  const walk = async (dir: string): Promise<string[]> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const out: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await walk(full)));
      else if (entry.name.endsWith('.ts')) out.push(full);
    }
    return out;
  };
  const files = await walk(sdkRoot);
  assert.ok(files.length >= 15);
  for (const file of files) {
    const content = await fs.readFile(file, 'utf8');
    assert.doesNotMatch(content, /from\s+['"]node:/, `${file} must not import node: built-ins`);
    assert.doesNotMatch(content, /from\s+['"][^'"]*(?:studio|gateway)\//, `${file} must not import studio/gateway`);
  }
});

test('installStandardGameBridge preserves preinstalled Studio preview mock ads and forwards lifecycle', async () => {
  const lifecycleCalls: string[] = [];
  const mockAds = {
    provider: 'mock',
    showRewarded: async (placement: string) => ({ ok: true, rewarded: placement === 'revive', status: 'rewarded' as const, provider: 'mock' }),
    showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed' as const, provider: 'mock' }),
    isAvailable: () => true,
    showBanner: async () => ({ ok: true, rewarded: false, status: 'completed' as const, provider: 'mock' }),
    hideBanner: () => {},
    setPauseHandler: () => {},
    trackButtonShown: () => {},
    onEvent: () => () => {},
  };
  const preinstalled = {
    ads: mockAds,
    lifecycle: {
      firstFrameReady: () => lifecycleCalls.push('firstFrameReady'),
      ready: () => lifecycleCalls.push('ready'),
      gameplayStart: () => lifecycleCalls.push('gameplayStart'),
      gameplayStop: () => lifecycleCalls.push('gameplayStop'),
    },
  };
  const scope: Record<string, unknown> = {
    __omGameAdsMockInstalled: true,
    __OM_ADS_TEST__: { getMode: () => 'rewarded' },
    OpenDesignGameSDK: preinstalled,
  };

  const bridge = installStandardGameBridge({ globalScope: scope });
  assert.equal(bridge.env.mode, 'preview');
  assert.equal(bridge.ads.provider, 'mock');
  assert.equal(bridge.ads, mockAds);
  const res = await bridge.ads.showRewarded('revive');
  assert.equal(res.rewarded, true);

  bridge.lifecycle.ready();
  bridge.lifecycle.gameplayStart();
  bridge.lifecycle.gameplayStop();
  assert.deepEqual(lifecycleCalls, ['firstFrameReady', 'ready', 'gameplayStart', 'gameplayStop']);

  for (const name of GAME_SDK_ALL_GLOBAL_NAMES) {
    assert.equal(scope[name], bridge);
    assert.equal((scope[name] as { ads: { provider: string } }).ads.provider, 'mock');
  }
});

test('detectSdkHostPlatform detects pre-init Playgama Bridge v2.5.0 and hasExecutableBridgeScript ignores data-src', () => {
  assert.equal(
    detectSdkHostPlatform({
      bridge: {
        isInitialized: false,
        initialize: async () => {},
        EVENT_NAME: { REWARDED_STATE_CHANGED: 'rewarded_state_changed' },
      },
    }),
    'playgama',
  );
  assert.equal(
    detectSdkHostPlatform({
      __omPlaygamaBridgeInstalled: true,
    }),
    'playgama',
  );
  assert.equal(
    hasExecutableBridgeScript(
      '<script data-src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script>',
      'https://bridge.playgama.com/v2/stable/playgama-bridge.js',
    ),
    false,
  );
});

test('installStandardGameBridge preserves preinstalled mock storage and Playgama export ads + storage', async () => {
  const mockStore = new Map<string, string>();
  const mockScope: Record<string, unknown> = {
    __omGameAdsMockInstalled: true,
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    },
    OpenDesignGameSDK: {
      ads: {
        provider: 'mock',
        showRewarded: async () => ({ ok: true, rewarded: true, status: 'rewarded', provider: 'mock' }),
        showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'mock' }),
        isAvailable: () => true,
        showBanner: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'mock' }),
        hideBanner: () => {},
        setPauseHandler: () => {},
        trackButtonShown: () => {},
        onEvent: () => () => {},
      },
      storage: {
        provider: 'mock',
        get: async (k: string) => mockStore.get(k) ?? null,
        set: async (k: string, v: string) => { mockStore.set(k, v); return { ok: true, provider: 'mock' }; },
        remove: async (k: string) => { mockStore.delete(k); return { ok: true, provider: 'mock' }; },
        clear: async () => { mockStore.clear(); return { ok: true, provider: 'mock' }; },
      },
    },
  };
  await (mockScope.OpenDesignGameSDK as { storage: { set: (k: string, v: string) => Promise<unknown> } }).storage.set('level', '42');
  const mockInstalled = installStandardGameBridge({ globalScope: mockScope });
  assert.equal(mockInstalled.storage.provider, 'mock');
  assert.equal(await mockInstalled.storage.get('level'), '42');
  await mockInstalled.storage.setJson('prefs', { sound: false });
  assert.deepEqual(await mockInstalled.storage.getJson('prefs', { sound: true }), { sound: false });

  // Preinstalled Playgama bridge + storage must survive installStandardGameBridge even before bridge.initialize() completes
  const pgLifecycle: string[] = [];
  const pgHostStore = new Map<string, string>();
  let storageProvider = 'local';
  const pgScope: Record<string, unknown> = {
    __omPlaygamaBridgeInstalled: true,
    bridge: {
      isInitialized: false,
      initialize: async () => { storageProvider = 'playgama'; },
      EVENT_NAME: { REWARDED_STATE_CHANGED: 'rewarded_state_changed' },
    },
    localStorage: mockScope.localStorage,
    OpenDesignGameSDK: {
      ads: {
        provider: 'playgama',
        showRewarded: async () => ({ ok: true, rewarded: true, status: 'rewarded', provider: 'playgama' }),
        showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        isAvailable: () => true,
        showBanner: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        hideBanner: () => {},
        setPauseHandler: () => {},
        trackButtonShown: () => {},
        onEvent: () => () => {},
      },
      lifecycle: {
        firstFrameReady: () => pgLifecycle.push('firstFrameReady'),
        ready: () => pgLifecycle.push('ready'),
        gameplayStart: () => pgLifecycle.push('gameplayStart'),
        gameplayStop: () => pgLifecycle.push('gameplayStop'),
      },
      storage: {
        get provider() { return storageProvider; },
        get: async (k: string) => pgHostStore.get(k) ?? null,
        set: async (k: string, v: string) => { pgHostStore.set(k, v); return { ok: true, provider: storageProvider }; },
        remove: async (k: string) => { pgHostStore.delete(k); return { ok: true, provider: storageProvider }; },
        clear: async () => { pgHostStore.clear(); return { ok: true, provider: storageProvider }; },
      },
    },
  };
  const pgInstalled = installStandardGameBridge({ globalScope: pgScope });
  assert.equal(pgInstalled.env.host, 'playgama');
  assert.equal(pgInstalled.ads.provider, 'playgama');
  assert.equal(pgInstalled.storage.provider, 'local');
  storageProvider = 'playgama';
  assert.equal(pgInstalled.storage.provider, 'playgama');
  await pgInstalled.storage.set('score', '99');
  assert.equal(await pgInstalled.storage.get('score'), '99');
  pgInstalled.lifecycle.ready();
  assert.ok(pgLifecycle.includes('ready'));
});

test('hasExecutableBridgeScript masks RCDATA containers and installStandardGameBridge retries failed ready()', async () => {
  const cdnUrl = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
  assert.equal(
    hasExecutableBridgeScript(`<textarea><script src="${cdnUrl}"></script></textarea>`, cdnUrl),
    false,
  );
  assert.equal(
    hasExecutableBridgeScript(`<title><script src="${cdnUrl}"></script></title>`, cdnUrl),
    false,
  );
  assert.equal(
    hasExecutableBridgeScript(`<iframe src="https://evil.example"><script src="${cdnUrl}"></script></iframe>`, cdnUrl),
    false,
  );

  // Preinstalled bridge whose ready() fails first (isReadySent() === false) must retry when sdk.lifecycle.ready() is called again
  let readyAttempts = 0;
  let hostReadySent = false;
  let succeedNextReady = false;
  const scope: Record<string, unknown> = {
    __omPlaygamaBridgeInstalled: true,
    OpenDesignGameSDK: {
      ads: {
        provider: 'playgama',
        showRewarded: async () => ({ ok: true, rewarded: true, status: 'rewarded', provider: 'playgama' }),
        showInterstitial: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        isAvailable: () => true,
        showBanner: async () => ({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' }),
        hideBanner: () => {},
        setPauseHandler: () => {},
        trackButtonShown: () => {},
        onEvent: () => () => {},
      },
      lifecycle: {
        firstFrameReady: async () => {},
        isReadySent: () => hostReadySent,
        ready: async () => {
          readyAttempts += 1;
          if (!succeedNextReady) return;
          hostReadySent = true;
        },
        gameplayStart: () => {},
        gameplayStop: () => {},
      },
    },
  };
  const sdk = installStandardGameBridge({ globalScope: scope });
  sdk.lifecycle.ready();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(readyAttempts, 1);
  assert.equal(hostReadySent, false);

  succeedNextReady = true;
  sdk.lifecycle.ready();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(readyAttempts, 2);
  assert.equal(hostReadySent, true);

  sdk.lifecycle.ready();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(readyAttempts, 2);
});

test('maskNonExecutableHtml handles nested template/noscript and script strings containing <textarea>', () => {
  const cdnUrl = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
  const nestedTemplate = `<template><template>inner</template><script src="${cdnUrl}"></script></template>`;
  assert.equal(hasExecutableBridgeScript(nestedTemplate, cdnUrl), false);
  assert.equal(maskNonExecutableHtml(nestedTemplate).length, nestedTemplate.length);

  const nestedNoscript = `<noscript><noscript>inner</noscript><script src="${cdnUrl}"></script></noscript>`;
  assert.equal(hasExecutableBridgeScript(nestedNoscript, cdnUrl), false);

  const scriptWithTextareaLiteral = '<script>const s = "<textarea>";</script><img src="https://evil.example/a.png">';
  const masked = maskNonExecutableHtml(scriptWithTextareaLiteral);
  assert.equal(masked.length, scriptWithTextareaLiteral.length);
  assert.ok(masked.includes('<img src="https://evil.example/a.png">'));
});

test('extractExecutableScriptTags and hasExecutableBridgeScript ignore <script src> literals inside inline JS strings', () => {
  const cdnUrl = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
  const htmlWithStringScript = `
    <script>
      const hint = '<script src="${cdnUrl}">';
      const escaped = '<script src="${cdnUrl}"><\\/script>';
    </script>
    <div id="root"></div>
  `;
  assert.equal(hasExecutableBridgeScript(htmlWithStringScript, cdnUrl), false);
  const tags = extractExecutableScriptTags(htmlWithStringScript);
  assert.equal(tags.length, 1);
  assert.equal(tags[0].attrs.trim(), '');

  const htmlWithRealAfterString = `${htmlWithStringScript}\n<script src="${cdnUrl}"></script>`;
  assert.equal(hasExecutableBridgeScript(htmlWithRealAfterString, cdnUrl), true);
  assert.equal(extractExecutableScriptTags(htmlWithRealAfterString).length, 2);
});

test('ui.showModal settles with UI_DISPOSED and removes its scrim when the bridge is disposed', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const doc = dom.window.document as unknown as Document;
  const scope: Record<string, unknown> = { document: doc, window: dom.window };
  const bridge = createGameBridge({ globalScope: scope }).use(createUiModule());

  const pendingModal = bridge.ui.showModal({ title: 'Quit?', content: 'Progress will be lost' });
  assert.equal(doc.querySelectorAll('[data-og-sdk-modal]').length, 1);

  bridge.dispose();
  assert.deepEqual(await pendingModal, {
    ok: false,
    provider: 'web',
    code: 'UI_DISPOSED',
    data: { confirmed: false },
  });
  assert.equal(doc.querySelectorAll('[data-og-sdk-modal]').length, 0);

  // A disposed bridge must not open a new modal or leave a hanging promise.
  assert.deepEqual(await bridge.ui.showModal({ title: 'Again' }), {
    ok: false,
    provider: 'web',
    code: 'UI_DISPOSED',
    data: { confirmed: false },
  });
  assert.equal(doc.querySelectorAll('[data-og-sdk-modal]').length, 0);
  dom.window.close();
});

test('injectScriptTagsHtml anchors after the real <body> instead of tag text inside an inline script string', () => {
  const html = '<!doctype html><script>var t = "<head><body>";</script><body></body>';
  const injected = injectScriptTagsHtml(html, [{ markerAttr: 'data-om-test-bridge', src: './bridge.js' }]);
  assert.equal(
    injected,
    '<!doctype html><script>var t = "<head><body>";</script><body>\n'
      + '<script data-om-test-bridge="1" src="./bridge.js"></script></body>',
  );
  assert.ok(injected.indexOf('data-om-test-bridge') > injected.indexOf('";</script>'));
});
