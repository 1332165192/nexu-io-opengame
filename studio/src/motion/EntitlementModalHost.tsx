import { readWorkspacePage } from './workspacePageRouting';
import { resolveNavTrackingPage } from '../router/routeRegistry';
import { useEffect, useState } from 'react';
import { cancelAuthPendingIntent } from './authRecoveryStore';
import {
  consumeExternalCheckoutPending,
  entitlementAttributionFields,
  setEntitlementModalOpenSignal,
  subscribeEntitlementModal,
  type EntitlementModalRequest,
} from './entitlementModalBus';
import { gatewayRequest } from './gatewayClient';
import { notifyProvidersChanged } from './useProviderDirectory';

type EntitlementPromoModalComponent = typeof import('./EntitlementPromoModal').EntitlementPromoModal;

let loadedEntitlementPromoModal: EntitlementPromoModalComponent | null = null;
let entitlementPromoModalPromise: Promise<EntitlementPromoModalComponent> | null = null;

function loadEntitlementPromoModal(): Promise<EntitlementPromoModalComponent> {
  if (loadedEntitlementPromoModal) return Promise.resolve(loadedEntitlementPromoModal);
  entitlementPromoModalPromise ??= import('./EntitlementPromoModal')
    .then(mod => {
      loadedEntitlementPromoModal = mod.EntitlementPromoModal;
      return mod.EntitlementPromoModal;
    })
    .catch(error => {
      entitlementPromoModalPromise = null;
      throw error;
    });
  return entitlementPromoModalPromise;
}

/** Warms the lazy entitlement modal chunk & stylesheet off the critical path so the first click opens immediately. */
export function preloadEntitlementPromoModal(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return Promise.resolve();
  return loadEntitlementPromoModal().then(() => undefined, () => undefined);
}

/**
 * Lightweight global host mounted in WorkspaceFrame:
 * 1. Lazily mounts U1 EntitlementPromoModal only when triggered (zero initial bundle overhead).
 * 2. Refreshes account billing & provider directory whenever the user returns to the window
 *    after clicking an external Pricing / Upgrade / Black Friday link.
 */
export function EntitlementModalHost() {
  const [request, setRequest] = useState<EntitlementModalRequest | null>(null);
  const [loadedModal, setLoadedModal] = useState<EntitlementPromoModalComponent | null>(() => loadedEntitlementPromoModal);

  useEffect(() => {
    return subscribeEntitlementModal(next => setRequest(next));
  }, []);

  useEffect(() => {
    setEntitlementModalOpenSignal(Boolean(request));
    return () => setEntitlementModalOpenSignal(false);
  }, [request]);

  // Resolve the modal chunk without <Suspense> so preloaded opens commit synchronously and cold opens avoid React's 300ms Suspense reveal throttle.
  const Modal = loadedEntitlementPromoModal ?? loadedModal;
  useEffect(() => {
    if (!request || Modal) return;
    let cancelled = false;
    void loadEntitlementPromoModal()
      .then(component => {
        if (!cancelled) setLoadedModal(() => component);
      })
      .catch(() => {
        if (!cancelled) {
          if (request.mode === 'guest') cancelAuthPendingIntent();
          setRequest(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [request, Modal]);

  // Warm the modal JS/CSS chunk during browser idle after initial page load so first open avoids a cold network round-trip.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let idleId: number | null = null;
    let timerId: number | null = null;
    const scheduleWarmup = () => {
      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(() => {
          idleId = null;
          preloadEntitlementPromoModal();
        }, { timeout: 2500 });
      } else {
        timerId = window.setTimeout(() => {
          timerId = null;
          preloadEntitlementPromoModal();
        }, 1200);
      }
    };
    if (document.readyState === 'complete') {
      scheduleWarmup();
      return () => {
        const win = window as Window & { cancelIdleCallback?: (id: number) => void };
        if (idleId !== null) win.cancelIdleCallback?.(idleId);
        if (timerId !== null) window.clearTimeout(timerId);
      };
    }
    window.addEventListener('load', scheduleWarmup, { once: true });
    return () => {
      window.removeEventListener('load', scheduleWarmup);
      const win = window as Window & { cancelIdleCallback?: (id: number) => void };
      if (idleId !== null) win.cancelIdleCallback?.(idleId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, []);

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      const pending = consumeExternalCheckoutPending();
      if (!pending) return;
      void (async () => {
        const reportRefresh = (outcome: 'success' | 'failure', planAfter?: string) => {
          if (typeof window === 'undefined') return;
          const attr = entitlementAttributionFields(pending.attribution);
          const route = readWorkspacePage(location.search, location.hash, location.pathname);
          const pageName = resolveNavTrackingPage(route, { templatesPage: route.templates, standaloneMcp: route.settings === 'mcp' && !route.mcpInSettings });
          void import('./tracking').then(({ trackMotion }) => trackMotion('entitlement_refresh_result', {
            page_name: pageName,
            plan_changed: Boolean(attr.user_plan && planAfter && attr.user_plan !== planAfter),
            outcome,
            ...(pending.hookId ? { hook_id: pending.hookId } : {}),
            ...(pending.entryId ? { entry_id: pending.entryId } : {}),
            ...(attr.studio_id ? { studio_id: attr.studio_id } : {}),
            ...(attr.modality ? { modality: attr.modality } : {}),
          }));
        };
        try {
          const summary = await gatewayRequest<{
            plan?: string | null;
            billingUnavailable?: boolean;
            billing?: { plan?: string | null; unavailable?: boolean } | null;
          }>('account/summary?refresh=true');
          notifyProvidersChanged();
          window.dispatchEvent(new Event('motion:account-changed'));
          const unavailable = Boolean(summary?.billing?.unavailable || summary?.billingUnavailable);
          const rawPlan = summary?.plan ?? summary?.billing?.plan;
          const normalized = typeof rawPlan === 'string' && rawPlan.trim()
            ? rawPlan.trim().toLowerCase().replace(/\s+/g, '_')
            : undefined;
          const isPlaceholder = !normalized || normalized === 'cloud' || normalized === 'unknown';
          if (unavailable || isPlaceholder) {
            reportRefresh('failure');
          } else {
            reportRefresh('success', normalized);
          }
        } catch {
          reportRefresh('failure');
        }
      })();
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, []);

  if (!request || !Modal) return null;

  return (
    <Modal
      open
      mode={request.mode}
      hookId={request.hookId}
      entryId={request.entryId}
      attribution={request.attribution}
      returnTo={request.returnTo}
      onClose={() => {
        // Dismissing the guest sign-in prompt cancels the login intent saved by the click.
        if (request.mode === 'guest') cancelAuthPendingIntent();
        setRequest(null);
      }}
    />
  );
}
