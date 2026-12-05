/**
 * Cross-platform engagement & score submission module (`GameBridge.engagement`).
 * Maps to `ytgame.engagement.sendScore({ value })` on YouTube Playables,
 * `wx.setUserCloudStorage` on WeChat, `CrazyGames.SDK.game.happytime()` /
 * `PokiSDK` celebrations, and structured event bus reporting on OpenPaaS / Web.
 */
import type { SdkModule, SdkModuleContext, SdkResult } from '../core/types.ts';

export interface GameBridgeEngagement {
  readonly provider: string;
  submitScore(score: number): Promise<SdkResult<{ score: number }>>;
  celebrate(): void;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

export function createEngagementModule(): SdkModule<'engagement', GameBridgeEngagement> {
  return {
    name: 'engagement',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      const host = ctx.host;
      const provider = ctx.env.host;

      const api: GameBridgeEngagement = {
        get provider() {
          return provider;
        },

        async submitScore(rawScore: number): Promise<SdkResult<{ score: number }>> {
          if (typeof rawScore !== 'number' || !Number.isFinite(rawScore) || rawScore < 0) {
            return { ok: false, provider, code: 'INVALID_SCORE' };
          }
          const score = Math.floor(rawScore);

          if (ctx.env.host === 'youtube' && isObject(host.ytgame) && isObject(host.ytgame.engagement)) {
            const eng = host.ytgame.engagement as Record<string, unknown>;
            if (typeof eng.sendScore === 'function') {
              try {
                await (eng.sendScore as (p: { value: number }) => Promise<void>)({ value: score });
                ctx.emit('engagement', 'score_submitted', { score, provider });
                return { ok: true, provider, data: { score } };
              } catch (err) {
                return { ok: false, provider, code: 'SCORE_SUBMIT_FAILED', message: err instanceof Error ? err.message : String(err) };
              }
            }
          }

          if (ctx.env.host === 'wechat' && isObject(host.wx) && typeof host.wx.setUserCloudStorage === 'function') {
            return new Promise((resolve) => {
              let settled = false;
              const finish = (res: SdkResult<{ score: number }>) => { if (!settled) { settled = true; resolve(res); } };
              try {
                (host.wx as Record<string, (opts: Record<string, unknown>) => void>).setUserCloudStorage({
                  KVDataList: [{ key: 'score', value: String(score) }],
                  success: () => {
                    ctx.emit('engagement', 'score_submitted', { score, provider });
                    finish({ ok: true, provider, data: { score } });
                  },
                  fail: (err?: { errMsg?: string }) => finish({ ok: false, provider, code: 'SCORE_SUBMIT_FAILED', message: err?.errMsg }),
                });
              } catch (err) {
                finish({ ok: false, provider, code: 'SCORE_SUBMIT_FAILED', message: err instanceof Error ? err.message : String(err) });
              }
            });
          }

          ctx.emit('engagement', 'score_submitted', { score, provider });
          return { ok: true, provider, data: { score } };
        },

        celebrate(): void {
          if (ctx.env.host === 'crazygames' && isObject(host.CrazyGames) && isObject(host.CrazyGames.SDK) && isObject(host.CrazyGames.SDK.game)) {
            const invokeHappytime = () => {
              if (isObject(host.CrazyGames) && isObject(host.CrazyGames.SDK) && isObject(host.CrazyGames.SDK.game)) {
                const g = host.CrazyGames.SDK.game as Record<string, unknown>;
                if (typeof g.happytime === 'function') {
                  try { (g.happytime as () => void)(); } catch { /* ignore */ }
                }
              }
            };
            const shared = host.__OM_PORTAL_INIT_PROMISE__ as { host?: string; promise?: Promise<void> } | undefined;
            if (shared && shared.host === 'crazygames' && shared.promise) {
              void shared.promise.then(invokeHappytime, () => {});
            } else {
              invokeHappytime();
            }
          }
          ctx.emit('engagement', 'celebrate', { provider });
        },
      };

      return { api };
    },
  };
}
