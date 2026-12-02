import { useCallback, useEffect } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { EntitlementHookId, ProviderSetupEntry } from '../../../tracking/events.ts';
import { gatewayRequest } from './gatewayClient';
import { newTrackingId, reportEntitlementRefresh, settingsEntryFrom, type AttributionModality } from './pageTracking';
import type { Fields } from './reporting';
import { UPGRADE_PLANS_OPENED_EVENT, type UpgradePlansOpenedDetail } from './trackingContext';
import { notifyProvidersChanged } from './useProviderDirectory';

type AttributionKind = 'sign_in' | 'subscription';
export type AttributionContext = {
  studioId?: string;
  modality?: AttributionModality;
  entryFrom?: ProviderSetupEntry;
};
export type EntryAttribution = {
  hookId: EntitlementHookId;
  entryId: string;
  studioId?: string;
  modality?: AttributionModality;
  entryFrom?: ProviderSetupEntry;
};
export type ConsumedAttribution = EntryAttribution;
type PendingAttribution = EntryAttribution & { expiresAt: number };
const PENDING_TTL_MS = 5 * 60 * 1000;
const pendingByKind = new Map<AttributionKind, PendingAttribution>();

/** Carries a touchpoint's hook_id, entry_id and scene context across in-app navigation into Settings sign-in or subscription POST. */
export function setPendingAttribution(
  kind: AttributionKind,
  hookId: EntitlementHookId,
  entryId: string,
  context?: AttributionContext,
) {
  pendingByKind.set(kind, {
    hookId,
    entryId,
    ...(context?.studioId ? { studioId: context.studioId } : {}),
    ...(context?.modality ? { modality: context.modality } : {}),
    ...(context?.entryFrom ? { entryFrom: context.entryFrom } : {}),
    expiresAt: Date.now() + PENDING_TTL_MS,
  });
}

export function consumePendingAttribution(kind: AttributionKind, fallbackHookId: EntitlementHookId): EntryAttribution {
  const entry = pendingByKind.get(kind);
  pendingByKind.delete(kind);
  if (entry && entry.expiresAt > Date.now()) {
    return {
      hookId: entry.hookId,
      entryId: entry.entryId,
      ...(entry.studioId ? { studioId: entry.studioId } : {}),
      ...(entry.modality ? { modality: entry.modality } : {}),
      ...(entry.entryFrom ? { entryFrom: entry.entryFrom } : {}),
    };
  }
  return { hookId: fallbackHookId, entryId: newTrackingId() };
}

export function resolveSettingsAttribution(attribution: EntryAttribution): EntryAttribution {
  const entryFrom = attribution.entryFrom ?? settingsEntryFrom();
  const studioId = attribution.studioId ?? (
    entryFrom === 'agent_game_publish_signed_out'
      ? 'game'
      : entryFrom === 'agent_design_deploy_signed_out'
        ? 'design'
        : undefined
  );
  return {
    hookId: attribution.hookId,
    entryId: attribution.entryId,
    ...(studioId ? { studioId } : {}),
    ...(attribution.modality ? { modality: attribution.modality } : {}),
    ...(entryFrom ? { entryFrom } : {}),
  };
}

/** Normalized plan name only when the account is signed in and billing data is readable. */
export function readAccountPlan(summary: AccountSummary | null | undefined): string | undefined {
  return summary?.state === 'signed-in' && !summary.billingUnavailable
    ? summary.plan?.trim().toLowerCase() || undefined
    : undefined;
}

export function evaluateEntitlementRefresh(
  prevPlan: string | undefined,
  updated: AccountSummary | null | undefined,
): { billingOk: boolean; planChanged: boolean } {
  const billingOk = Boolean(updated && updated.state === 'signed-in' && !updated.billingUnavailable);
  const nextPlan = readAccountPlan(updated);
  const planChanged = Boolean(billingOk && prevPlan && nextPlan && nextPlan !== prevPlan);
  return { billingOk, planChanged };
}

export function captureCurrentPlan(): Promise<string | undefined> {
  return gatewayRequest<AccountSummary>('settings/account')
    .then(summary => readAccountPlan(summary))
    .catch(() => undefined);
}

/** Shared post-checkout account refresh and attribution reporting. */
export function refreshEntitlementAfterCheckout(
  trackingPage: NonNullable<Fields<'entitlement_refresh_result'>['page_name']>,
  hookId: EntitlementHookId,
  entryId: string,
  prevPlanPromise: Promise<string | undefined> = Promise.resolve(undefined),
  onError?: (message: string) => void,
  context?: AttributionContext,
): Promise<void> {
  const extra = {
    ...(context?.studioId ? { studio_id: context.studioId } : {}),
    ...(context?.modality ? { modality: context.modality } : {}),
    ...(context?.entryFrom ? { entry_from: context.entryFrom } : {}),
  };
  return Promise.all([prevPlanPromise, gatewayRequest<AccountSummary>('settings/account?refresh=true')])
    .then(([prevPlan, updated]) => {
      const { billingOk, planChanged } = evaluateEntitlementRefresh(prevPlan, updated);
      reportEntitlementRefresh(trackingPage, hookId, entryId, billingOk ? 'success' : 'failure', planChanged, extra);
      if (billingOk) {
        notifyProvidersChanged();
        window.dispatchEvent(new Event('motion:account-changed'));
      }
    })
    .catch((error: unknown) => {
      reportEntitlementRefresh(trackingPage, hookId, entryId, 'failure', false, extra);
      if (onError) onError(error instanceof Error ? error.message : String(error));
    });
}

type TrackingPageName = NonNullable<Fields<'entitlement_refresh_result'>['page_name']>;

type PendingCheckoutEntry = {
  trackingPage: TrackingPageName;
  hookId: EntitlementHookId;
  entryId: string;
  prevPlanPromise: Promise<string | undefined>;
  context: AttributionContext;
};

type MarkedCheckoutContext = {
  trackingPage: TrackingPageName;
  hookId: EntitlementHookId;
  context: AttributionContext;
  expiresAt: number;
};

const CHECKOUT_CONTEXT_TTL_MS = 30 * 60_000;
const pendingCheckoutReturns = new Map<string, PendingCheckoutEntry>();
const recentMarkedCheckoutContexts = new Map<string, MarkedCheckoutContext>();
let checkoutListenersAttached = false;

function checkoutReturnKey(hookId: string, studioId?: string): string {
  return studioId ? `${hookId}:${studioId}` : hookId;
}

function pruneExpiredCheckoutContexts(now = Date.now()): void {
  for (const [key, value] of recentMarkedCheckoutContexts) {
    if (value.expiresAt <= now) recentMarkedCheckoutContexts.delete(key);
  }
}

function flushPendingCheckoutReturns(): void {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  pruneExpiredCheckoutContexts();
  if (pendingCheckoutReturns.size === 0) {
    syncCheckoutReturnListeners();
    return;
  }
  const entries = [...pendingCheckoutReturns.values()];
  pendingCheckoutReturns.clear();
  for (const entry of entries) {
    void refreshEntitlementAfterCheckout(
      entry.trackingPage,
      entry.hookId,
      entry.entryId,
      entry.prevPlanPromise,
      undefined,
      entry.context,
    );
  }
  syncCheckoutReturnListeners();
}

function handleDetachedPlansOpened(event: Event): void {
  const detail = (event as CustomEvent<UpgradePlansOpenedDetail>).detail;
  if (!detail || detail.claimed) return;
  pruneExpiredCheckoutContexts();
  // Live mounted hooks claim synchronously (or in a first-turn microtask) first; defer one tick
  // further so a hidden/unmounted marked entry only claims when no live hook handled the event.
  const scopedKey = detail.studioId ? checkoutReturnKey(detail.hookId, detail.studioId) : undefined;
  const fallbackKey = scopedKey && recentMarkedCheckoutContexts.has(scopedKey)
    ? scopedKey
    : checkoutReturnKey(detail.hookId);
  const fallback = recentMarkedCheckoutContexts.get(fallbackKey);
  if (!fallback) return;
  void Promise.resolve().then(() => queueMicrotask(() => {
    if (detail.claimed) return;
    detail.claimed = true;
    recentMarkedCheckoutContexts.delete(fallbackKey);
    armCheckoutReturn(fallback.trackingPage, fallback.hookId, detail.entryId, fallback.context, false);
  }));
}

function syncCheckoutReturnListeners(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  pruneExpiredCheckoutContexts();
  const needed = pendingCheckoutReturns.size > 0 || recentMarkedCheckoutContexts.size > 0;
  if (needed && !checkoutListenersAttached) {
    window.addEventListener('focus', flushPendingCheckoutReturns);
    document.addEventListener('visibilitychange', flushPendingCheckoutReturns);
    window.addEventListener(UPGRADE_PLANS_OPENED_EVENT, handleDetachedPlansOpened);
    checkoutListenersAttached = true;
  } else if (!needed && checkoutListenersAttached) {
    window.removeEventListener('focus', flushPendingCheckoutReturns);
    document.removeEventListener('visibilitychange', flushPendingCheckoutReturns);
    window.removeEventListener(UPGRADE_PLANS_OPENED_EVENT, handleDetachedPlansOpened);
    checkoutListenersAttached = false;
  }
}

function armCheckoutReturn(
  trackingPage: TrackingPageName,
  hookId: EntitlementHookId,
  entryId: string,
  context: AttributionContext,
  rememberForSignIn: boolean,
): void {
  const key = checkoutReturnKey(hookId, context.studioId);
  pendingCheckoutReturns.set(key, {
    trackingPage,
    hookId,
    entryId,
    prevPlanPromise: captureCurrentPlan(),
    context,
  });
  if (rememberForSignIn) {
    recentMarkedCheckoutContexts.set(key, {
      trackingPage,
      hookId,
      context,
      expiresAt: Date.now() + CHECKOUT_CONTEXT_TTL_MS,
    });
  }
  syncCheckoutReturnListeners();
}

/** Shared checkout-return listener for PricingEntry, BlackFridayTopBanner, and Studio gates. */
export function useCheckoutReturnRefresh(
  trackingPage: TrackingPageName,
  hookId: EntitlementHookId,
  context?: AttributionContext,
) {
  const studioId = context?.studioId;
  const modality = context?.modality;
  const entryFrom = context?.entryFrom;

  useEffect(() => {
    const refreshContext: AttributionContext = {
      ...(studioId ? { studioId } : {}),
      ...(modality ? { modality } : {}),
      ...(entryFrom ? { entryFrom } : {}),
    };
    // A guest's upgrade click opens the plans dialog only after sign-in; returning from the sign-in page spent the
    // pending refresh, so the dialog opening arms it again. One entry claims the event when several share a hook.
    const onPlansOpened = (event: Event) => {
      const detail = (event as CustomEvent<UpgradePlansOpenedDetail>).detail;
      if (!detail || detail.claimed || detail.hookId !== hookId) return;
      const claim = () => {
        if (detail.claimed) return;
        detail.claimed = true;
        recentMarkedCheckoutContexts.delete(checkoutReturnKey(hookId, studioId));
        armCheckoutReturn(trackingPage, hookId, detail.entryId, refreshContext, false);
      };
      // Entries sharing a hook (the header banner and the game feed banner) differ by studio. The entry of the
      // clicked studio takes it at once; an entry with no studio of its own only when none of them did.
      if (studioId && detail.studioId) { if (studioId === detail.studioId) claim(); }
      else queueMicrotask(claim);
    };
    window.addEventListener(UPGRADE_PLANS_OPENED_EVENT, onPlansOpened);
    return () => {
      window.removeEventListener(UPGRADE_PLANS_OPENED_EVENT, onPlansOpened);
    };
  }, [trackingPage, hookId, studioId, modality, entryFrom]);

  return useCallback((entryId: string) => {
    const refreshContext: AttributionContext = {
      ...(studioId ? { studioId } : {}),
      ...(modality ? { modality } : {}),
      ...(entryFrom ? { entryFrom } : {}),
    };
    armCheckoutReturn(trackingPage, hookId, entryId, refreshContext, true);
  }, [trackingPage, hookId, studioId, modality, entryFrom]);
}
