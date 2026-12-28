/**
 * The app's brand: the one place to change when the app moves to another cafe.
 * Build-time surfaces read it (tab titles, index.html, the Android app name).
 * The outlet name and logo shown inside the app come from the outlet settings.
 * Logo files live in public/brand/.
 */
export const APP_NAME = 'Azhariv Coffee';

/** Tab icon (index.html). The PNG is the fallback for browsers without SVG icons. */
export const BRAND_FAVICON_SVG = '/brand/azhariv-ikon-kecil-espresso.svg';
export const BRAND_FAVICON_PNG = '/brand/azhariv-ikon-kecil-espresso.png';

/** Wordmark the demo outlet uses as its logo (top bar, login, QR menu). */
export const BRAND_LOGO = '/brand/azhariv-logo-kata-espresso.svg';

/** Browser tab title for a page, e.g. `Sign in | Azhariv Coffee`. */
export function pageTitle(page: string): string {
  return `${page} | ${APP_NAME}`;
}
