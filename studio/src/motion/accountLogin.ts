import type { AccountSummary } from '../../../shared/provider-directory';
import { resolvePendingCloudDisklessMode } from '../utils/cloudRuntime';
import { isDesktopApp, startDesktopBrowserLogin } from '../utils/platformHost';
import { currentReturnToPath } from './authRecoveryStore';
import type { EntryAttribution } from './entitlementAttribution';
import { gatewayRequest } from './gatewayClient';
import { isOdSilentSignInOptedOut } from './odSilentSignIn';
import { isBrowserTrackingSuppressed } from './tracking';
import { getBrowserTrackingDeviceId } from './trackingDeviceId';

export function buildLoginUrl(
  returnTo = currentReturnToPath(),
  attribution?: { hookId?: string; entryId?: string; deviceId?: string; popup?: boolean; popupAttemptId?: string },
): string {
  const params = new URLSearchParams({ returnTo: returnTo || '/' });
  // Hosted sign-out deliberately preserves the OpenDesign session. Require fresh
  // authentication on the next explicit sign-in instead of silently adopting it.
  if (isOdSilentSignInOptedOut() && !isDesktopApp()) params.set('prompt', 'login');
  if (attribution?.popup) {
    params.set('popup', '1');
    if (attribution.popupAttemptId) params.set('popup_id', attribution.popupAttemptId);
  }
  if (attribution?.hookId) params.set('hook_id', attribution.hookId);
  if (attribution?.entryId) params.set('entry_id', attribution.entryId);
  const deviceId = attribution?.deviceId
    ?? (typeof window !== 'undefined' && !isBrowserTrackingSuppressed() ? getBrowserTrackingDeviceId() : undefined);
  if (deviceId) params.set('device_id', deviceId);
  return `/auth/login?${params.toString()}`;
}

export async function startAccountLogin(attribution: EntryAttribution): Promise<AccountSummary | undefined> {
  const returnTo = currentReturnToPath();
  if (!await resolvePendingCloudDisklessMode()) {
    return gatewayRequest<AccountSummary>('settings/account/login', 'POST', attribution);
  }
  const loginUrl = buildLoginUrl(returnTo, attribution);
  if (isDesktopApp()) {
    const result = await startDesktopBrowserLogin({ loginUrl, returnTo });
    if (!result.ok) throw new Error(result.error || 'Could not start sign-in');
    return;
  }
  window.location.assign(loginUrl);
}
