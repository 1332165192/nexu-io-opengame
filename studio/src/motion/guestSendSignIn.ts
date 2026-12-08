import { isDesktopApp } from '../utils/platformHost';
import { buildLoginUrl, startAccountLogin } from './accountLogin';
import { currentReturnToPath } from './authRecoveryStore';
import type { EntryAttribution } from './entitlementAttribution';
import { openAuthPopup } from './popupAuth';

/**
 * A confirmed cloud guest can sign in without replacing the Studio document.
 * Open the popup synchronously in the Send gesture; only the desktop and
 * popup-blocked fallbacks need the composer to persist its draft for a redirect.
 */
export async function startGuestSendSignIn(
  attribution: EntryAttribution,
  beforeRedirect: () => void,
  onPopupDisconnected: () => void,
): Promise<void> {
  if (!isDesktopApp()) {
    const url = buildLoginUrl(currentReturnToPath(), { ...attribution, popup: true });
    const outcome = await openAuthPopup(url, {
      verifySessionOnClose: async () => {
        const { probeHostedAccountAfterSignIn } = await import('./AccountSettings');
        return Boolean(await probeHostedAccountAfterSignIn());
      },
      onPopupDisconnected,
    });
    if (outcome.kind === 'success') {
      if (!outcome.verifiedViaSession) {
        const { syncHostedAccountAfterSignIn } = await import('./AccountSettings');
        if (!await syncHostedAccountAfterSignIn()) throw new Error('Could not verify sign-in');
      }
      window.dispatchEvent(new Event('motion:account-changed'));
      return;
    }
    if (outcome.kind === 'error' || outcome.kind === 'timeout') {
      throw new Error('Could not complete sign-in');
    }
    if (outcome.kind !== 'blocked') return;
  }

  beforeRedirect();
  await startAccountLogin(attribution);
}
