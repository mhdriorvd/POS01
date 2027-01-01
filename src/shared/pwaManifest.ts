import { APP_NAME } from './brand';

/** Espresso brown of the staff screens: the tint of the installed app's title bar. */
export const PWA_THEME_COLOR = '#6F4A33';
/** Warm white shown on the splash screen while the installed app starts. */
export const PWA_BACKGROUND_COLOR = '#F5F5F4';

/**
 * The web app manifest that makes the staff screens installable as one app.
 * The icons are drawn by scripts/generate-pwa-icons.mjs into public/pwa/.
 */
export function buildPwaManifest(): Record<string, unknown> {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: PWA_THEME_COLOR,
    background_color: PWA_BACKGROUND_COLOR,
    icons: [
      { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
