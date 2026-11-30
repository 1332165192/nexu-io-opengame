import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useAccountSummary } from '../motion/AccountSettings';
import { readAccountPlan, useCheckoutReturnRefresh } from '../motion/entitlementAttribution';
import { campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps } from '../motion/campaignAttribution';
import { trackMotion } from '../motion/tracking';

/** Plans that include Claude Fable 5.2 (metered on Pro and Max). */
const FABLE_PLANS = new Set(['pro', 'max']);
const HOOK_ID = 'fable52_spotlight' as const;
const studio = { page_name: 'creative_studio', studio_id: 'game' } as const;

export type FableSpotlightGame = { id: string; title: string; cover: string | null };

/**
 * Game-market spotlight for Claude Fable 5.2: a wall of community games made with it, a way into the Fable 5.2
 * filter, and the route to using the model — straight into the composer on Pro/Max, Pricing otherwise.
 */
export function FableSpotlight({ games, count, onBrowse, onStartWithFable }: {
  games: readonly FableSpotlightGame[];
  count: number;
  onBrowse: () => void;
  onStartWithFable: () => void;
}) {
  const { t, locale } = useI18n();
  const { account } = useAccountSummary();
  const plan = readAccountPlan(account);
  const canUseFable = Boolean(plan && FABLE_PLANS.has(plan));
  const [entryId, setEntryId] = useState(() => newCampaignEntryId());
  const markCheckoutReturn = useCheckoutReturnRefresh('creative_studio', HOOK_ID, { studioId: 'game', modality: 'all' });
  const rootRef = useRef<HTMLElement | null>(null);
  const reportedRef = useRef(false);

  const covers = useMemo(() => games.filter(game => game.cover).slice(0, 24), [games]);
  const rows = useMemo(() => [covers.filter((_, i) => i % 2 === 0), covers.filter((_, i) => i % 2 === 1)], [covers]);

  useEffect(() => {
    const node = rootRef.current;
    if (!node || reportedRef.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (reportedRef.current || !entries.some(entry => entry.intersectionRatio >= 0.5)) return;
      reportedRef.current = true;
      observer.disconnect();
      void trackMotion('surface_view', { ...studio, area: 'campaign_banner', element: 'banner', hook_id: HOOK_ID, entry_id: entryId });
    }, { threshold: [0.5] });
    observer.observe(node);
    return () => observer.disconnect();
  }, [entryId]);

  const pricingHref = campaignPricingUrl(locale, 'opengame_fable52_spotlight', entryId, { studioId: 'game', modality: 'all' });
  const openPricing = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    markCheckoutReturn(clickedId);
    void trackMotion('ui_click', {
      ...studio, area: 'campaign_banner', element: 'claim_offer', hook_id: HOOK_ID, entry_id: clickedId,
      interaction_method: event.detail === 0 ? 'keyboard' : 'pointer',
    });
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_fable52_spotlight', clickedId, { studioId: 'game', modality: 'all' });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };
  const start = (event: MouseEvent<HTMLButtonElement>) => {
    void trackMotion('ui_click', {
      ...studio, area: 'campaign_banner', element: 'start_use', hook_id: HOOK_ID, entry_id: entryId,
      interaction_method: event.detail === 0 ? 'keyboard' : 'pointer',
    });
    onStartWithFable();
  };
  const browse = (event: MouseEvent<HTMLButtonElement>) => {
    void trackMotion('ui_click', {
      ...studio, area: 'campaign_banner', element: 'category_select', hook_id: HOOK_ID, entry_id: entryId,
      interaction_method: event.detail === 0 ? 'keyboard' : 'pointer',
    });
    onBrowse();
  };

  return (
    <section ref={rootRef} className="om-sa-fable-spotlight" aria-label={t('Claude Fable 5.2 spotlight')}>
      <div className="om-sa-fable-wall" aria-hidden="true">
        {rows.map((row, r) => (
          <div key={r} className="om-sa-fable-wall-row" data-row={r}>
            {[...row, ...row].map((game, i) => (
              <img key={`${game.id}-${i}`} src={game.cover ?? undefined} alt="" loading="lazy" draggable={false} />
            ))}
          </div>
        ))}
      </div>
      <div className="om-sa-fable-copy">
        <span className="om-sa-fable-kicker"><RemixIcon name="sparkling-fill" size={12} />{t('New model · Claude Fable 5.2')}</span>
        <h3 className="om-sa-fable-title">FABLE 5.2</h3>
        <p className="om-sa-fable-lead">{t('{count} hit games the community built with Fable 5.2. Play them, then make yours.', { count })}</p>
        <div className="om-sa-fable-actions">
          {canUseFable ? (
            <button type="button" className="om-sa-fable-primary" onClick={start}>
              {t('Make a game with Fable 5.2')}<RemixIcon name="arrow-right-line" size={14} />
            </button>
          ) : (
            <a className="om-sa-fable-primary" href={pricingHref} onClick={openPricing} {...pricingLinkTargetProps()}>
              {t('Get Pro to use Fable 5.2')}<RemixIcon name="arrow-right-line" size={14} />
            </a>
          )}
          <button type="button" className="om-sa-fable-secondary" onClick={browse}>
            <RemixIcon name="gamepad-line" size={14} />{t('Play {count} Fable games', { count })}
          </button>
        </div>
        <small className="om-sa-fable-note">{canUseFable ? t('Included in your plan, billed by usage.') : t('Available on Pro and Max, billed by usage.')}</small>
      </div>
    </section>
  );
}
