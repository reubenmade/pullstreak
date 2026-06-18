-- Profiles, usage events, and atomic free-tier counters for Pixel Stretch.
-- Free tier: 2 free uploads AND 2 free exports (both gates), no watermark.
-- Paid unlock is lifetime, flipped only by the stripe-webhook edge function
-- via the service role — never directly by client writes.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  free_uploads_used integer not null default 0 check (free_uploads_used >= 0),
  free_exports_used integer not null default 0 check (free_exports_used >= 0),
  is_paid boolean not null default false,
  paid_at timestamptz,
  stripe_customer_id text,
  stripe_checkout_session_id text,
  stripe_payment_intent_id text
);

create table public.usage_events (
  id bigserial primary key,
  user_id uuid references auth.users(id) on delete set null,
  anonymous_id text,
  event_name text not null,
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

-- Records each Stripe webhook delivery by event ID so retried/duplicate
-- deliveries can't double-mutate profiles.is_paid.
create table public.processed_stripe_events (
  stripe_event_id text primary key,
  processed_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.usage_events enable row level security;
alter table public.processed_stripe_events enable row level security;

create policy "Users can read own profile"
on public.profiles for select
using (id = auth.uid());

-- No client update/insert/delete policy on profiles at all: every mutating
-- path goes through the security-definer RPCs below or the service role
-- inside edge functions.

create policy "Users can insert own sparse usage events"
on public.usage_events for insert
with check (user_id = auth.uid() or user_id is null);

create policy "Users can read own usage events"
on public.usage_events for select
using (user_id = auth.uid());

-- processed_stripe_events has no client policies; only the service role
-- (which bypasses RLS) ever touches it.

-- Creates a profile row the moment a user signs up.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Atomically consumes one free upload. Returns true if the upload is
-- allowed (either already paid, or under the free_uploads limit).
create or replace function public.consume_free_upload()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed boolean;
begin
  update public.profiles
  set free_uploads_used = free_uploads_used + 1,
      updated_at = now()
  where id = auth.uid()
    and is_paid = false
    and free_uploads_used < 2
  returning true into allowed;

  if allowed then
    return true;
  end if;

  return exists (
    select 1 from public.profiles where id = auth.uid() and is_paid = true
  );
end;
$$;

-- Atomically consumes one free export. Returns true if the export is
-- allowed (either already paid, or under the free_exports limit).
create or replace function public.consume_free_export()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed boolean;
begin
  update public.profiles
  set free_exports_used = free_exports_used + 1,
      updated_at = now()
  where id = auth.uid()
    and is_paid = false
    and free_exports_used < 2
  returning true into allowed;

  if allowed then
    return true;
  end if;

  return exists (
    select 1 from public.profiles where id = auth.uid() and is_paid = true
  );
end;
$$;

revoke all on function public.consume_free_upload() from public;
revoke all on function public.consume_free_export() from public;
grant execute on function public.consume_free_upload() to authenticated;
grant execute on function public.consume_free_export() to authenticated;
