# Pullstreak

Create images with the viral pixel stretch trend locally in the browser. 

Mobile-first pixel-stretch photo/video editor. Image processing is entirely client-side — see `docs/deployment-infrastructure-plan.md` for the full architecture.

Live: https://pullstreak.pages.dev

## Local development

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local` and fill in Supabase/PostHog values to exercise auth-adjacent and analytics code paths locally.

## Deployment

Deployment is automated via GitHub Actions (`.github/workflows/deploy.yml`): every push to `main` lints, builds, then deploys Supabase migrations/edge functions and the Cloudflare Pages frontend. There's no manual deploy step — just push to `main` and check `gh run watch` for the result.

## Stack

- Frontend: Vite + React + Zustand → Cloudflare Pages
- Backend: Supabase (Postgres + Edge Functions)
- Payments: Stripe Checkout
- Analytics: PostHog
