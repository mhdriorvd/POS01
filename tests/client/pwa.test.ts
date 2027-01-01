import { afterEach, describe, expect, it } from 'vitest';
import { MANIFEST_HREF, isStaffPath, syncManifestLink } from '../../src/client/lib/pwa';

function manifestLinks(): HTMLLinkElement[] {
  return Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]'));
}

afterEach(() => {
  manifestLinks().forEach((link) => link.remove());
});

describe('isStaffPath', () => {
  it.each(['/', '/login', '/admin', '/admin/reports', '/pos', '/pos/', '/kds'])(
    'treats %s as a staff page',
    (path) => {
      expect(isStaffPath(path)).toBe(true);
    },
  );

  it.each(['/m/a01', '/menu', '/posx', '/administrator', '/kdsx', '/loginx', '/unknown'])(
    'leaves %s without the app manifest',
    (path) => {
      expect(isStaffPath(path)).toBe(false);
    },
  );
});

describe('syncManifestLink', () => {
  it('adds one manifest link on a staff page, however often it runs', () => {
    syncManifestLink('/pos');
    syncManifestLink('/pos');
    syncManifestLink('/admin/reports');

    expect(manifestLinks()).toHaveLength(1);
    expect(manifestLinks()[0].getAttribute('href')).toBe(MANIFEST_HREF);
  });

  it('removes the manifest link on a guest page', () => {
    syncManifestLink('/pos');
    syncManifestLink('/m/a01');

    expect(manifestLinks()).toHaveLength(0);
  });

  it('removes a manifest link that was already in the document', () => {
    document.head.insertAdjacentHTML('beforeend', '<link rel="manifest" href="/old.webmanifest">');

    syncManifestLink('/m/a01');

    expect(manifestLinks()).toHaveLength(0);
  });

  it('works on the document it is given', () => {
    const other = document.implementation.createHTMLDocument('other');

    syncManifestLink('/login', other);

    expect(other.head.querySelectorAll('link[rel="manifest"]')).toHaveLength(1);
    expect(manifestLinks()).toHaveLength(0);
  });
});
