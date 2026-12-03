import { planMediaEntitlement } from '../../../shared/account-plan';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import type { MonetizationModality } from '../../../shared/product-identity';
import { gatewayRequest } from './gatewayClient';
import { reportUpgradeResumeOpen } from './pageTracking';
import { UPGRADE_PLANS_OPENED_EVENT, type UpgradePlansOpenedDetail } from './trackingContext';
import { openPlansDialogWith } from './upgradeRouting';

/**
 * A short-lived "this visitor was about to upgrade" note that survives a sign-in started somewhere else.
 *
 * Plugin sign-in remembers which page to return to, not that the visitor was upgrading. Two paths lose that:
 * - an Agent asked for media while signed out and opened Model providers (`entry_from=agent_media_signed_out`); the
 *   visitor signs in there and comes back on Free or Go, but only a passive plan card is shown;
 * - an upgrade click started a sign-in that expired, was cancelled or failed; the visitor then signs in with
 *   Get started or Settings, and that plain sign-in opens nothing.
 *
 * The note is kept for 30 minutes in localStorage (a desktop sign-in finishes in the system browser and may come
 * back to a reloaded page) and is used once: when the account turns signed in on Free or Go, the console plans dialog
 * opens with the original attribution. Plus and above, or a newer upgrade click, drop it. Only the hook, entry id,
 * studio and modality are stored: no account, prompt or device data.
 */

export type UpgradeIntentReason = 'agent_media_sign_in' | 'upgrade_sign_in_retry';
export type UpgradeIntentAttribution = { hookId: EntitlementHookId; entryId: string; studioId?: string; modality?: MonetizationModality; gameId?: string };
type StoredIntent = { attribution: UpgradeIntentAttribution; reason: UpgradeIntentReason; savedAt: number };

const STORAGE_KEY = 'opengame.upgradeIntent.v1';
export const UPGRADE_INTENT_TTL_MS = 30 * 60_000;

let memory: StoredIntent | null = null;
let resuming: Promise<boolean> | null = null;

function read(): StoredIntent | null {
  let stored = memory;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as StoredIntent;
  } catch { /* storage blocked: the in-memory copy still covers this page */ }
  if (!stored?.attribution?.hookId || !stored.attribution.entryId || typeof stored.savedAt !== 'number') return null;
  if (Date.now() - stored.savedAt > UPGRADE_INTENT_TTL_MS || stored.savedAt > Date.now() + 60_000) { clearUpgradeIntent(); return null; }
  return stored;
}

export function saveUpgradeIntent(attribution: UpgradeIntentAttribution, reason: UpgradeIntentReason) {
  memory = { attribution: { ...attribution }, reason, savedAt: Date.now() };
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch { /* in-memory only */ }
}

export function clearUpgradeIntent() {
  memory = null;
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* nothing stored */ }
}

export function peekUpgradeIntent(): Readonly<StoredIntent> | null { return read(); }

/**
 * Opens the plans dialog once for a saved intent when the account is signed in on Free or Go. Returns whether it
 * opened. Concurrent callers (the header and the sidebar both announce a sign-in) share one attempt.
 */
export function resumeUpgradeIntent(): Promise<boolean> {
  if (!read()) return Promise.resolve(false);
  resuming ??= (async () => {
    try {
      let summary = await gatewayRequest<AccountSummary>('settings/account');
      if (summary.state !== 'signed-in') return false;
      // Right after sign-in the first billing read may not have landed yet: read once with refresh before deciding.
      if (!summary.billingUnavailable && !summary.plan) summary = await gatewayRequest<AccountSummary>('settings/account?refresh=true').catch(() => summary);
      const intent = read();
      if (!intent) return false;
      if (summary.billingUnavailable) return false; // keep the note: the plan is unknown, a later sign-in event may know it
      const entitlement = planMediaEntitlement(summary.plan);
      if (entitlement !== 'not-included') { clearUpgradeIntent(); return false; }
      clearUpgradeIntent();
      await openPlansDialogWith(intent.attribution);
      reportUpgradeResumeOpen(intent.attribution, intent.reason);
      // Same signal as an upgrade click that opened the dialog: the entry's checkout-return refresh is armed again.
      window.dispatchEvent(new CustomEvent<UpgradePlansOpenedDetail>(UPGRADE_PLANS_OPENED_EVENT, {
        detail: { hookId: intent.attribution.hookId, entryId: intent.attribution.entryId, studioId: intent.attribution.studioId },
      }));
      return true;
    } catch {
      return false;
    } finally {
      resuming = null;
    }
  })();
  return resuming;
}

let installed = false;
const onAccountChanged = () => { void resumeUpgradeIntent(); };
/** Listens for sign-ins announced anywhere in Studio (header, Settings, Agent cards) and resumes a saved intent. */
export function installUpgradeIntentResume() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('motion:account-changed', onAccountChanged);
  // A desktop sign-in can finish while Studio reloads: check once on start too.
  void resumeUpgradeIntent();
}

/** Test-only: forget the saved intent and the listener. */
export function resetUpgradeIntent() {
  clearUpgradeIntent();
  resuming = null;
  if (installed) window.removeEventListener('motion:account-changed', onAccountChanged);
  installed = false;
}
