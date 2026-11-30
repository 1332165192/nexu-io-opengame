import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useAccountSummary } from '../motion/AccountSettings';
import { readAccountPlan, useCheckoutReturnRefresh } from '../motion/entitlementAttribution';
import { campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps } from '../motion/campaignAttribution';
import { trackMotion } from '../motion/tracking';
import './FableSpotlight.css';

/** Plans that include Claude Fable 5.2 (metered on Pro and Max). */
const FABLE_PLANS = new Set(['pro', 'max']);
const HOOK_ID = 'fable52_spotlight' as const;
type FablePage = 'explore' | 'creative_studio';

export type FableSpotlightGame = { id: string; title: string; cover: string | null };

/**
 * Explore spotlight for Claude Fable 5.2: a wall of community games made with it, a way into the Fable 5.2
 * filter, and the route to using the model — straight into the composer on Pro/Max, Pricing otherwise.
 */
type FableArea = 'campaign_banner' | 'game_market';

/**
 * The paid route to Claude Fable 5.2, shared by the home spotlight and the Fable 5.2 topic strip: Pricing for free
 * and signed-out users (attributed to hook_id fable52_spotlight), a Fable 5.2 brief in the composer on Pro/Max.
 */
export function useFableModelCta(page: FablePage, area: FableArea, onStartWithFable: () => void) {
  const fields = page === 'explore' ? { page_name: 'explore' } as const : { page_name: 'creative_studio', studio_id: 'game' } as const;
  const context = { studioId: page === 'explore' ? 'explore' : 'game', modality: 'all' } as const;
  const { t, locale } = useI18n();
  const { account } = useAccountSummary();
  const plan = readAccountPlan(account);
  const canUseFable = Boolean(plan && FABLE_PLANS.has(plan));
  const [entryId, setEntryId] = useState(() => newCampaignEntryId());
  const markCheckoutReturn = useCheckoutReturnRefresh(page, HOOK_ID, context);
  const pricingHref = campaignPricingUrl(locale, 'opengame_fable52_spotlight', entryId, context);
  const click = (element: 'claim_offer' | 'start_use' | 'category_select' | 'filter_clear', detail: number, id = entryId) =>
    void trackMotion('ui_click', {
      ...fields, area, element, hook_id: HOOK_ID, entry_id: id,
      interaction_method: detail === 0 ? 'keyboard' : 'pointer',
    });
  const openPricing = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    markCheckoutReturn(clickedId);
    click('claim_offer', event.detail, clickedId);
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_fable52_spotlight', clickedId, context);
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };
  const primary = (className: string) => canUseFable ? (
    <button type="button" className={className} onClick={event => { click('start_use', event.detail); onStartWithFable(); }}>
      {t('Make a game with Fable 5.2')}<RemixIcon name="arrow-right-line" size={14} />
    </button>
  ) : (
    <a className={className} href={pricingHref} onClick={openPricing} {...pricingLinkTargetProps()}>
      {t('Get Pro to use Fable 5.2')}<RemixIcon name="arrow-right-line" size={14} />
    </a>
  );
  return { canUseFable, entryId, click, primary };
}

/**
 * Explore spotlight for Claude Fable 5.2: a wall of community games made with it, a way into the Fable 5.2
 * topic, and the route to using the model — straight into the composer on Pro/Max, Pricing otherwise.
 */
export function FableSpotlight({ games, count, onBrowse, onStartWithFable }: {
  games: readonly FableSpotlightGame[];
  count: number;
  onBrowse: () => void;
  onStartWithFable: () => void;
}) {
  const { t } = useI18n();
  const { canUseFable, entryId, click, primary } = useFableModelCta('explore', 'campaign_banner', onStartWithFable);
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
      void trackMotion('surface_view', { page_name: 'explore', area: 'campaign_banner', element: 'banner', hook_id: HOOK_ID, entry_id: entryId });
    }, { threshold: [0.5] });
    observer.observe(node);
    return () => observer.disconnect();
  }, [entryId]);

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
          {primary('om-sa-fable-primary')}
          <button type="button" className="om-sa-fable-secondary" onClick={event => { click('category_select', event.detail); onBrowse(); }}>
            <RemixIcon name="gamepad-line" size={14} />{t('Play {count} Fable games', { count })}
          </button>
        </div>
        <small className="om-sa-fable-note">{canUseFable ? t('Included in your plan, billed by usage.') : t('Available on Pro and Max, billed by usage.')}</small>
      </div>
    </section>
  );
}

/** Topic strip above the market grid while the model filter is on Claude Fable 5.2. */
export function FableTopicStrip({ count, onExit, onStartWithFable }: { count: number; onExit: () => void; onStartWithFable: () => void }) {
  const { t } = useI18n();
  const { click, primary } = useFableModelCta('creative_studio', 'game_market', onStartWithFable);
  return (
    <div className="om-sa-fable-strip" role="status">
      <span className="om-sa-fable-strip-mark">FABLE 5.2</span>
      <span className="om-sa-fable-strip-text">{t('Topic: {count} games made with Claude Fable 5.2', { count })}</span>
      {primary('om-sa-fable-strip-cta')}
      <button type="button" className="om-sa-fable-strip-exit" onClick={event => { click('filter_clear', event.detail); onExit(); }}>
        <RemixIcon name="close-line" size={13} />{t('Exit topic')}
      </button>
    </div>
  );
}
