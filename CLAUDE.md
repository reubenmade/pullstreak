# Pullstreak

Mobile-first pixel-stretch photo/video editor. See `docs/deployment-infrastructure-plan.md` for the full architecture/rationale.

## Deployment

**Deployment is fully automated via GitHub Actions (`.github/workflows/deploy.yml`). Do not manually run `wrangler pages deploy` or `supabase db push` / `supabase functions deploy` against production — just commit and push to `main`.**

On every push to `main`:
1. `build` job — `npm ci`, `npm run lint`, `npm run build`. Nothing deploys if this fails.
2. `deploy-supabase` — links the project, runs `supabase db push` (applies any new files in `supabase/migrations/`), redeploys all edge functions in `supabase/functions/`.
3. `deploy-cloudflare` — pushes the built `dist/` to the Cloudflare Pages `pullstreak` project.

Both deploy jobs run in parallel and only after `build` passes.

To ship a change: edit code/migrations/functions locally, commit, push to `main`, then check `gh run list` / `gh run watch <id>` for the result. Local CLI commands (`supabase`, `wrangler`) are fine for one-off inspection/debugging (e.g. checking secrets, reading logs) but production state should always end up matching what's pushed to `main` — don't leave it diverged by deploying by hand.

Repo: `github.com/iamareuben/pullstreak` (private). Secrets (Supabase access token, Cloudflare API token/account ID, Vite build-time keys) live in GitHub Actions repo secrets, not in the repo.

Live: `https://pullstreak.pages.dev`

## Stack

- Frontend: Vite + React + Zustand, deployed as a static SPA to Cloudflare Pages
- Backend: Supabase (Postgres + Edge Functions only — no Supabase Auth; see below)
- Payments: Stripe Checkout, test/sandbox mode currently
- Analytics: PostHog, session replay disabled by default

## Entitlement model

No accounts. Free tier is 2 uploads + 2 exports tracked client-side in `localStorage` (`src/state/gate.ts`) — that's a soft friction gate, not security. Paying is anonymous: Stripe Checkout redirects back with a session ID that's verified server-side (`supabase/functions/confirm-checkout-session`) before unlocking, so the `?checkout=success` URL param can't be faked. Restoring a purchase on a new device works by looking up the email Stripe collected at checkout (`supabase/functions/restore-purchase`) against the `purchases` table — also not real auth, just friction reduction, which is an accepted tradeoff for a $2 toy app.

## Known follow-ups (not yet done)

- Live-mode Stripe (currently test/sandbox — product/price/webhook need recreating in live mode before real charges)
- Sentry / error monitoring
- Remote-config kill switches (video export, etc.)
- Real iOS Safari / Android Chrome device testing
- PR preview deployments (current CI only deploys `main`)
