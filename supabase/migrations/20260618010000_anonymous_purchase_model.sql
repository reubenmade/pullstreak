-- Switches from an auth.users-backed entitlement model to an anonymous one:
-- no accounts, payment-first. The paying device unlocks immediately via a
-- server-verified Stripe Checkout session id; other devices can restore via
-- the email Stripe collects at checkout (Checkout always asks for it).
-- Free upload/export counts go back to being a pure client-side
-- localStorage throttle, same as before Supabase was wired in - there's no
-- authenticated user to attach a server-side counter to anymore.

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();
drop function if exists public.consume_free_upload();
drop function if exists public.consume_free_export();
drop table if exists public.usage_events;
drop table if exists public.profiles;

create table public.purchases (
  id bigserial primary key,
  device_id text,
  email text not null,
  stripe_customer_id text,
  stripe_checkout_session_id text not null unique,
  stripe_payment_intent_id text,
  paid_at timestamptz not null default now()
);

create index purchases_email_idx on public.purchases (lower(email));

alter table public.purchases enable row level security;

-- No client policies at all: this table is only ever read/written by edge
-- functions using the service role (webhook insert, restore-purchase
-- lookup). Anon/authenticated roles get nothing.
