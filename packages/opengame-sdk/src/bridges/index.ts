export {
  assertSafeScriptSrc,
  buildStandaloneAudioGuardSnippet,
  buildStandardSdkModulesSnippet,
  escapeHtmlAttr,
  extractExecutableScriptTags,
  findFirstExecutableHtmlAnchor,
  hasExecutableBridgeScript,
  injectScriptTagsHtml,
  maskNonExecutableHtml,
  safeJson,
  type ExecutableScriptTag,
  type ScriptTagInjection,
} from './common.ts';
export {
  buildCrazyGamesAdsConfig,
  buildCrazyGamesSdkBridgeScript,
  injectCrazyGamesBridgeHtml,
  type CrazyGamesAdsConfigFile,
  type CrazyGamesBridgeBundleInput,
} from './crazygames.ts';
export {
  buildTelegramAdsConfig,
  buildTelegramSdkBridgeScript,
  injectTelegramBridgeHtml,
  isValidAdsgramBlockId,
  TELEGRAM_ADSGRAM_SDK_URL,
  TELEGRAM_WEB_APP_SDK_URL,
  type TelegramAdsConfigFile,
  type TelegramBridgeBundleInput,
} from './telegram.ts';
