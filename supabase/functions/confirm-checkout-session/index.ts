// Called right after the Stripe Checkout redirect back to the app. Verifies
// payment status with Stripe directly rather than trusting the
// `?checkout=success` query param on its own, which anyone could type into
// the URL bar by hand.
import Stripe from 'npm:stripe@^17';
import { corsHeadersFor } from '../_shared/cors.ts';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
  apiVersion: '2025-09-30.clover',
});

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { sessionId } = await req.json();
    if (typeof sessionId !== 'string' || !sessionId.startsWith('cs_')) {
      return new Response(JSON.stringify({ ok: false }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const ok = session.payment_status === 'paid';
    return new Response(JSON.stringify({
      ok,
      email: ok ? session.customer_details?.email : null,
      experimentVariant: ok ? session.metadata?.experiment_variant ?? null : null,
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('confirm-checkout-session error', error);
    return new Response(JSON.stringify({ ok: false }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
