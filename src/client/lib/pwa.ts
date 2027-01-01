export const MANIFEST_HREF = '/manifest.webmanifest';

/** Screens that start with a path segment of their own: `/admin`, `/admin/reports`, ... */
const STAFF_ROOTS = ['/admin', '/pos', '/kds'];

/**
 * The staff screens: `/`, `/login`, and everything under `/admin`, `/pos` and `/kds`.
 * The guest QR menu (`/m/...`) and every other path are not part of the installable app.
 */
export function isStaffPath(pathname: string): boolean {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (path === '/' || path === '/login') return true;
  return STAFF_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}

/**
 * Keeps exactly one manifest link in the document head on staff pages and none elsewhere, so a
 * customer who opens the QR menu is never offered the staff app to install.
 */
export function syncManifestLink(pathname: string, doc: Document = document): void {
  const links = Array.from(doc.head.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]'));
  if (!isStaffPath(pathname)) {
    links.forEach((link) => link.remove());
    return;
  }
  const [keep, ...extra] = links;
  extra.forEach((link) => link.remove());
  if (keep) {
    keep.setAttribute('href', MANIFEST_HREF);
    return;
  }
  const link = doc.createElement('link');
  link.setAttribute('rel', 'manifest');
  link.setAttribute('href', MANIFEST_HREF);
  doc.head.appendChild(link);
}
