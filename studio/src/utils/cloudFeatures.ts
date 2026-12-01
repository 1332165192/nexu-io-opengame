import { CLOUD_P1_FEATURES, type CloudFeatureKey } from '../../../shared/cloud-features';
import { getCachedCloudDisklessMode, useCloudDisklessMode } from './cloudRuntime';

export { CLOUD_P1_FEATURES, type CloudFeatureKey };

let testOverrides: Partial<Record<CloudFeatureKey, boolean>> | null = null;

/** Test-only override helper; pass `null` to restore runtime defaults. */
export function setCloudFeatureOverridesForTest(
  overrides: Partial<Record<CloudFeatureKey, boolean>> | null,
): void {
  testOverrides = overrides;
}

/**
 * Features the serving cloud deployment turns on beyond the compiled defaults, read from
 * `<meta name="openmotion-cloud-features" content="gameStudio,...">` injected by the cloud API.
 */
function serverEnabledCloudFeatures(): ReadonlySet<string> {
  if (typeof document === "undefined") return new Set();
  const content = document.head
    ?.querySelector('meta[name="openmotion-cloud-features"]')
    ?.getAttribute("content");
  return new Set((content ?? "").split(",").map(name => name.trim()).filter(Boolean));
}

export function isCloudFeatureEnabled(
  feature: CloudFeatureKey,
  cloudDiskless = getCachedCloudDisklessMode(),
): boolean {
  if (testOverrides && feature in testOverrides) {
    return Boolean(testOverrides[feature]);
  }
  if (!cloudDiskless) return true;
  return CLOUD_P1_FEATURES[feature] || serverEnabledCloudFeatures().has(feature);
}

export function useCloudFeatureEnabled(feature: CloudFeatureKey): boolean {
  const cloudDiskless = useCloudDisklessMode();
  return isCloudFeatureEnabled(feature, cloudDiskless);
}
