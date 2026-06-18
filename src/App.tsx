import { useEffect } from 'react';
import { EditorScreen } from './components/EditorScreen';
import { ExportScreen } from './components/ExportScreen';
import { PaywallModal } from './components/PaywallModal';
import { UploadScreen } from './components/UploadScreen';
import { preloadSubjectModel } from './engine/subjectCutout';
import { initAnalytics, track } from './lib/analytics';
import { supabase } from './lib/supabase';
import { setSavedEmail } from './state/gate';
import { usePixelStretchStore } from './state/store';

function App() {
  const step = usePixelStretchStore((s) => s.step);
  const showPaywall = usePixelStretchStore((s) => s.showPaywall);
  const markPaid = usePixelStretchStore((s) => s.markPaid);
  const dismissPaywall = usePixelStretchStore((s) => s.dismissPaywall);

  useEffect(() => {
    initAnalytics();
    track('landing_viewed', { referrer: document.referrer, viewport: `${window.innerWidth}x${window.innerHeight}` });
    preloadSubjectModel();

    const params = new URLSearchParams(window.location.search);
    const checkoutResult = params.get('checkout');
    const sessionId = params.get('session_id');
    if (checkoutResult) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    if (checkoutResult === 'success' && sessionId && supabase) {
      supabase.functions
        .invoke<{ ok: boolean; email?: string | null }>('confirm-checkout-session', {
          body: { sessionId },
        })
        .then(({ data }) => {
          if (data?.ok) {
            markPaid();
            if (data.email) setSavedEmail(data.email);
            track('purchase_completed', {});
            dismissPaywall();
          }
        });
    }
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
