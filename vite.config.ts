import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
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

export default defineConfig({
  plugins: [react(), tailwindcss(), brandHtml(), pwaManifest()],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
