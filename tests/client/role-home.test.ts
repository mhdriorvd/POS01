import { describe, expect, it } from 'vitest';
import {
  canOpenPath,
  landingPathAfterLogin,
  roleHomePath,
} from '../../src/client/lib/roleHome';

describe('roleHomePath', () => {
  it('sends each role to its own screen', () => {
    expect(roleHomePath('OWNER')).toBe('/admin/inventory');
    expect(roleHomePath('CASHIER')).toBe('/pos');
    expect(roleHomePath('BARISTA')).toBe('/kds');
    expect(roleHomePath('KITCHEN')).toBe('/kds');
  });
});

describe('canOpenPath', () => {
  it('lets the owner open every staff screen', () => {
    expect(canOpenPath('OWNER', '/admin')).toBe(true);
    expect(canOpenPath('OWNER', '/admin/reports')).toBe(true);
    expect(canOpenPath('OWNER', '/pos')).toBe(true);
    expect(canOpenPath('OWNER', '/kds')).toBe(true);
  });

  it('keeps /admin for the owner only', () => {
    expect(canOpenPath('CASHIER', '/admin/menu')).toBe(false);
    expect(canOpenPath('BARISTA', '/admin')).toBe(false);
    expect(canOpenPath('KITCHEN', '/admin/inventory')).toBe(false);
  });

  it('keeps /pos for the owner and the cashier', () => {
    expect(canOpenPath('CASHIER', '/pos')).toBe(true);
    expect(canOpenPath('CASHIER', '/pos/anything')).toBe(true);
    expect(canOpenPath('BARISTA', '/pos')).toBe(false);
    expect(canOpenPath('KITCHEN', '/pos')).toBe(false);
  });

  it('lets all four roles open /kds', () => {
    expect(canOpenPath('OWNER', '/kds')).toBe(true);
    expect(canOpenPath('CASHIER', '/kds')).toBe(true);
    expect(canOpenPath('BARISTA', '/kds')).toBe(true);
    expect(canOpenPath('KITCHEN', '/kds/history')).toBe(true);
  });

  it('matches whole path segments only', () => {
    expect(canOpenPath('CASHIER', '/position')).toBe(false);
    expect(canOpenPath('OWNER', '/admin-evil')).toBe(false);
    expect(canOpenPath('BARISTA', '/kdsx')).toBe(false);
  });

  it('rejects paths that are not staff screens', () => {
    expect(canOpenPath('OWNER', '/')).toBe(false);
    expect(canOpenPath('OWNER', '/login')).toBe(false);
    expect(canOpenPath('OWNER', '/m/a01')).toBe(false);
    expect(canOpenPath('OWNER', 'https://evil.example/admin')).toBe(false);
  });
});

describe('landingPathAfterLogin', () => {
  it('returns the page the person came from when their role may open it', () => {
    expect(landingPathAfterLogin('OWNER', '/kds')).toBe('/kds');
    expect(landingPathAfterLogin('OWNER', '/admin/tables')).toBe('/admin/tables');
    expect(landingPathAfterLogin('CASHIER', '/pos')).toBe('/pos');
  });

  it("falls back to the role's screen when the role may not open it", () => {
    expect(landingPathAfterLogin('BARISTA', '/admin/reports')).toBe('/kds');
    expect(landingPathAfterLogin('KITCHEN', '/pos')).toBe('/kds');
    expect(landingPathAfterLogin('CASHIER', '/admin/menu')).toBe('/pos');
  });

  it("falls back to the role's screen when there is no usable from", () => {
    expect(landingPathAfterLogin('CASHIER', undefined)).toBe('/pos');
    expect(landingPathAfterLogin('CASHIER', null)).toBe('/pos');
    expect(landingPathAfterLogin('OWNER', 42)).toBe('/admin/inventory');
    expect(landingPathAfterLogin('OWNER', { pathname: '/kds' })).toBe('/admin/inventory');
  });

  it('never follows an external or protocol-relative address', () => {
    expect(landingPathAfterLogin('OWNER', 'https://evil.example/admin')).toBe('/admin/inventory');
    expect(landingPathAfterLogin('OWNER', '//evil.example/admin')).toBe('/admin/inventory');
    expect(landingPathAfterLogin('OWNER', '/admin-evil')).toBe('/admin/inventory');
  });
});
