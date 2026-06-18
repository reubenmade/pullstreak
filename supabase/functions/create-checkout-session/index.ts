// Creates a Stripe Checkout session for the lifetime-unlock price. No
// account/auth required — entitlement is anonymous, keyed by a
// client-generated device id plus the email Stripe Checkout always
// collects. Stripe secret key never touches the client.
import Stripe from 'npm:stripe@^17';
import { corsHeadersFor, isAllowedOrigin } from '../_shared/cors.ts';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
  apiVersion: '2025-09-30.clover',
});

const PRICE_ID = Deno.env.get('STRIPE_PRICE_ID')!;
const CONTROL_PRICE_ID = Deno.env.get('STRIPE_PRICE_ID_2_USD') ?? PRICE_ID;
const TEST_PRICE_ID = Deno.env.get('STRIPE_PRICE_ID_3_USD')!;
const FALLBACK_SUCCESS_URL = Deno.env.get('CHECKOUT_SUCCESS_URL')!;
const FALLBACK_CANCEL_URL = Deno.env.get('CHECKOUT_CANCEL_URL')!;

function withQueryParam(rawUrl: string, key: string, value: string) {
  const url = new URL(rawUrl);
  url.searchParams.set(key, value);
  return url;
}

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { deviceId, experimentVariant } = await req.json();
    if (typeof deviceId !== 'string' || deviceId.length < 6) {
      return new Response(JSON.stringify({ error: 'Missing deviceId' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const variant = experimentVariant === 'test' ? 'test' : 'control';
    const priceId = variant === 'test' ? TEST_PRICE_ID : CONTROL_PRICE_ID;
    const priceAmountUsd = variant === 'test' ? 3 : 2;

    // Redirect back to whichever origin the request actually came from, not
    // a hardcoded one - otherwise a checkout started from a different live
    // domain than the configured success/cancel URL comes back to a
    // different origin's sessionStorage/localStorage, losing the in-progress
    // edit session and paid state.
    const requestOrigin = req.headers.get('Origin');
    const baseUrl = isAllowedOrigin(requestOrigin) ? `${requestOrigin}/` : null;
    const successUrl = withQueryParam(baseUrl ?? FALLBACK_SUCCESS_URL, 'checkout', 'success');
    successUrl.searchParams.set('session_id', '{CHECKOUT_SESSION_ID}');
    const cancelUrl = withQueryParam(baseUrl ?? FALLBACK_CANCEL_URL, 'checkout', 'cancel');

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: deviceId,
      success_url: successUrl.toString(),
      cancel_url: cancelUrl.toString(),
      metadata: {
        device_id: deviceId,
        experiment_flag_key: 'pricing-lifetime-unlock',
        experiment_variant: variant,
        price_variant: variant === 'test' ? 'test_3usd' : 'control_2usd',
        price_amount_usd: String(priceAmountUsd),
      },
    });

    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('create-checkout-session error', error);
    return new Response(JSON.stringify({ error: 'Internal error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
