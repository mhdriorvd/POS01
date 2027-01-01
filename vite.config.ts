import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';
import { APP_NAME, BRAND_FAVICON_PNG, BRAND_FAVICON_SVG } from './src/shared/brand';
import { buildPwaManifest } from './src/shared/pwaManifest';

/** Fills the %APP_NAME% and favicon placeholders in index.html from src/shared/brand.ts. */
function brandHtml(): Plugin {
  const values: Record<string, string> = { APP_NAME, BRAND_FAVICON_SVG, BRAND_FAVICON_PNG };
  return {
    name: 'brand-html',
    // 'pre' runs before Vite rewrites asset URLs, which cannot parse a raw %...% href.
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html.replace(/%(APP_NAME|BRAND_FAVICON_SVG|BRAND_FAVICON_PNG)%/g, (_, key: string) => values[key]),
    },
  };
}

/**
 * Emits manifest.webmanifest from src/shared/pwaManifest.ts. index.html has no static manifest
 * link: the app adds it only on staff pages (src/client/lib/pwa.ts), so guests are never offered it.
 */
function pwaManifest(): Plugin {
  const fileName = 'manifest.webmanifest';
  const source = () => JSON.stringify(buildPwaManifest(), null, 2);
  return {
    name: 'pwa-manifest',
    configureServer(server) {
      server.middlewares.use(`/${fileName}`, (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(source());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source: source() });
    },
  };
}

/**
 * The service worker precaches the app shell (js, css, html, icons, fonts) so a staff tablet can
 * open the cashier screen offline. It never touches `/api/*`: every API call goes straight to the
 * network (the cashier's own offline queue handles a lost connection). The Tesseract OCR data stays
 * out of the precache, and the demo menu photos are cached as they are viewed instead. `manifest:
 * false` because the manifest comes from pwaManifest() above; `prompt` means a new version waits
 * until the person presses Reload.
 */
function pwaServiceWorker(): Plugin[] {
  return VitePWA({
    registerType: 'prompt',
    injectRegister: null,
    manifest: false,
    devOptions: { enabled: false },
    workbox: {
      globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2,webmanifest}'],
      globIgnores: ['tesseract/**', 'demo/**'],
      maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      navigateFallback: '/index.html',
      navigateFallbackDenylist: [/^\/api\//],
      cleanupOutdatedCaches: true,
      runtimeCaching: [
        {
          // A bare RegExp would be tested against the whole URL (https://host/demo/...), where
          // ^\/demo\/ never matches, so the path is tested instead. Must stay self-contained:
          // workbox copies the function into sw.js as text.
          urlPattern: ({ url }: { url: URL }) => /^\/demo\//.test(url.pathname),
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'demo-photos',
            expiration: { maxEntries: 60 },
          },
        },
      ],
    },
  });
}

export default defineConfig({
  plugins: [react(), tailwindcss(), brandHtml(), pwaManifest(), pwaServiceWorker()],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
