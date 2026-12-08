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
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  if (!isDesktopApp()) {
    const url = buildLoginUrl(currentReturnToPath(), { ...attribution, popup: true });
    let disconnected = false;
    let sessionAnnounced = false;
    let sessionProbe: Promise<boolean> | undefined;
    const announceSession = () => {
      if (sessionAnnounced) return;
      sessionAnnounced = true;
      window.dispatchEvent(new Event('motion:account-changed'));
    };
    const outcome = await openAuthPopup(url, {
      signal,
      verifySessionOnClose: () => {
        const probe = (async () => {
          const { probeHostedAccountAfterSignIn } = await import('./AccountSettings');
          const verified = Boolean(await probeHostedAccountAfterSignIn());
          // Session sync updates shared account state even if this attempt was
          // superseded while the probe was pending. Announce it independently
          // of the outcome so the rest of Studio observes the same account.
          if (verified) announceSession();
          return verified;
        })();
        sessionProbe = probe;
        return probe.finally(() => {
          if (sessionProbe === probe) sessionProbe = undefined;
        });
      },
      onPopupDisconnected: () => {
        disconnected = true;
        onPopupDisconnected();
      },
    });
    if (outcome.kind === 'success') {
      // A correlated completion can arrive while the close probe is in flight.
      // Join it rather than competing with its account-summary synchronization.
      if (sessionProbe) await sessionProbe.catch(() => false);
      if (!outcome.verifiedViaSession && !sessionAnnounced) {
        const { syncHostedAccountAfterSignIn } = await import('./AccountSettings');
        if (!await syncHostedAccountAfterSignIn()) throw new Error('Could not verify sign-in');
      }
      announceSession();
      return;
    }
    if (signal.aborted) return;
    // COOP disconnect and manual close are indistinguishable. Keep listening
    // for a late callback, but don't show a timeout toast for an abandoned popup.
    if (outcome.kind === 'error' || (outcome.kind === 'timeout' && !disconnected)) {
      throw new Error('Could not complete sign-in');
    }
    if (outcome.kind !== 'blocked') return;
  }

  if (signal.aborted) return;
  beforeRedirect();
  await startAccountLogin(attribution);
}
