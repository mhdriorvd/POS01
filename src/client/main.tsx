import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Fonts ship inside the bundle so the Android APK keeps its typography offline.
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-700.css';
import './styles/tokens.css';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { markUpdateReady, shouldRegisterServiceWorker } from './lib/pwa';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element not found in index.html.');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// The service worker only exists in a production build, and only for the staff pages: a customer
// who opens the QR menu (/m/...) never gets one. A new version waits for the Reload button.
if (import.meta.env.PROD && shouldRegisterServiceWorker(location.pathname)) {
  const updateSW = registerSW({
    onNeedRefresh: () => markUpdateReady(() => void updateSW(true)),
    onRegisteredSW: (_swUrl, registration) => {
      // A tablet can stay open for days: look for a new version whenever the app comes back.
      document.addEventListener('visibilitychange', () => {
        // Offline the check fails; that is expected, so it is not reported.
        if (document.visibilityState === 'visible') registration?.update().catch(() => {});
      });
    },
  });
}
