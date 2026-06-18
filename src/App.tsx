import { useEffect } from 'react';
import { EditorScreen } from './components/EditorScreen';
import { ExportScreen } from './components/ExportScreen';
import { PaywallModal } from './components/PaywallModal';
import { UploadScreen } from './components/UploadScreen';
import { getFeatureFlag, initAnalytics, onFeatureFlags, registerProperties, track } from './lib/analytics';
import { PRICE_EXPERIMENT_FLAG_KEY, pricingAnalyticsProperties, pricingConfigForVariant } from './lib/pricing';
import { supabase } from './lib/supabase';
import { setSavedEmail } from './state/gate';
import { usePixelStretchStore } from './state/store';

function App() {
  const step = usePixelStretchStore((s) => s.step);
  const showPaywall = usePixelStretchStore((s) => s.showPaywall);
  const markPaid = usePixelStretchStore((s) => s.markPaid);
  const dismissPaywall = usePixelStretchStore((s) => s.dismissPaywall);
  const restoreCheckoutSnapshot = usePixelStretchStore((s) => s.restoreCheckoutSnapshot);
  const setPricingConfig = usePixelStretchStore((s) => s.setPricingConfig);

  useEffect(() => {
    initAnalytics();
    const applyPricingVariant = (variant: string | boolean | undefined) => {
      const nextPricing = pricingConfigForVariant(variant);
      setPricingConfig(nextPricing);
      registerProperties(pricingAnalyticsProperties(nextPricing));
    };
    const initialVariant = getFeatureFlag(PRICE_EXPERIMENT_FLAG_KEY);
    if (initialVariant === 'control' || initialVariant === 'test') {
      applyPricingVariant(initialVariant);
    }
    onFeatureFlags((_flags, variants, meta) => {
      if (meta?.errorsLoading) return;
      applyPricingVariant(variants[PRICE_EXPERIMENT_FLAG_KEY]);
    });
    track('landing_page_viewed', { referrer: document.referrer, viewport: `${window.innerWidth}x${window.innerHeight}` });

    const params = new URLSearchParams(window.location.search);
    const checkoutResult = params.get('checkout');
    const sessionId = params.get('session_id');
    if (checkoutResult === 'success' || checkoutResult === 'cancel') {
      track('checkout_returned', {
        result: checkoutResult,
        has_session_id: Boolean(sessionId),
      });
    }
    if (checkoutResult) {
      window.history.replaceState(null, '', window.location.pathname);
    }

    // Stripe's own back/cancel control is a real navigation to cancel_url,
    // not browser history, so it lands here too with no checkout param -
    // always try to restore, not just on the success path.
    void restoreCheckoutSnapshot().then(() => {
      if (checkoutResult === 'success' && sessionId && supabase) {
        supabase.functions
          .invoke<{
            ok: boolean;
            email?: string | null;
            experimentVariant?: string | null;
          }>('confirm-checkout-session', {
            body: { sessionId },
          })
          .then(({ data }) => {
            if (data?.ok) {
              markPaid();
              if (data.email) setSavedEmail(data.email);
              track('checkout_completed', pricingAnalyticsProperties(pricingConfigForVariant(data.experimentVariant)));
              dismissPaywall();
            } else {
              track('checkout_completion_failed', { reason: 'unpaid_or_invalid_session' });
            }
          });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="app">
      {step === 'upload' && <UploadScreen />}
      {step === 'edit' && <EditorScreen />}
      {step === 'export' && <ExportScreen />}
      {showPaywall && <PaywallModal />}
    </div>
  );
}

export default App;
