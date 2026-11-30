import type { MouseEvent } from 'react';
import { campaignPlansAttribution, type CampaignEntrySource, type CampaignPricingContext } from './campaignAttribution';
import { gatewayRequest } from './gatewayClient';
import { getMotionSignedIn } from './trackingContext';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import type { MonetizationModality } from '../../../shared/product-identity';

/** Where an upgrade click lands, reported as `destination` on the click. */
export type UpgradeDestination = 'amr_plans' | 'landing_pricing';

/** A signed-in account goes to the console plans dialog; a guest, or an account not known yet, to public Pricing. */
export function upgradeDestination(): UpgradeDestination {
  return getMotionSignedIn() === true ? 'amr_plans' : 'landing_pricing';
}

/**
 * Opens the console plans dialog for a signed-in account through the local service, the same way Settings › Upgrade
 * does: the system browser that holds the OpenDesign session, with a one-time account intent when available.
 */
export async function openPlansDialog(source: CampaignEntrySource, entryId: string, context?: Pick<CampaignPricingContext, 'studioId' | 'modality'>) {
  return openPlansDialogWith(campaignPlansAttribution(source, entryId, context));
}
/** Same, for an entry that is not a Pricing link source: `hookId` becomes `od_entry_source`. */
export async function openPlansDialogWith(attribution: { hookId: EntitlementHookId; entryId: string; studioId?: string; modality?: MonetizationModality }) {
  const { url, opened } = await gatewayRequest<{ url: string; opened: boolean }>('settings/account/subscription', 'POST', attribution);
  if (opened) return;
  const page = window.open(url, '_blank');
  if (page) page.opener = null;
  else window.location.assign(url);
}

/**
 * Click handler step for an upgrade link whose `href` is the Pricing page. Signed in, it cancels the Pricing navigation
 * and opens the plans dialog instead, so the account does not pick a plan on Pricing and subscribe again; if the
 * service cannot open it, the Pricing link opens as before. A guest keeps the Pricing link. Call it after the link's
 * `href` is final for this click; it returns the destination to report on the click.
 */
export function routeUpgradeClick(
  event: MouseEvent<HTMLAnchorElement>,
  source: CampaignEntrySource,
  entryId: string,
  context?: Pick<CampaignPricingContext, 'studioId' | 'modality'>,
  /** The entry's own sign-in state when it knows it (a card shown only to signed-in accounts); otherwise the app's. */
  signedIn?: boolean,
): UpgradeDestination {
  if ((signedIn ?? getMotionSignedIn()) !== true) return 'landing_pricing';
  const pricingHref = event.currentTarget.href;
  event.preventDefault();
  void openPlansDialog(source, entryId, context).catch(() => {
    // The click's own navigation was cancelled; a blocked new tab must still leave the account somewhere to pay.
    const page = window.open(pricingHref, '_blank');
    if (page) page.opener = null;
    else window.location.assign(pricingHref);
  });
  return 'amr_plans';
}
