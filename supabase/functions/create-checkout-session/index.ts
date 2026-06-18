// Creates a Stripe Checkout session for the lifetime-unlock price. No
// account/auth required — entitlement is anonymous, keyed by a
// client-generated device id plus the email Stripe Checkout always
// collects. Stripe secret key never touches the client.
import Stripe from 'npm:stripe@^17';
import { corsHeadersFor } from '../_shared/cors.ts';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
  apiVersion: '2025-09-30.clover',
});

const PRICE_ID = Deno.env.get('STRIPE_PRICE_ID')!;
const SUCCESS_URL = Deno.env.get('CHECKOUT_SUCCESS_URL')!;
const CANCEL_URL = Deno.env.get('CHECKOUT_CANCEL_URL')!;

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { deviceId } = await req.json();
    if (typeof deviceId !== 'string' || deviceId.length < 6) {
      return new Response(JSON.stringify({ error: 'Missing deviceId' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price: PRICE_ID, quantity: 1 }],
      client_reference_id: deviceId,
      success_url: `${SUCCESS_URL}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: CANCEL_URL,
      metadata: { device_id: deviceId },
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
