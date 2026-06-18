import { useState } from 'react';
import { track } from '../lib/analytics';
import { pricingAnalyticsProperties } from '../lib/pricing';
import { supabase } from '../lib/supabase';
import { getOrCreateDeviceId, getSavedEmail, setSavedEmail } from '../state/gate';
import { usePixelStretchStore } from '../state/store';

export function PaywallModal() {
  const dismissPaywall = usePixelStretchStore((s) => s.dismissPaywall);
  const markPaid = usePixelStretchStore((s) => s.markPaid);
  const paywallTrigger = usePixelStretchStore((s) => s.paywallTrigger);
  const pricingConfig = usePixelStretchStore((s) => s.pricingConfig);
  const [showRestore, setShowRestore] = useState(false);
  const [email, setEmail] = useState(getSavedEmail() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);

  async function startCheckout() {
    if (!supabase) return;
    setBusy(true);
    setError(null);
    track('checkout_started', {
      ...pricingAnalyticsProperties(pricingConfig),
      paywall_trigger: paywallTrigger ?? 'unknown',
    });
    const { data, error: invokeError } = await supabase.functions.invoke<{ url: string }>(
      'create-checkout-session',
      {
        body: {
          deviceId: getOrCreateDeviceId(),
          experimentVariant: pricingConfig.experiment_variant,
        },
      },
    );
    setBusy(false);
    if (invokeError || !data?.url) {
      track('checkout_start_failed', {
        ...pricingAnalyticsProperties(pricingConfig),
        paywall_trigger: paywallTrigger ?? 'unknown',
        error_code: invokeError?.message ?? 'missing_checkout_url',
      });
      setError(invokeError?.message ?? 'Could not start checkout');
      return;
    }
    usePixelStretchStore.getState().prepareCheckoutSnapshot();
    window.location.href = data.url;
  }

  async function restorePurchase(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase || !email) return;
    setBusy(true);
    setError(null);
    setRestoreMessage(null);
    track('purchase_restore_started', {});
    const { data, error: invokeError } = await supabase.functions.invoke<{ restored: boolean }>(
      'restore-purchase',
      { body: { email } },
    );
    setBusy(false);
    if (invokeError) {
      track('purchase_restore_failed', { reason: 'request_error', error_code: invokeError.message });
      setError(invokeError.message);
      return;
    }
    if (data?.restored) {
      track('purchase_restore_completed', {});
      setSavedEmail(email);
      markPaid();
      dismissPaywall();
    } else {
      track('purchase_restore_failed', { reason: 'not_found' });
      setRestoreMessage("No purchase found for that email — try the email you paid with, or pay below.");
    }
  }

  return (
    <div className="paywall-overlay">
      <div className="paywall-card">
        <div className="paywall-infinity">∞</div>
        <h2 className="paywall-title">
          You're clearly
          <br />
          into this.
        </h2>
        <p className="paywall-body">
          Go unlimited for <strong>{pricingConfig.price_label}</strong> — all the photos &amp; videos you want.
        </p>

        <button className="oauth-btn google" onClick={() => void startCheckout()} disabled={busy}>
          {pricingConfig.paywall_cta_copy}
        </button>

        {!showRestore && (
          <button
            className="tertiary-btn"
            onClick={() => {
              track('purchase_restore_viewed', {});
              setShowRestore(true);
            }}
          >
            Already paid on another device?
          </button>
        )}

        {showRestore && (
          <form onSubmit={(e) => void restorePurchase(e)} className="paywall-email-form">
            <input
              type="email"
              required
              placeholder="email you paid with"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="paywall-email-input"
            />
            <button type="submit" className="oauth-btn email" disabled={busy}>
              Restore purchase
            </button>
            {restoreMessage && <p className="export-error">{restoreMessage}</p>}
          </form>
        )}

        {error && <p className="export-error">{error}</p>}

        <button
          className="tertiary-btn"
          onClick={() => {
            track('paywall_dismissed', { paywall_trigger: paywallTrigger ?? 'unknown' });
            dismissPaywall();
          }}
        >
          Keep what I made →
        </button>
      </div>
    </div>
  );
}
