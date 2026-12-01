/**
 * The single entry point for the product's own environment variables (OPEND-6019).
 *
 * Every variable is registered once in `ENV` with its current name and the earlier names that
 * are still accepted. Code reads and writes these variables only through `RuntimeEnv`; the
 * repository check (`scripts/check-runtime-env.ts`) rejects direct access anywhere else.
 *
 * Naming: standard names keep their usual form (`PORT`, `HOST`). Product settings use the `APP_`
 * prefix followed by an area and a name. Secrets end in `_KEY` or `_TOKEN`; a path to a file that
 * holds a secret ends in `_FILE`.
 *
 * Earlier names: reads prefer the current name and fall back to earlier names, so existing
 * installations, Agent host configurations and deployments keep working. Writes for child
 * processes and Agent host configurations set every name during the transition, so an older
 * build that only knows an earlier name still reads the value.
 *
 * Plain TypeScript with erasable syntax only, so Node runs it directly (scripts, server) and the
 * desktop and integration bundles include it. It never touches `process` when it is absent, so a
 * shared module that imports it can still load in the browser.
 */

export type EnvSource = Record<string, string | undefined>;

export type EnvSpec = { readonly name: string; readonly legacy: readonly string[] };

const spec = (name: string, ...legacy: string[]): EnvSpec => ({ name, legacy });

export const ENV = {
  // Server, workspace and Agent runtime
  port: spec('PORT'),
  host: spec('HOST'),
  dataDir: spec('APP_DATA_DIR', 'MOTION_DATA_DIR'),
  accountDir: spec('APP_ACCOUNT_DIR', 'MOTION_ACCOUNT_DIR'),
  deploymentMode: spec('APP_DEPLOYMENT_MODE', 'MOTION_DEPLOYMENT_MODE', 'OPENMOTION_DEPLOYMENT_MODE'),
  publicOrigin: spec('APP_PUBLIC_ORIGIN', 'MOTION_PUBLIC_ORIGIN'),
  allowedHosts: spec('APP_ALLOWED_HOSTS', 'MOTION_ALLOWED_HOSTS'),
  bindHost: spec('APP_BIND_HOST', 'MOTION_BIND_HOST'),
  containerName: spec('APP_CONTAINER_NAME', 'MOTION_CONTAINER_NAME'),
  disableLocalDirect: spec('APP_DISABLE_LOCAL_DIRECT', 'MOTION_DISABLE_LOCAL_DIRECT'),
  mcpRequireAuth: spec('APP_MCP_REQUIRE_AUTH', 'MOTION_MCP_REQUIRE_AUTH'),
  headless: spec('APP_HEADLESS', 'MOTION_HEADLESS'),
  openBrowser: spec('APP_OPEN_BROWSER', 'MOTION_OPEN_BROWSER'),
  browserPath: spec('APP_BROWSER_PATH', 'MOTION_BROWSER_PATH'),
  parentPid: spec('APP_PARENT_PID', 'MOTION_PARENT_PID'),
  sharedEditor: spec('APP_SHARED_EDITOR', 'MOTION_SHARED_EDITOR'),
  editorLockFd: spec('APP_EDITOR_LOCK_FD', 'OPENMOTION_EDITOR_LOCK_FD'),
  fontsDir: spec('APP_FONTS_DIR', 'OPENMOTION_FONTS_DIR'),
  product: spec('APP_PRODUCT', 'OPENMOTION_PRODUCT'),
  accountCli: spec('APP_ACCOUNT_CLI', 'OPENMOTION_ACCOUNT_CLI'),
  capabilityConfigUrl: spec('APP_CAPABILITY_CONFIG_URL', 'OPENMOTION_CAPABILITY_CONFIG_URL'),
  cloudShareViewerOrigin: spec('APP_CLOUD_SHARE_VIEWER_ORIGIN', 'OM_CLOUD_SHARE_VIEWER_ORIGIN'),
  hostAgent: spec('APP_HOST_AGENT', 'OPENMOTION_HOST_AGENT'),
  onboardingLanguage: spec('APP_ONBOARDING_LANGUAGE', 'OPENMOTION_ONBOARDING_LANGUAGE'),
  codexSocket: spec('APP_CODEX_SOCKET', 'OPENMOTION_CODEX_SOCKET'),
  connectDataDir: spec('APP_CONNECT_DATA_DIR', 'OPENMOTION_CONNECT_DATA_DIR'),
  skipPublicSkill: spec('APP_SKIP_PUBLIC_SKILL', 'OPENMOTION_SKIP_PUBLIC_SKILL'),

  // Templates
  templateEnv: spec('APP_TEMPLATE_ENV', 'MOTION_TEMPLATE_ENV'),
  templateLocale: spec('APP_TEMPLATE_LOCALE', 'MOTION_TEMPLATE_LOCALE'),
  templateResourceId: spec('APP_TEMPLATE_RESOURCE_ID', 'MOTION_TEMPLATE_RESOURCE_ID'),
  templateSource: spec('APP_TEMPLATE_SOURCE', 'MOTION_TEMPLATE_SOURCE'),
  templateCards: spec('APP_TEMPLATE_CARDS', 'OPENMOTION_TEMPLATE_CARDS'),

  // Prism game catalog
  prismEnv: spec('APP_PRISM_ENV', 'OPENGAME_PRISM_ENV'),
  prismTemplateDir: spec('APP_PRISM_TEMPLATE_DIR', 'OPENGAME_PRISM_TEMPLATE_DIR'),
  prismCacheDir: spec('APP_PRISM_CACHE_DIR', 'OPENGAME_PRISM_CACHE_DIR'),
  prismBundleIndex: spec('APP_PRISM_BUNDLE_INDEX', 'OPENGAME_PRISM_BUNDLE_INDEX'),
  prismInternalOrigin: spec('APP_PRISM_INTERNAL_ORIGIN', 'OPENGAME_PRISM_INTERNAL_ORIGIN'),

  // Hand-off between the product's own processes
  mcpUrl: spec('APP_MCP_URL', 'OM_MCP_URL'),
  mcpToken: spec('APP_MCP_TOKEN', 'OM_MCP_TOKEN'),
  bridgeServer: spec('APP_BRIDGE_SERVER', 'OM_BRIDGE_SERVER'),
  bridgeToken: spec('APP_BRIDGE_TOKEN', 'OM_BRIDGE_TOKEN'),
  bridgeRunId: spec('APP_BRIDGE_RUN_ID', 'OM_BRIDGE_RUN_ID'),
  bridgeToolsB64: spec('APP_BRIDGE_TOOLS_B64', 'OM_BRIDGE_TOOLS_B64'),

  // Source installation updates
  autoUpdate: spec('APP_AUTO_UPDATE', 'OPENMOTION_AUTO_UPDATE'),
  updateBranch: spec('APP_UPDATE_BRANCH', 'OPENMOTION_UPDATE_BRANCH'),
  updateRemote: spec('APP_UPDATE_REMOTE', 'OPENMOTION_UPDATE_REMOTE'),
  updateCheckIntervalMs: spec('APP_UPDATE_CHECK_INTERVAL_MS', 'OPENMOTION_UPDATE_CHECK_INTERVAL_MS'),

  // Telemetry and tracking
  telemetry: spec('APP_TELEMETRY', 'OPENMOTION_TELEMETRY'),
  trackingEnabled: spec('APP_TRACKING_ENABLED', 'OPENMOTION_TRACKING_ENABLED'),
  trackingEnv: spec('APP_TRACKING_ENV', 'OPENMOTION_TRACKING_ENV'),
  trackingInstallationId: spec('APP_TRACKING_INSTALLATION_ID', 'OPENMOTION_TRACKING_INSTALLATION_ID'),
  trackingTestRunId: spec('APP_TRACKING_TEST_RUN_ID', 'OPENMOTION_TRACKING_TEST_RUN_ID'),
  cloudTrackingFull: spec('APP_CLOUD_TRACKING_FULL', 'OPENMOTION_CLOUD_TRACKING_FULL'),
  posthogHost: spec('APP_POSTHOG_HOST', 'OPENMOTION_POSTHOG_HOST'),
  posthogKey: spec('APP_POSTHOG_KEY', 'OPENMOTION_POSTHOG_KEY'),
  posthogToken: spec('APP_POSTHOG_TOKEN', 'OPENMOTION_POSTHOG_TOKEN'),
  geoip: spec('APP_GEOIP', 'OPENMOTION_GEOIP'),
  tracertEndpoint: spec('APP_TRACERT_ENDPOINT', 'OPENMOTION_TRACERT_ENDPOINT'),
  tracertSpmA: spec('APP_TRACERT_SPM_A', 'OPENMOTION_TRACERT_SPM_A'),
  llmTraceSampleRate: spec('APP_LLM_TRACE_SAMPLE_RATE', 'OPENMOTION_LLM_TRACE_SAMPLE_RATE'),

  // 3D generation providers
  tripoEnabled: spec('APP_TRIPO_ENABLED', 'OPENMOTION_TRIPO_ENABLED'),
  tripoApiKey: spec('APP_TRIPO_API_KEY', 'OPENMOTION_TRIPO_API_KEY'),
  tripoKeyFile: spec('APP_TRIPO_KEY_FILE', 'OPENMOTION_TRIPO_KEY_FILE'),
  tripoBaseUrl: spec('APP_TRIPO_BASE_URL', 'OPENMOTION_TRIPO_BASE_URL'),
  tripoTimeoutMs: spec('APP_TRIPO_TIMEOUT_MS', 'OPENMOTION_TRIPO_TIMEOUT_MS'),
  worldEnabled: spec('APP_WORLD_ENABLED', 'OPENMOTION_WORLD_ENABLED'),
  worldApiKey: spec('APP_WORLD_API_KEY', 'OPENMOTION_WORLD_API_KEY'),
  worldKeyFile: spec('APP_WORLD_KEY_FILE', 'OPENMOTION_WORLD_KEY_FILE'),
  worldBaseUrl: spec('APP_WORLD_BASE_URL', 'OPENMOTION_WORLD_BASE_URL'),

  // Desktop app
  desktopApp: spec('APP_DESKTOP_APP', 'MOTION_DESKTOP_APP'),
  desktopChannel: spec('APP_DESKTOP_CHANNEL', 'MOTION_DESKTOP_CHANNEL'),
  desktopLogDir: spec('APP_DESKTOP_LOG_DIR', 'MOTION_DESKTOP_LOG_DIR'),
  desktopStudioUrl: spec('APP_DESKTOP_STUDIO_URL', 'MOTION_DESKTOP_STUDIO_URL'),
  desktopUpdateUrl: spec('APP_DESKTOP_UPDATE_URL', 'MOTION_DESKTOP_UPDATE_URL'),
  desktopForceSignin: spec('APP_DESKTOP_FORCE_SIGNIN', 'MOTION_DESKTOP_FORCE_SIGNIN'),
  desktopAllowedEnvDomains: spec('APP_DESKTOP_ALLOWED_ENV_DOMAINS', 'OPENMOTION_DESKTOP_ALLOWED_ENV_DOMAINS'),
  desktopDevtools: spec('APP_DESKTOP_DEVTOOLS', 'OPENMOTION_DESKTOP_DEVTOOLS'),
  desktopSentryDsn: spec('APP_DESKTOP_SENTRY_DSN', 'OPENMOTION_DESKTOP_SENTRY_DSN'),
  linuxNativeFrame: spec('APP_LINUX_NATIVE_FRAME', 'MOTION_LINUX_NATIVE_FRAME'),
  nodeBinary: spec('APP_NODE_BINARY', 'MOTION_NODE_BINARY'),

  // DeepSeek dsh integration
  dshHome: spec('APP_DSH_HOME', 'OPENMOTION_DSH_HOME'),
  dshPort: spec('APP_DSH_PORT', 'OPENMOTION_DSH_PORT'),

  // Local development
  desktopDevUrl: spec('APP_DESKTOP_DEV_URL', 'MOTION_DESKTOP_DEV_URL'),
  desktopApiUrl: spec('APP_DESKTOP_API_URL', 'MOTION_DESKTOP_API_URL'),
  devBackendPort: spec('APP_DEV_BACKEND_PORT', 'MOTION_BACKEND_PORT'),
  devBackendProxy: spec('APP_DEV_BACKEND_PROXY', 'MOTION_DEV_BACKEND_PROXY'),
  devVitePort: spec('APP_DEV_VITE_PORT', 'MOTION_VITE_PORT'),
  devStudioBackend: spec('APP_DEV_STUDIO_BACKEND', 'OPENMOTION_STUDIO_BACKEND'),
} as const satisfies Record<string, EnvSpec>;

export type EnvKey = keyof typeof ENV;

export type DeploymentMode = 'local' | 'hybrid' | 'cloud';

/** Every registered key, in registration order. */
export const ENV_KEYS = Object.keys(ENV) as EnvKey[];

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

function defaultSource(): EnvSource {
  const proc = (globalThis as { process?: { env?: EnvSource } }).process;
  return proc?.env ?? {};
}

export class RuntimeEnv {
  private readonly explicitSource: EnvSource | undefined;

  /** Without a source, every access reads the current `process.env`, even after it is replaced. */
  constructor(source?: EnvSource) {
    this.explicitSource = source;
  }

  get source(): EnvSource {
    return this.explicitSource ?? defaultSource();
  }

  /** Every name a variable is read from or written to: the current name first, then earlier names. */
  static names(key: EnvKey): readonly string[] {
    return [ENV[key].name, ...ENV[key].legacy];
  }

  /** The current name of a variable, for documentation and generated configuration text. */
  static nameOf(key: EnvKey): string {
    return ENV[key].name;
  }

  /** Environment entries that hand the given values to a child process or an Agent host configuration. */
  static childEnv(values: Partial<Record<EnvKey, string | number | undefined | null>>): Record<string, string> {
    const entries: Record<string, string> = {};
    for (const [key, value] of Object.entries(values) as [EnvKey, string | number | undefined | null][]) {
      if (value === undefined || value === null) continue;
      for (const name of RuntimeEnv.names(key)) entries[name] = String(value);
    }
    return entries;
  }

  /** A view over another set of variables, such as a child process environment or a test fixture. */
  with(source: EnvSource): RuntimeEnv {
    return new RuntimeEnv(source);
  }

  /** The configured value, trimmed; an empty value counts as not configured. */
  get(key: EnvKey): string | undefined {
    for (const name of RuntimeEnv.names(key)) {
      const value = this.source[name]?.trim();
      if (value) return value;
    }
    return undefined;
  }

  /** The configured value without trimming, for values where whitespace matters. */
  raw(key: EnvKey): string | undefined {
    for (const name of RuntimeEnv.names(key)) {
      const value = this.source[name];
      if (value !== undefined && value !== '') return value;
    }
    return undefined;
  }

  has(key: EnvKey): boolean {
    return this.get(key) !== undefined;
  }

  /** Whether any name is present, even with an empty value (an explicit empty setting). */
  isSet(key: EnvKey): boolean {
    return RuntimeEnv.names(key).some(name => this.source[name] !== undefined);
  }

  /** `1`, `true`, `yes` or `on` turn a switch on; `0`, `false`, `no` or `off` turn it off; anything else uses the fallback. */
  bool(key: EnvKey, fallback = false): boolean {
    const value = this.get(key)?.toLowerCase();
    if (value === undefined) return fallback;
    if (TRUE_VALUES.has(value)) return true;
    if (FALSE_VALUES.has(value)) return false;
    return fallback;
  }

  /** A finite number, or the fallback when the variable is unset or not a number. */
  number(key: EnvKey, fallback: number): number;
  number(key: EnvKey, fallback?: undefined): number | undefined;
  number(key: EnvKey, fallback?: number): number | undefined {
    const value = this.get(key);
    if (value === undefined) return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  /** Comma-separated values, trimmed, without empty entries. */
  list(key: EnvKey): string[] {
    return (this.get(key) ?? '').split(',').map(item => item.trim()).filter(Boolean);
  }

  /** Where this server runs; anything other than `cloud` or `hybrid` is a local installation. */
  deploymentMode(): DeploymentMode {
    const value = this.get('deploymentMode')?.toLowerCase();
    return value === 'cloud' || value === 'hybrid' ? value : 'local';
  }

  /** Sets a variable in this source under every name; `undefined` removes it. */
  set(key: EnvKey, value: string | number | undefined): void {
    for (const name of RuntimeEnv.names(key)) {
      if (value === undefined) delete this.source[name];
      else this.source[name] = String(value);
    }
  }

  /** Sets a variable only when it is not configured yet. */
  setDefault(key: EnvKey, value: string | number): void {
    if (!this.has(key)) this.set(key, value);
  }

  /**
   * Notices about earlier names: one that is the only name set, or one whose value differs from
   * the current name (the current name wins). Logged once at startup.
   */
  legacyNotices(): string[] {
    const notices: string[] = [];
    for (const key of ENV_KEYS) {
      const { name, legacy } = ENV[key];
      const current = this.source[name]?.trim();
      for (const old of legacy) {
        const value = this.source[old]?.trim();
        if (!value) continue;
        if (!current) notices.push(`${old} is an earlier name; set ${name} instead.`);
        else if (value !== current) notices.push(`${old} is ignored because ${name} is set.`);
      }
    }
    return notices;
  }
}

/** The environment of this process. */
export const runtimeEnv = new RuntimeEnv();
