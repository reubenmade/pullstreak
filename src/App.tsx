import { EditorScreen } from './components/EditorScreen';
import { ExportScreen } from './components/ExportScreen';
import { PaywallModal } from './components/PaywallModal';
import { UploadScreen } from './components/UploadScreen';
import { usePixelStretchStore } from './state/store';

function App() {
  const step = usePixelStretchStore((s) => s.step);
  const showPaywall = usePixelStretchStore((s) => s.showPaywall);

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
