# Pricing Experiment: $2 vs $3 Lifetime Unlock

## Goal

Measure whether moving the lifetime unlock from `$2` to `$3` increases revenue per visitor without causing too much conversion drop-off.

## PostHog Setup

- Experiment / feature flag key: `pricing-lifetime-unlock`
- Variants:
  - `control` = `$2`
  - `test` = `$3`
- Suggested split: `50 / 50`
- Audience: anonymous web visitors

## Hypothesis

The `$3` price will reduce checkout conversion somewhat, but total revenue per landing-page visitor may still improve enough to justify the higher price.

## Primary Metric

- `checkout_completed`

Read this by:

- `experiment_variant`
- `price_variant`

## Secondary Metrics

- `paywall_viewed`
- `paywall_dismissed`
- `checkout_started`
- `checkout_returned`
- `checkout_start_failed`
- `checkout_completion_failed`
- `photo_upload_completed`
- `export_flow_started`

## Recommended Funnels

1. `landing_page_viewed -> photo_upload_completed`
2. `photo_upload_completed -> editor_phase_viewed` with `phase=shape`
3. `editor_phase_viewed -> export_flow_started`
4. `paywall_viewed -> checkout_started`
5. `checkout_started -> checkout_completed`

## Guardrails

- `export_render_failed`
- `subject_detection_failed`
- `subject_detection_cancelled`

These should stay flat across variants. If they move, the pricing test is probably confounded by something else.

## Stripe Setup

Create two Stripe prices:

1. `$2 USD` lifetime unlock
2. `$3 USD` lifetime unlock

Configure these Supabase Edge Function secrets:

- `STRIPE_PRICE_ID_2_USD`
- `STRIPE_PRICE_ID_3_USD`

Compatibility note:

- `STRIPE_PRICE_ID` still works as a fallback for control, but both explicit price IDs should be configured before the experiment is considered launch-ready.

## Implementation Notes

The app now:

- Reads the PostHog multivariate feature flag `pricing-lifetime-unlock`
- Swaps landing and paywall price copy based on the assigned variant
- Sends the assigned variant into `create-checkout-session`
- Chooses the correct Stripe price server-side
- Writes the pricing variant into Stripe metadata
- Confirms the purchased variant on return before tracking `checkout_completed`

## Event Inventory

- `landing_page_viewed`
- `photo_upload_started`
- `photo_upload_completed`
- `editor_phase_viewed`
- `editor_axis_selected`
- `editor_ribbon_stretched`
- `export_flow_started`
- `export_render_started`
- `export_render_completed`
- `export_render_failed`
- `export_downloaded`
- `export_shared`
- `paywall_viewed`
- `paywall_dismissed`
- `checkout_started`
- `checkout_start_failed`
- `checkout_returned`
- `checkout_completed`
- `checkout_completion_failed`
- `purchase_restore_viewed`
- `purchase_restore_started`
- `purchase_restore_completed`
- `purchase_restore_failed`
- `subject_detection_started`
- `subject_detection_completed`
- `subject_detection_failed`
- `subject_detection_cancelled`
