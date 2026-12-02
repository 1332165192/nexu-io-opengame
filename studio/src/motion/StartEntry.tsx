import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import type { AccountSummary } from '../../../shared/provider-directory';
import { useI18n } from '../i18n/I18n';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { copyTextToClipboard } from '../utils/clipboard';
import { gatewayRequest } from './gatewayClient';
import { notifyProvidersChanged } from './useProviderDirectory';
import type { CreativePage } from './exploreTracking';
import { newTrackingId } from './reporting';
import { trackMotion } from './tracking';
import styles from './StartEntry.module.css';

/**
 * Top-right / sidebar call to action for visitors who are not signed in: it takes the avatar's place. One click starts
 * the OpenDesign browser sign-in (the same handoff as Settings > Account) and the visitor stays on the current page;
 * the control follows the sign-in and turns into the avatar once it completes. Only when sign-in cannot start does it
 * open Settings > Account, where the reason is shown. While waiting, a portaled collision-aware popover surfaces the
 * activation link, verification code, and cancel control without breaking sidebar sizing or clipping in overflow containers.
 */
export function StartEntry({ account, trackingPage, openAccount }: { account: AccountSummary; trackingPage: CreativePage; openAccount: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);
  const authorizing = account.state === 'authorizing';
  const syncing = authorizing && account.syncing;
  const activationUrl = authorizing && !syncing ? account.authorizationUrl : undefined;
  const showWaitingHint = authorizing && !syncing && Boolean(activationUrl || account.browserOpened === false);

  useEffect(() => {
    if (!activationUrl) setCopied(false);
  }, [activationUrl]);

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
  }, []);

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
    const ok = await copyTextToClipboard(activationUrl);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = undefined;
      }, 2500);
      toast.showToast(t('Sign-in link copied'), 'info');
      return;
    }
    setCopied(false);
    toast.showToast(t('Could not copy. Select and copy the text manually.'), 'error');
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

  return (
    <>
      <Popover.Root modal={false} open={showWaitingHint}>
        <Popover.Trigger
          render={
            <Button variant="plain" type="button" className={styles.start} disabled={busy || syncing} onClick={event => void start(event)}>
              <RemixIcon className={styles.icon} name="sparkling-fill" size={14} />
              <span>{t(syncing ? 'Finishing sign-in' : activationUrl ? 'Continue in browser' : authorizing ? 'Signing in…' : 'Get started')}</span>
            </Button>
          }
        />
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={12} className={styles.positioner}>
            <Popover.Popup initialFocus={false} className={styles.popover} role="status" data-testid="start-entry-waiting-hint">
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
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
    </>
  );
}
