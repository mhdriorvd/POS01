import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import config from '../../capacitor.config';
import {
  APP_NAME,
  BRAND_FAVICON_PNG,
  BRAND_FAVICON_SVG,
  BRAND_LOGO,
  pageTitle,
} from '../../src/shared/brand';

describe('brand', () => {
  it('names the app Azhariv Coffee and builds tab titles from it', () => {
    expect(APP_NAME).toBe('Azhariv Coffee');
    expect(pageTitle('Sign in')).toBe('Sign in | Azhariv Coffee');
  });

  it('gives the Android app the brand name and keeps the package id', () => {
    expect(config.appName).toBe(APP_NAME);
    expect(config.appId).toBe('com.pos01.kasir');
  });

  it('ships every brand file it points at in public/', () => {
    for (const path of [BRAND_FAVICON_SVG, BRAND_FAVICON_PNG, BRAND_LOGO]) {
      expect(existsSync(join('public', path))).toBe(true);
    }
  });

  it('leaves the name and favicon in index.html to the brand placeholders', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('<title>%APP_NAME%</title>');
    expect(html).toContain('href="%BRAND_FAVICON_SVG%"');
    expect(html).toContain('href="%BRAND_FAVICON_PNG%"');
    expect(html).not.toContain('POS01');
  });
});
