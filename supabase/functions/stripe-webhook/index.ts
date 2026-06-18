// Stripe webhook handler. Verifies the signature, then records the
// purchase using the service role (bypasses RLS by design — this is the
// only place that's allowed to happen). Idempotent via
// processed_stripe_events: duplicate deliveries of the same event ID are
// recorded but not re-applied.
import Stripe from 'npm:stripe@^17';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
  apiVersion: '2025-09-30.clover',
});
const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET')!;

const supabaseAdmin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

Deno.serve(async (req) => {
  const signature = req.headers.get('stripe-signature');
  if (!signature) {
    return new Response('Missing signature', { status: 400 });
  }

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret);
  } catch (error) {
    console.error('Webhook signature verification failed', error);
    return new Response('Invalid signature', { status: 400 });
  }

  // Idempotency: insert-or-bail on the event ID before doing anything else.
  const { error: insertEventError } = await supabaseAdmin
    .from('processed_stripe_events')
    .insert({ stripe_event_id: event.id });
  if (insertEventError) {
    console.log(`Event ${event.id} already processed, skipping`);
    return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200 });
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    const deviceId = session.metadata?.device_id ?? session.client_reference_id ?? null;
    const email = session.customer_details?.email ?? session.customer_email ?? null;

    if (!email) {
      console.error('checkout.session.completed with no email', event.id);
      return new Response(JSON.stringify({ received: true, error: 'no email' }), { status: 200 });
    }

    const { error: insertError } = await supabaseAdmin.from('purchases').insert({
      device_id: deviceId,
      email: email.toLowerCase(),
      stripe_customer_id: typeof session.customer === 'string' ? session.customer : null,
      stripe_checkout_session_id: session.id,
      stripe_payment_intent_id:
        typeof session.payment_intent === 'string' ? session.payment_intent : null,
    });

    if (insertError) {
      console.error('Failed to record purchase', insertError);
      return new Response(JSON.stringify({ received: true, error: 'db insert failed' }), {
        status: 500,
      });
    }
  }

  return new Response(JSON.stringify({ received: true }), { status: 200 });
});
