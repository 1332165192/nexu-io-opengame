import { afterEach, describe, expect, it } from 'vitest';
import { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform } from './platforms';
import {
  FEATURED_PUBLISH_TARGETS,
  readWindowIpCountry,
  resolvePublishMarket,
  visiblePublishPlatformIds,
} from './publishAudience';

describe('publishAudience', () => {
  afterEach(() => {
    delete (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__;
  });

  it('always resolves Simplified Chinese UI to cn even with an overseas IP or timezone', () => {
    expect(resolvePublishMarket('zh-CN', { ipCountry: 'US', timeZone: 'America/New_York', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('zh', { ipCountry: 'JP', timeZone: 'Asia/Tokyo', languages: ['ja-JP'] })).toBe('cn');
    expect(resolvePublishMarket('zh-Hans', { ipCountry: 'DE', timeZone: 'Europe/Berlin', languages: ['de-DE'] })).toBe('cn');
  });

  it('uses server-injected IP country header first for non-Chinese UI', () => {
    expect(resolvePublishMarket('en', { ipCountry: 'US', timeZone: 'Asia/Shanghai', languages: ['zh-CN'] })).toBe('global');
    expect(resolvePublishMarket('en', { ipCountry: 'JP', timeZone: 'Asia/Shanghai', languages: ['zh-CN'] })).toBe('global');
    expect(resolvePublishMarket('en', { ipCountry: 'CN', timeZone: 'America/Los_Angeles', languages: ['en-US'] })).toBe('cn');

    // Cloudflare unknown/Tor sentinel codes are ignored and fall through to timezone.
    expect(resolvePublishMarket('en', { ipCountry: 'XX', timeZone: 'Asia/Shanghai', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: 'T1', timeZone: 'Europe/London', languages: ['en-GB'] })).toBe('global');
  });

  it('reads window.__OM_IP_COUNTRY__ when env.ipCountry is omitted', () => {
    (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'DE';
    expect(readWindowIpCountry()).toBe('DE');
    expect(resolvePublishMarket('en', { timeZone: 'Asia/Shanghai', languages: ['zh-CN'] })).toBe('global');

    (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'cn';
    expect(readWindowIpCountry()).toBe('CN');
    expect(resolvePublishMarket('en', { timeZone: 'America/New_York', languages: ['en-US'] })).toBe('cn');
  });

  it('uses browser IANA timezone when no IP country is provided', () => {
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'Asia/Shanghai', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'Asia/Chongqing', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'America/New_York', languages: ['en-US'] })).toBe('global');
    expect(resolvePublishMarket('ja', { ipCountry: null, timeZone: 'Asia/Tokyo', languages: ['ja-JP'] })).toBe('global');
    expect(resolvePublishMarket('ko', { ipCountry: null, timeZone: 'Asia/Seoul', languages: ['ko-KR'] })).toBe('global');
    expect(resolvePublishMarket('de', { ipCountry: null, timeZone: 'Europe/Berlin', languages: ['de-DE'] })).toBe('global');
  });

  it('falls back to browser languages and defaults to global when timezone is UTC/unavailable', () => {
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'UTC', languages: ['zh-CN', 'en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'UTC', languages: ['en-CN'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'UTC', languages: ['en-US'] })).toBe('global');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: null, languages: [] })).toBe('global');
  });

  it('hides China store platforms for global market and keeps all platforms for cn market', () => {
    const cnIds = visiblePublishPlatformIds('cn');
    expect(cnIds).toEqual([...ENABLED_PUBLISH_PLATFORMS]);

    const globalIds = visiblePublishPlatformIds('global');
    expect(globalIds).toEqual(['itch', 'telegram']);
    for (const id of globalIds) {
      expect(gamePublishPlatform(id)?.group).not.toBe('China');
    }

    expect(FEATURED_PUBLISH_TARGETS.cn).toEqual(['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu']);
    expect(FEATURED_PUBLISH_TARGETS.global).toEqual(['itch', 'telegram', 'google', 'meta', 'tiktok']);
  });
});
