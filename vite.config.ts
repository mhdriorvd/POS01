import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { APP_NAME, BRAND_FAVICON_PNG, BRAND_FAVICON_SVG } from './src/shared/brand';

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

export default defineConfig({
  plugins: [react(), tailwindcss(), brandHtml()],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
