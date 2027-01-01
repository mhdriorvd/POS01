import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildPwaManifest } from '../src/shared/pwaManifest';
import { APP_NAME } from '../src/shared/brand';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: string;
}

describe('PWA manifest', () => {
  const manifest = buildPwaManifest();

  it('names the app from the brand and installs it at the site root', () => {
    expect(manifest.name).toBe(APP_NAME);
    expect(manifest.short_name).toBe(APP_NAME);
    expect(manifest.id).toBe('/');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
  });

  it('uses the espresso brown and the warm white surface', () => {
    expect(manifest.theme_color).toBe('#6F4A33');
    expect(manifest.background_color).toBe('#F5F5F4');
  });

  it('lists the 192, 512 and maskable 512 icons, all present under public/', () => {
    const icons = manifest.icons as ManifestIcon[];
    expect(icons.map((icon) => [icon.src, icon.sizes, icon.purpose])).toEqual([
      ['/pwa/icon-192.png', '192x192', 'any'],
      ['/pwa/icon-512.png', '512x512', 'any'],
      ['/pwa/icon-maskable-512.png', '512x512', 'maskable'],
    ]);
    for (const icon of icons) {
      expect(icon.type).toBe('image/png');
      expect(existsSync(join('public', icon.src)), icon.src).toBe(true);
    }
  });
});
