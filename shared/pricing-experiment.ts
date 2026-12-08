// Commercial browsing only; feature gates and explicit account actions are not experiment entries.
export const pricingExperimentHooks = [
  'header_pricing', 'bf_banner', 'explore_bf_hero', 'explore_bf_grid', 'model_hub_bf_pill',
] as const;

export type PricingExperimentHook = typeof pricingExperimentHooks[number];

export function isPricingExperimentHook(value: unknown): value is PricingExperimentHook {
  return typeof value === 'string' && (pricingExperimentHooks as readonly string[]).includes(value);
}

export const pricingExperimentId = 'opengame_pricing_first_v1';
