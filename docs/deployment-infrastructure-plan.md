# Pixel Stretch Deployment & Infrastructure Plan

Last updated: 2026-06-18

> **Status:** Phase 1 implemented. Supabase, Stripe (test mode), PostHog, and Cloudflare Pages are live, with CI/CD deploying every push to `main` via GitHub Actions — see `CLAUDE.md` for the deploy flow and the actual entitlement model used (anonymous payment-first, not the auth-based one originally sketched below). Treat this doc as the original design rationale; `CLAUDE.md` reflects current reality.

## Goal

Ship a viral, mobile-first pixel-stretch editor that can survive very large traffic spikes cheaply.

The core constraint is simple: **image processing must stay entirely client-side**. If uploaded images, rendered stills, or generated videos touch our backend, the economics change immediately. The backend should only handle identity, entitlements, Stripe webhooks, upload/export counters, and minimal analytics routing.

## Recommended Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Static frontend hosting | Cloudflare Pages | Static asset requests are unlimited/free on Pages, and Cloudflare Pages advertises unlimited static requests and bandwidth on the free tier. Good fit for sudden social traffic. |
| Optional edge/API routing | Cloudflare Workers, only if needed | Useful for config, redirects, auth helpers, or lightweight API proxying. Do not put image processing here. Workers have separate pricing/limits. |
| Auth + app database | Supabase Auth + Postgres | Fastest practical path for Google/Apple/Facebook login, entitlement rows, upload counters, RLS, and Stripe webhook persistence. |
| Payments | Stripe Checkout | Hosted checkout reduces PCI/security burden. Use one-time $1 payment for unlimited exports/uploads, unless pricing later changes. |
| Analytics | PostHog Cloud | Product funnel analytics, feature flags, and optional session replay. Must be sampled/capped to avoid analytics becoming the main cost. |
| Error monitoring | Sentry or PostHog error tracking | Need client-side crashes, browser support issues, and video export failures surfaced quickly. |
| Secrets | Cloudflare/Supabase env vars | No service-role secrets in frontend. Ever. |

Primary source links:

- [Cloudflare Pages pricing](https://pages.cloudflare.com/)
- [Cloudflare Pages Functions pricing docs](https://developers.cloudflare.com/pages/functions/pricing/)
- [Cloudflare Workers pricing docs](https://developers.cloudflare.com/workers/platform/pricing/)
- [Supabase pricing](https://supabase.com/pricing)
- [Supabase Edge Functions pricing docs](https://supabase.com/docs/guides/functions/pricing)
- [Stripe pricing](https://stripe.com/pricing)
- [Stripe Checkout](https://stripe.com/payments/checkout)
- [PostHog pricing](https://posthog.com/pricing)

## Traffic Assumptions

These are deliberately aggressive enough to reveal weak points:

| Scenario | Visitors/day | Upload attempts/day | Exports/day | Notes |
| --- | ---: | ---: | ---: | --- |
| Normal early launch | 1k-10k | 500-5k | 100-1k | Mostly free traffic validation. |
| Viral spike | 100k-500k | 50k-250k | 10k-75k | Must not create server compute proportional to edits. |
| Very viral week | 1m-5m total | 500k-2m | 100k-500k | Analytics and auth can become the cost center. |

The app can survive this only if:

1. The SPA bundle and public assets are served from Cloudflare’s static layer.
2. Images are never uploaded to us.
3. Video generation happens in browser via canvas/WebCodecs/MediaRecorder-style APIs.
4. Backend calls happen only at gate moments, not every drag/move/render.

## Runtime Architecture

```mermaid
flowchart LR
  U["User browser"] --> CF["Cloudflare Pages static app"]
  U --> PH["PostHog analytics"]
  U --> SBAuth["Supabase Auth"]
  U --> SBDB["Supabase Postgres"]
  U --> Stripe["Stripe Checkout"]
  Stripe --> SBFunc["Supabase Edge Function webhook"]
  SBFunc --> SBDB

  subgraph Browser
    Img["Local image file"]
    Canvas["Canvas renderer"]
    Video["Replay video generation"]
    LocalGate["localStorage soft gate"]
    Img --> Canvas --> Video
  end

  Browser -. "no image bytes leave device" .- CF
```

## Frontend Hosting Plan

Deploy the app as a static Vite build to Cloudflare Pages:

```bash
npm run build
```

Build output:

```text
dist/
```

Cloudflare Pages settings:

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Output directory | `dist` |
| Node version | Pin to current local LTS-compatible version in Pages env |
| Functions | Avoid initially |
| Asset caching | Long-cache hashed assets; no-cache `index.html` |

Important: keep the app a static SPA. Do not add Cloudflare Pages Functions for normal page traffic unless there is a specific reason. Cloudflare docs distinguish static asset requests from Function invocations; static requests are the cheap path.

## Backend Plan

### Supabase Tables

Minimal schema:

```sql
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  free_uploads_used integer not null default 0,
  free_exports_used integer not null default 0,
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
```

Keep `usage_events` extremely sparse. PostHog should own analytics volume. Supabase should only store security/entitlement-relevant events.

### Row Level Security

Required policies:

```sql
alter table public.profiles enable row level security;
alter table public.usage_events enable row level security;

create policy "Users can read own profile"
on public.profiles for select
using (id = auth.uid());

create policy "Users can update limited own profile fields"
on public.profiles for update
using (id = auth.uid())
with check (id = auth.uid());

create policy "Users can insert own sparse usage events"
on public.usage_events for insert
with check (user_id = auth.uid() or user_id is null);
```

Do **not** let the client directly set:

- `is_paid`
- `paid_at`
- `stripe_customer_id`
- `stripe_checkout_session_id`
- `stripe_payment_intent_id`

Those must only be written by a server-side webhook/function using the Supabase service role key.

### Server Functions

Use Supabase Edge Functions for:

1. `create-checkout-session`
2. `stripe-webhook`
3. `consume-free-export` or `consume-free-upload`

Make the counter consumption function atomic. Do not implement this as client read -> client increment -> client write; that is raceable.

Better shape:

```sql
create or replace function public.consume_free_export()
returns boolean
language plpgsql
security definer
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

  return coalesce(allowed, false);
end;
$$;
```

Then expose this through an RPC call with tight grants.

## Auth & Payment Flow

Recommended funnel:

1. Visitor lands directly on upload.
2. Visitor can upload/edit immediately.
3. `localStorage` tracks free upload attempts before login.
4. After 1-2 free attempts, "go unlimited for $1" appears before starting a new upload or exporting.
5. Sign-in is embedded in the paywall: Google, Apple, Facebook.
6. After auth, create Stripe Checkout session.
7. Stripe webhook marks `profiles.is_paid = true`.
8. Client refreshes profile and unlocks unlimited use.

### Important Payment Hole

A $1 one-time purchase is attractive for conversion, but Stripe fixed fees are chunky on very small payments. On US standard card pricing, a $1 charge at 2.9% + 30c leaves roughly $0.67 before any other costs. For NZ/international cards, economics may differ. This is still probably fine for a viral toy, but:

- Test `$1`, `$2`, and `$3` pricing quickly.
- Consider "unlimited today/week" rather than lifetime unlimited if repeat costs emerge.
- Consider a watermark-free export upsell if download/share volume is high.

## Client-Side Processing Rules

Hard requirements:

- No uploaded image is sent to Cloudflare, Supabase, Stripe, PostHog, or Sentry.
- No rendered PNG/video is sent to our backend.
- No base64 image data in analytics events.
- No screenshots/session replay capturing the canvas by default.
- Video export is generated locally.

Allowed:

- File dimensions.
- Browser/device capability.
- Operation timings.
- Export success/failure.
- Funnel events.
- Anonymous IDs.

Not allowed:

- Image bytes.
- Image filenames if they might contain personal/client names.
- Canvas snapshots.
- Generated video blobs.

## Analytics Plan

Use PostHog for funnel visibility, but constrain it hard.

Events:

| Event | Properties |
| --- | --- |
| `landing_viewed` | referrer, campaign, viewport |
| `upload_started` | source: file/camera/drop |
| `upload_loaded` | width_bucket, height_bucket, megapixels_bucket, file_type |
| `axis_selected` | axis |
| `bounds_adjusted` | no raw coordinates; maybe segment_percent_bucket |
| `stretch_adjusted` | length_bucket, direction: forward/back |
| `warp_point_added` | count_bucket |
| `preset_applied` | preset |
| `export_clicked` | type: still/video |
| `export_succeeded` | type, duration_bucket |
| `export_failed` | type, browser, error_code |
| `paywall_viewed` | trigger |
| `checkout_started` | price_id |
| `purchase_completed` | price_id |

Guardrails:

- Disable or heavily sample PostHog session replay at launch.
- If replay is enabled, mask the editor canvas.
- Set PostHog billing limits before launch.
- Sample high-volume interaction events. Do not emit on every drag frame.
- Track drag interactions on commit/end, not continuously.

## Cost Model

### Cheap/Flat-ish

- Cloudflare Pages static hosting.
- Client-side rendering/editing.
- Stripe hosted checkout.

### Potentially Variable

- Supabase Auth MAU.
- Supabase Edge Function invocations.
- Supabase database egress if we accidentally store/serve assets.
- PostHog event volume.
- PostHog session replay.
- Sentry/error event volume during a browser-specific failure.

### Biggest Cost Risks

1. **Analytics over-instrumentation**
   - If we fire analytics on every pointer move, costs and noise explode.
   - Fix: send only meaningful lifecycle events and sampled interaction summaries.

2. **Session replay**
   - Viral traffic plus replay is dangerous.
   - Fix: default off, or sample 0.1%-1%, mask canvas, set billing caps.

3. **Accidental server-side image handling**
   - Uploading user files to storage/CDN turns the product into a bandwidth/storage problem.
   - Fix: lint/code-review rule: no `FormData`/blob upload routes except Stripe/Auth unrelated flows.

4. **Supabase public access misconfiguration**
   - Public anon key is fine; bad RLS is not.
   - Fix: migration-only schema changes, RLS enabled on every table, service role only in functions.

5. **Bot/abuse traffic**
   - A viral app can attract automated upload/export hammering even if processing is client-side.
   - Fix: Cloudflare bot/WAF rules, rate-limit auth/payment API endpoints, CAPTCHA only when suspicious.

6. **$1 pricing margin**
   - Payment processor fixed fees eat a large chunk.
   - Fix: test price points and track net revenue per checkout completion, not gross payment count.

7. **Mobile browser video export failures**
   - Safari/older Android codec behavior can be weird.
   - Fix: capture export failure rates by browser/version; provide still-image fallback.

## Security Plan

### Supabase

- Enable RLS on all public tables.
- Keep schema in SQL migrations, not dashboard click-ops.
- Use Supabase service role only inside Edge Functions.
- Rotate service role key if ever exposed.
- Restrict OAuth redirect URLs to production and known preview domains.
- Add DB constraints so counters cannot go negative and payment rows cannot be malformed.
- Use Stripe webhook idempotency: repeated webhook delivery must not double-mutate state incorrectly.

### Stripe

- Verify webhook signatures.
- Store processed event IDs or make updates idempotent by checkout session/payment intent ID.
- Use hosted Checkout to reduce PCI scope.
- Use one live price ID per product tier; do not create dynamic prices per request.

### Cloudflare

- Enforce HTTPS.
- Add security headers:
  - `Content-Security-Policy`
  - `Referrer-Policy`
  - `X-Content-Type-Options`
  - `Permissions-Policy`
- Cache hashed assets aggressively.
- Avoid caching authenticated API responses.

### Browser Privacy

- Do not persist source images in localStorage/IndexedDB unless the user explicitly asks for drafts.
- If draft persistence is added later, store locally only and make that obvious.
- Clear object URLs after use.

## Scaling Plan

### Phase 1: Local/Private Beta

- Cloudflare Pages preview deployment.
- Supabase dev project.
- Stripe test mode.
- PostHog project with billing caps.
- Validate browser support matrix.

### Phase 2: Public Launch

- Cloudflare Pages production domain.
- Supabase Pro project.
- Stripe live mode.
- PostHog billing caps and replay disabled/sampled.
- Cloudflare WAF/rate limiting on backend endpoints.
- Error monitoring live.

### Phase 3: Viral Spike Readiness

- Move any nonessential backend calls out of the hot path.
- Put remote config in a static JSON file on Cloudflare, not a function.
- Add a kill switch for:
  - video export
  - session replay
  - expensive analytics
  - signup/payment gate behavior
- Prepare a static "high traffic mode" fallback that disables non-critical features without redeploying.

## Deployment Checklist

Before first public post:

- [ ] Cloudflare Pages production project configured.
- [ ] Production domain connected.
- [ ] `index.html` no-cache; hashed assets long-cache.
- [ ] Supabase production project created.
- [ ] RLS enabled on every public table.
- [ ] Migrations committed and replayable.
- [ ] Google OAuth configured.
- [ ] Apple OAuth configured.
- [ ] Facebook OAuth configured.
- [ ] Stripe Checkout test flow passes.
- [ ] Stripe webhook signature verified.
- [ ] Paid entitlement flips from webhook only.
- [ ] PostHog billing limits set.
- [ ] Session replay disabled or sampled and canvas masked.
- [ ] Sentry/PostHog errors configured.
- [ ] Cloudflare WAF/rate limits on auth/payment/function endpoints.
- [ ] Client confirms no image/video blobs are sent over network during upload/edit/export.
- [ ] iOS Safari video export tested on a real device.
- [ ] Android Chrome video export tested on a real device.
- [ ] Still export fallback tested.

## Network Budget

Target first-load budget:

- Initial JS: under 250KB gzip.
- CSS: under 25KB gzip.
- No ML model in v1.
- No heavy image assets beyond the small demo video/poster.
- Lazy-load export/video helpers if bundle grows.

Current build should be monitored with:

```bash
npm run build
```

If the JS bundle crosses ~300KB gzip, split the export pipeline and any payment/auth SDKs out of the first interaction path.

## Operational Dashboards

Minimum dashboards:

1. **Funnel**
   - landing -> upload -> line selected -> stretch adjusted -> warp adjusted -> export -> paywall -> checkout -> paid

2. **Export Health**
   - still export success rate
   - video export success rate
   - export duration
   - failures by browser/device

3. **Costs**
   - PostHog events/day
   - PostHog replay count/day
   - Supabase MAU
   - Supabase Edge Function invocations
   - Stripe gross/net revenue

4. **Abuse**
   - checkout-session creation rate
   - auth signup rate
   - repeated failed exports by anonymous ID
   - suspicious user agents/referrers

## Holes To Poke Now

### 1. Supabase is safe only if RLS is treated as code

Supabase is not scary because the anon key is public; it is scary when people treat dashboard settings as magic. We should use SQL migrations and review policies like app code.

Decision: no production table without RLS and migration review.

### 2. The client-side localStorage gate is not real enforcement

Users can clear localStorage, use incognito, or switch devices. That is fine for a friction-reduction gate, but it is not payment security.

Decision: real entitlement checks happen at export/new-upload after auth, backed by Supabase.

### 3. People can screenshot

They can always screenshot. Do not overbuild DRM. The best defense is:

- make the export video better than a screenshot,
- watermark free outputs,
- gate high-quality/no-watermark export,
- keep the paywall cheap enough that circumventing feels silly.

### 4. $1 may be too cheap

The marketing instinct is good, but payment fees make $1 noisy. We should instrument the checkout funnel so price can change quickly.

Decision: implement price through Stripe Price IDs and remote config, not hard-coded copy everywhere.

### 5. Instagram OAuth is not worth v1 complexity

For sign-in, Google/Apple/Facebook are enough. Instagram login is a Meta product/permission headache and not needed for tying sessions to users.

Decision: do not block launch on Instagram OAuth.

### 6. Video export is the browser-risk feature

The most likely technical failure is mobile browser video encoding, especially iOS Safari.

Decision: treat still export as guaranteed baseline; video export as best-effort with tracking and graceful fallback.

### 7. Analytics can quietly become surveillance-shaped

Because this is a photo editor, session replay is extra sensitive. Even if the app does not upload image files, replay/canvas capture could undermine that privacy story.

Decision: no canvas capture in analytics/session replay. Mask editor region.

### 8. Brand/social media users may need commercial clarity

If brands use it for Pizza Hut-style trend content, they may care about rights/privacy.

Decision: add a simple privacy statement: images are processed locally and never uploaded to our servers.

### 9. A viral app needs kill switches

If video export breaks on Safari after launch, we need to disable it without redeploying.

Decision: add remote config for feature flags.

### 10. The demo asset can become the largest cost/latency surface

Autoplay example video is useful, but it must be small and cacheable.

Decision: keep demo under ~1MB, provide poster image, lazy-load on constrained connections.

## Open Decisions

1. Is the paid unlock lifetime, monthly, weekly, or "unlimited for this trend"?
2. Is the free limit based on uploads, exports, or watermark-free exports?
3. Do free exports include a watermark?
4. Is video export paid-only, or are still exports free and videos paid?
5. Are we comfortable with PostHog Cloud, or do we want a stricter privacy-first analytics setup?
6. Do we deploy with Supabase from day one, or launch a client-only MVP first and add payment once usage is validated?

## Recommended Next Implementation Steps

1. Add `docs/privacy.md` explaining local-only image handling.
2. Add a network QA checklist/test to confirm uploads/exports never POST image blobs.
3. Add PostHog events at flow boundaries only.
4. Add remote config from static JSON.
5. Add Supabase migrations for `profiles` and entitlement checks.
6. Add Stripe Checkout in test mode.
7. Add Cloudflare Pages deploy config.
8. Test on real iPhone Safari and Android Chrome before any public push.

