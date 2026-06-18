// Lets someone unlock on a new device by typing the email they paid with.
// This is a friction-reduction convenience, not real account security — a
// $2 toy app doesn't warrant building auth for this. Uses the service role
// because the purchases table has no client-facing RLS policies at all.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeadersFor } from '../_shared/cors.ts';

const supabaseAdmin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { email } = await req.json();
    if (typeof email !== 'string' || !email.includes('@')) {
      return new Response(JSON.stringify({ restored: false }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data, error } = await supabaseAdmin
      .from('purchases')
      .select('id')
      .ilike('email', email.trim())
      .limit(1);

    if (error) {
      console.error('restore-purchase lookup failed', error);
      return new Response(JSON.stringify({ restored: false }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ restored: (data?.length ?? 0) > 0 }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('restore-purchase error', error);
    return new Response(JSON.stringify({ restored: false }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
