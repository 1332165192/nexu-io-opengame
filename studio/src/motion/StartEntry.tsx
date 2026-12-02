import { useEffect, useState, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import type { AccountSummary } from '../../../shared/provider-directory';
import { useI18n } from '../i18n/I18n';
import { gatewayRequest } from './gatewayClient';
import { notifyProvidersChanged } from './useProviderDirectory';
import type { CreativePage } from './exploreTracking';
import { newTrackingId } from './reporting';
import { trackMotion } from './tracking';
import styles from './StartEntry.module.css';

/**
 * Top-right call to action for visitors who are not signed in: it takes the avatar's place. One click starts the
 * OpenDesign browser sign-in (the same handoff as Settings > Account) and the visitor stays on the current page; the
 * header follows the sign-in and turns into the avatar once it completes. Only when sign-in cannot start does it open
 * Settings > Account, where the reason is shown. While waiting, a compact popover surfaces the activation link,
 * verification code, and cancel control so users are not stranded if the browser window did not focus.
 */
export function StartEntry({ account, trackingPage, openAccount }: { account: AccountSummary; trackingPage: CreativePage; openAccount: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState(false);
  const authorizing = account.state === 'authorizing';
  const syncing = authorizing && account.syncing;
  const activationUrl = authorizing && !syncing ? account.authorizationUrl : undefined;
  const showWaitingHint = authorizing && !syncing && Boolean(activationUrl || account.browserOpened === false);

  useEffect(() => {
    if (!activationUrl) setCopied(false);
  }, [activationUrl]);

  function trackBrowserReopen(interactionMethod: 'keyboard' | 'pointer') {
    void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'header',
      element: 'open_browser_signin',
      hook_id: 'header_signin',
      ...(account.signInEntryId ? { entry_id: account.signInEntryId } : {}),
      interaction_method: interactionMethod,
    });
  }

  async function copyLink() {
    if (!activationUrl) return;
    try {
      await navigator.clipboard?.writeText(activationUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      openAccount();
    }
  }

  async function cancelSignIn() {
    setCancelling(true);
    try {
      await gatewayRequest('settings/account/cancel', 'POST');
      notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
    } catch {
      openAccount();
    } finally {
      setCancelling(false);
    }
  }

  async function start(event: MouseEvent) {
    const interactionMethod = event.detail === 0 ? 'keyboard' : 'pointer';
    if (authorizing) {
      if (activationUrl) {
        trackBrowserReopen(interactionMethod);
        window.open(activationUrl, '_blank', 'noopener,noreferrer');
      } else {
        void trackMotion('ui_click', {
          page_name: trackingPage,
          area: 'header',
          element: 'start_sign_in',
          hook_id: 'header_signin',
          interaction_method: interactionMethod,
        });
        openAccount();
      }
      return;
    }
    const entryId = newTrackingId();
    void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'header',
      element: 'start_sign_in',
      hook_id: 'header_signin',
      entry_id: entryId,
      interaction_method: interactionMethod,
    });
    setBusy(true);
    try {
      const started = await gatewayRequest<AccountSummary>('settings/account/login', 'POST', {
        hookId: 'header_signin',
        entryId,
      });
      notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
      // A sign-in that fails as it starts still answers normally: show its reason and recovery.
      if (started?.errorCode && started.state !== 'authorizing' && started.state !== 'signed-in') openAccount();
    } catch {
      // Settings > Account reads the account again and shows why sign-in could not start.
      openAccount();
    } finally {
      setBusy(false);
    }
  }

  return <div className={styles.wrap}>
    <Button variant="plain" type="button" className={styles.start} disabled={busy || syncing} onClick={event => void start(event)}>
      <RemixIcon className={styles.icon} name="sparkling-fill" size={14} />
      <span>{t(syncing ? 'Finishing sign-in' : activationUrl ? 'Continue in browser' : authorizing ? 'Signing in…' : 'Get started')}</span>
    </Button>
    {showWaitingHint && (
      <div className={styles.popover} role="status" data-testid="start-entry-waiting-hint">
        <p className={styles.popoverTitle}>
          {t(account.browserOpened === false ? "Your browser didn't open — use Continue in browser." : 'Complete sign-in in your browser')}
        </p>
        {account.userCode && (
          <p className={styles.popoverCode}>
            {t('Verification code: {code}', { code: account.userCode })}
          </p>
        )}
        <div className={styles.popoverActions}>
          {activationUrl && (
            <a
              className={styles.popoverPrimary}
              href={activationUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={event => trackBrowserReopen(event.detail === 0 ? 'keyboard' : 'pointer')}
            >
              <span>{t('Continue in browser')}</span>
              <RemixIcon name="external-link-line" size={13} />
            </a>
          )}
          {activationUrl && (
            <Button variant="plain" type="button" className={styles.popoverSecondary} onClick={() => void copyLink()}>
              {t(copied ? 'Sign-in link copied' : 'Copy sign-in link')}
            </Button>
          )}
          <Button variant="plain" type="button" className={styles.popoverSecondary} disabled={cancelling} onClick={() => void cancelSignIn()}>
            {t('Cancel')}
          </Button>
        </div>
      </div>
    )}
  </div>;
}
