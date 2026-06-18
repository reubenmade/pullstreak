import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { preloadSubjectModel } from './engine/subjectCutout'
import { isLikelyMobileSafari } from './lib/platform'

// Fired here, ahead of React mounting, so the worker starts downloading the
// background-removal model the moment this module evaluates rather than
// waiting on the first post-mount effect. Mobile Safari is more fragile here:
// in production the page is cross-origin isolated, which pushes the ONNX
// runtime down a heavier wasm/worker path that can cause the tab to be killed
// before the UI even appears. Let iPhone/iPad Safari load the app first and
// only spin this up later if the user actually needs subject detection.
if (!isLikelyMobileSafari()) {
  preloadSubjectModel()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
