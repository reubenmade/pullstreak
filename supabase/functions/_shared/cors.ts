// A static Access-Control-Allow-Origin can only ever match one origin, which
// breaks every client-invoked function outside that one origin (local dev,
// any future PR preview domain). Echo back the request's Origin instead,
// gated against an allowlist, so prod and local dev both work without
// opening this up to arbitrary origins.
const DEFAULT_ALLOWED_ORIGINS = [
  'https://pullstreak.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function allowedOrigins(): string[] {
  const extra = Deno.env.get('ALLOWED_ORIGINS') ?? Deno.env.get('ALLOWED_ORIGIN');
  if (!extra) return DEFAULT_ALLOWED_ORIGINS;
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra.split(',').map((o) => o.trim()).filter(Boolean)];
}

export function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = allowedOrigins();
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  };
}

// Same allowlist used for CORS, reused to validate a request's Origin before
// trusting it for a redirect target (Stripe success/cancel URLs) - keeps the
// checkout round-trip on whichever live domain the user actually started
// from instead of a hardcoded one, without opening an arbitrary redirect.
export function isAllowedOrigin(origin: string | null): boolean {
  return origin != null && allowedOrigins().includes(origin);
}
