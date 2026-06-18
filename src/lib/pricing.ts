export const PRICE_EXPERIMENT_FLAG_KEY = 'pricing-lifetime-unlock';

export type PricingExperimentVariant = 'control' | 'test';

export interface PricingConfig {
  experiment_flag_key: string;
  experiment_variant: PricingExperimentVariant;
  price_variant: 'control_2usd' | 'test_3usd';
  price_label: '$2' | '$3';
  price_amount_usd: 2 | 3;
  unlimited_badge_copy: '$2 unlimited' | '$3 unlimited';
  paywall_body_copy: string;
  paywall_cta_copy: string;
}

const CONTROL_PRICING: PricingConfig = {
  experiment_flag_key: PRICE_EXPERIMENT_FLAG_KEY,
  experiment_variant: 'control',
  price_variant: 'control_2usd',
  price_label: '$2',
  price_amount_usd: 2,
  unlimited_badge_copy: '$2 unlimited',
  paywall_body_copy: 'Go unlimited for $2 — all the photos & videos you want.',
  paywall_cta_copy: 'Pay $2 — go unlimited',
};

const TEST_PRICING: PricingConfig = {
  experiment_flag_key: PRICE_EXPERIMENT_FLAG_KEY,
  experiment_variant: 'test',
  price_variant: 'test_3usd',
  price_label: '$3',
  price_amount_usd: 3,
  unlimited_badge_copy: '$3 unlimited',
  paywall_body_copy: 'Go unlimited for $3 — all the photos & videos you want.',
  paywall_cta_copy: 'Pay $3 — go unlimited',
};

export const DEFAULT_PRICING_CONFIG = CONTROL_PRICING;

export function pricingConfigForVariant(
  variant: string | boolean | null | undefined,
): PricingConfig {
  return variant === 'test' ? TEST_PRICING : CONTROL_PRICING;
}

export function pricingAnalyticsProperties(config: PricingConfig) {
  return {
    experiment_flag_key: config.experiment_flag_key,
    experiment_variant: config.experiment_variant,
    price_variant: config.price_variant,
    price_label: config.price_label,
    price_amount_usd: config.price_amount_usd,
  };
}
