# Stripe + Supabase Setup Handoff

## Goal

Set up the backend pieces required for the PostHog pricing experiment already wired into the app:

- `control` price: `$2`
- `test` price: `$3`
- PostHog experiment key: `pricing-lifetime-unlock`

The frontend and analytics wiring are already implemented. This handoff is only for Stripe and Supabase configuration.

## What Is Already Done In Code

The app already:

- reads a PostHog multivariate flag `pricing-lifetime-unlock`
- switches visible price copy between `$2` and `$3`
- sends the assigned experiment variant to Supabase `create-checkout-session`
- chooses the Stripe price server-side based on the variant
- stores the variant in Stripe Checkout metadata
- confirms the purchased variant on return before tracking `checkout_completed`

Relevant files:

- [src/lib/pricing.ts](/Users/reubenposthuma/DEV/pixel-stretch-app/src/lib/pricing.ts:1)
- [src/components/PaywallModal.tsx](/Users/reubenposthuma/DEV/pixel-stretch-app/src/components/PaywallModal.tsx:1)
- [supabase/functions/create-checkout-session/index.ts](/Users/reubenposthuma/DEV/pixel-stretch-app/supabase/functions/create-checkout-session/index.ts:1)
- [supabase/functions/confirm-checkout-session/index.ts](/Users/reubenposthuma/DEV/pixel-stretch-app/supabase/functions/confirm-checkout-session/index.ts:1)
- [docs/pricing-experiment.md](/Users/reubenposthuma/DEV/pixel-stretch-app/docs/pricing-experiment.md:1)

## Stripe Tasks

Create two Stripe prices for the same lifetime unlock product:

1. Control price
   - amount: `$2 USD`
   - billing: one-time payment
   - recommended nickname: `pullstreak_lifetime_2usd`
2. Test price
   - amount: `$3 USD`
   - billing: one-time payment
   - recommended nickname: `pullstreak_lifetime_3usd`

Notes:

- Reusing one product with two prices is fine.
- Keep both prices active during the experiment.
- Do not delete the existing `$2` price if it is already in use.

Capture these values:

- `STRIPE_PRICE_ID_2_USD`
- `STRIPE_PRICE_ID_3_USD`

## Supabase Secrets To Set

Set these Edge Function secrets in Supabase:

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `STRIPE_PRICE_ID_2_USD`
- `STRIPE_PRICE_ID_3_USD`
- `CHECKOUT_SUCCESS_URL`
- `CHECKOUT_CANCEL_URL`

Compatibility note:

- `STRIPE_PRICE_ID` is still used by the code as a fallback for control if `STRIPE_PRICE_ID_2_USD` is missing, but the experiment should not be considered fully configured until both explicit price IDs are set.

## Expected URL Behavior

The checkout function now appends:

- success: `?checkout=success&session_id=...`
- cancel: `?checkout=cancel`

That is used by the app to track:

- `checkout_returned`
- `checkout_completed`
- `checkout_completion_failed`

So `CHECKOUT_SUCCESS_URL` and `CHECKOUT_CANCEL_URL` should point back to the live app URL.

For production, that should likely be:

- `https://pullstreak.pages.dev/?checkout=success` is **not** required manually
- just set the base app URL, for example `https://pullstreak.pages.dev/`

The function adds the query params itself.

## Stripe Webhook Expectations

The webhook function should keep receiving `checkout.session.completed`.

It currently records purchases in Supabase and relies on:

- `metadata.device_id`
- `metadata.experiment_variant`
- `metadata.price_variant`
- `metadata.price_amount_usd`

No schema change is required for the pricing experiment because the purchase record itself is still keyed off the successful checkout session.

## Deployment / Release Steps

1. Create the two Stripe prices.
2. Update Supabase secrets with both new Stripe price IDs.
3. Redeploy Supabase Edge Functions.
4. Confirm the live app is using the updated functions.
5. In PostHog, create or enable the experiment `pricing-lifetime-unlock` with:
   - `control`
   - `test`
   - `50 / 50` split

## QA Checklist

Test both variants manually before sending traffic:

1. Force `control` in PostHog.
2. Confirm landing pill shows `$2 unlimited`.
3. Confirm paywall shows `$2`.
4. Start checkout and verify Stripe amount is `$2`.
5. Complete purchase and confirm `checkout_completed` has:
   - `experiment_variant=control`
   - `price_variant=control_2usd`

Then:

1. Force `test` in PostHog.
2. Confirm landing pill shows `$3 unlimited`.
3. Confirm paywall shows `$3`.
4. Start checkout and verify Stripe amount is `$3`.
5. Complete purchase and confirm `checkout_completed` has:
   - `experiment_variant=test`
   - `price_variant=test_3usd`

Also verify:

- canceling Stripe returns to the app and fires `checkout_returned` with `result=cancel`
- failed checkout session creation fires `checkout_start_failed`
- successful return from Stripe restores the app state instead of dumping the user back to a blank start

## What Another Agent Does Not Need To Change

They should not need to edit:

- frontend copy logic
- analytics event names
- experiment variant names
- checkout variant plumbing

Those are already implemented.

## Credentials Note

PostHog credentials and other secrets should be used at runtime or in the platform dashboards, but should not be committed into repo files.
