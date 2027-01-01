import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MANIFEST_HREF,
  isStaffPath,
  shouldRegisterServiceWorker,
  syncManifestLink,
} from '../../src/client/lib/pwa';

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

describe('shouldRegisterServiceWorker', () => {
  it.each(['/', '/login', '/pos', '/kds', '/admin/reports'])('registers on the staff page %s', (path) => {
    expect(shouldRegisterServiceWorker(path)).toBe(true);
  });

  it.each(['/m/a01', '/m/a01/', '/menu', '/unknown'])(
    'never registers on %s, so a guest gets no service worker',
    (path) => {
      expect(shouldRegisterServiceWorker(path)).toBe(false);
    },
  );
});

describe('update ready state', () => {
  // A fresh copy of the module per test, so one test's waiting update never leaks into the next.
  async function freshPwa() {
    vi.resetModules();
    return import('../../src/client/lib/pwa');
  }

  it('has no update waiting at first', async () => {
    const pwa = await freshPwa();

    expect(pwa.getUpdateReady()).toBeNull();
  });

  it('keeps the apply callback and tells subscribers, without calling it', async () => {
    const pwa = await freshPwa();
    const apply = vi.fn();
    const listener = vi.fn();
    pwa.subscribeUpdateReady(listener);

    pwa.markUpdateReady(apply);

    expect(pwa.getUpdateReady()).toBe(apply);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
  });

  it('stops telling a listener once it unsubscribed', async () => {
    const pwa = await freshPwa();
    const listener = vi.fn();
    const unsubscribe = pwa.subscribeUpdateReady(listener);

    unsubscribe();
    pwa.markUpdateReady(vi.fn());

    expect(listener).not.toHaveBeenCalled();
  });
});
