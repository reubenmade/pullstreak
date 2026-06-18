import { useState } from 'react';
import { track } from '../lib/analytics';
import { supabase } from '../lib/supabase';
import { getOrCreateDeviceId, getSavedEmail, setSavedEmail } from '../state/gate';
import { usePixelStretchStore } from '../state/store';

const PRICE_LABEL = '$2';

export function PaywallModal() {
  const dismissPaywall = usePixelStretchStore((s) => s.dismissPaywall);
  const markPaid = usePixelStretchStore((s) => s.markPaid);
  const [showRestore, setShowRestore] = useState(false);
  const [email, setEmail] = useState(getSavedEmail() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);

  async function startCheckout() {
    if (!supabase) return;
    setBusy(true);
    setError(null);
    track('checkout_started', {});
    const { data, error: invokeError } = await supabase.functions.invoke<{ url: string }>(
      'create-checkout-session',
      { body: { deviceId: getOrCreateDeviceId() } },
    );
    setBusy(false);
    if (invokeError || !data?.url) {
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
    const { data, error: invokeError } = await supabase.functions.invoke<{ restored: boolean }>(
      'restore-purchase',
      { body: { email } },
    );
    setBusy(false);
    if (invokeError) {
      setError(invokeError.message);
      return;
    }
    if (data?.restored) {
      setSavedEmail(email);
      markPaid();
      dismissPaywall();
    } else {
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
          Go unlimited for <strong>{PRICE_LABEL}</strong> — all the photos &amp; videos you want.
        </p>

        <button className="oauth-btn google" onClick={() => void startCheckout()} disabled={busy}>
          Pay {PRICE_LABEL} — go unlimited
        </button>

        {!showRestore && (
          <button className="tertiary-btn" onClick={() => setShowRestore(true)}>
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

        <button className="tertiary-btn" onClick={dismissPaywall}>
          Keep what I made →
        </button>
      </div>
    </div>
  );
}
