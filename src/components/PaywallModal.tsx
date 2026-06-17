import { setStubIsPaid } from '../state/gate';
import { usePixelStretchStore } from '../state/store';

/**
 * Sign-in + payment is not wired to Supabase/Stripe yet - this is a visual
 * stand-in for the real flow so the rest of the app can be built and tested
 * end-to-end. The "Continue (dev bypass)" button simulates a successful
 * unlock. Swap the three provider buttons for real Supabase OAuth calls and
 * the bypass button for a Stripe Checkout redirect when those are wired in.
 */
export function PaywallModal() {
  const dismissPaywall = usePixelStretchStore((s) => s.dismissPaywall);

  function devBypass() {
    setStubIsPaid(true);
    dismissPaywall();
  }

  return (
    <div className="paywall-overlay">
      <div className="paywall-card">
        <h2 className="paywall-title">Go unlimited for $1</h2>
        <p className="paywall-body">
          You've used your free stretches. Sign in to unlock unlimited photos for a one-time $1.
        </p>

        <button className="oauth-btn google" disabled>
          Continue with Google
        </button>
        <button className="oauth-btn apple" disabled>
          Continue with Apple
        </button>
        <button className="oauth-btn facebook" disabled>
          Continue with Facebook
        </button>

        <button className="paywall-dev-bypass" onClick={devBypass}>
          Continue (dev bypass — not wired to Stripe yet)
        </button>

        <button className="tertiary-btn" onClick={dismissPaywall}>
          Not now
        </button>
      </div>
    </div>
  );
}
