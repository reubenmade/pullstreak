import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { preloadSubjectModel } from './engine/subjectCutout'

// Fired here, ahead of React mounting, so the worker starts downloading the
// background-removal model the moment this module evaluates rather than
// waiting on the first post-mount effect.
preloadSubjectModel()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
