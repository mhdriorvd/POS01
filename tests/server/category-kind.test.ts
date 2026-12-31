import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { CatalogError, createCategory } from '../../src/server/services/catalogService';

async function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const app = createApp(db);
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  const { token } = (await login.json()) as { token: string };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api/catalog${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
  const storedKind = (id: string) =>
    (db.prepare('SELECT kind FROM categories WHERE id = ?').get(id) as { kind: string | null }).kind;
  return { db, outletId, call, storedKind };
}

const KIND_REQUIRED = 'Choose Drink or Food for this category.';

describe('Category type (Drink or Food)', () => {
  describe('creating a category', () => {
    it('refuses a menu category without a type', async () => {
      const { call, db } = await setup();
      const res = await call('POST', '/categories', { name: 'Coffee' });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: KIND_REQUIRED, code: 'CATEGORY_KIND_REQUIRED' });
      expect((db.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }).c).toBe(0);
    });

    it('refuses a menu category with isAddon false and no type', async () => {
      const { call } = await setup();
      const res = await call('POST', '/categories', { name: 'Coffee', isAddon: false });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CATEGORY_KIND_REQUIRED');
    });

    it('stores and returns Drink and Food', async () => {
      const { call, storedKind } = await setup();
      const food = await call('POST', '/categories', { name: 'Snack', kind: 'FOOD' });
      expect(food.status).toBe(201);
      expect(food.body.category.kind).toBe('FOOD');
      expect(storedKind(food.body.category.id)).toBe('FOOD');

      const drink = await call('POST', '/categories', { name: 'Coffee', kind: 'DRINK' });
      expect(drink.status).toBe(201);
      expect(drink.body.category.kind).toBe('DRINK');
      expect(storedKind(drink.body.category.id)).toBe('DRINK');
    });

    it('stores no type on an add-on category, whatever is sent', async () => {
      const { call, storedKind } = await setup();
      const sent = await call('POST', '/categories', { name: 'Syrup', isAddon: true, kind: 'FOOD' });
      expect(sent.status).toBe(201);
      expect(sent.body.category.kind).toBeNull();
      expect(storedKind(sent.body.category.id)).toBeNull();

      const notSent = await call('POST', '/categories', { name: 'Topping', isAddon: true });
      expect(notSent.status).toBe(201);
      expect(notSent.body.category.kind).toBeNull();
    });

    it('rejects an unknown type with the usual validation answer', async () => {
      const { call } = await setup();
      for (const kind of ['SNACK', 'drink', '', null, 7]) {
        const res = await call('POST', '/categories', { name: 'Coffee', kind });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_ERROR');
        expect(typeof res.body.error).toBe('string');
      }
    });

    it('also refuses at the service when no type reaches it', async () => {
      const { db, outletId } = await setup();
      expect(() => createCategory(db, outletId, { name: 'Coffee' })).toThrow(CatalogError);
      try {
        createCategory(db, outletId, { name: 'Coffee' });
      } catch (err) {
        expect(err).toMatchObject({ status: 400, code: 'CATEGORY_KIND_REQUIRED', userMessage: KIND_REQUIRED });
      }
      expect(createCategory(db, outletId, { name: 'Syrup', isAddon: true }).kind).toBeNull();
      expect(createCategory(db, outletId, { name: 'Coffee', kind: 'DRINK' }).kind).toBe('DRINK');
    });
  });

  describe('updating a category', () => {
    it('changes the type on its own', async () => {
      const { call, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Bread', kind: 'DRINK' })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { kind: 'FOOD' });
      expect(res.status).toBe(200);
      expect(res.body.category.kind).toBe('FOOD');
      expect(storedKind(id)).toBe('FOOD');
    });

    it('keeps the type through an update that touches neither kind nor isAddon', async () => {
      const { call, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Snack', kind: 'FOOD' })).body.category.id;

      const renamed = await call('PATCH', `/categories/${id}`, { name: 'Snacks' });
      expect(renamed.status).toBe(200);
      expect(renamed.body.category).toMatchObject({ name: 'Snacks', kind: 'FOOD' });

      const reordered = await call('PATCH', `/categories/${id}`, { sortOrder: 4, isActive: false });
      expect(reordered.body.category).toMatchObject({ sortOrder: 4, isActive: false, kind: 'FOOD' });
      expect(storedKind(id)).toBe('FOOD');
    });

    it('keeps the type when isAddon is sent as false on a menu category', async () => {
      const { call } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Snack', kind: 'FOOD' })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { isAddon: false, name: 'Snacks' });
      expect(res.status).toBe(200);
      expect(res.body.category.kind).toBe('FOOD');
    });

    it('clears the type when a menu category becomes an add-on', async () => {
      const { call, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Syrup', kind: 'DRINK' })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { isAddon: true });
      expect(res.status).toBe(200);
      expect(res.body.category).toMatchObject({ isAddon: true, kind: null });
      expect(storedKind(id)).toBeNull();
    });

    it('clears the type even when a type is sent along with isAddon', async () => {
      const { call, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Syrup', kind: 'DRINK' })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { isAddon: true, kind: 'FOOD' });
      expect(res.status).toBe(200);
      expect(res.body.category.kind).toBeNull();
      expect(storedKind(id)).toBeNull();
    });

    it('keeps an add-on without a type when only a type is sent', async () => {
      const { call, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Syrup', isAddon: true })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { kind: 'FOOD' });
      expect(res.status).toBe(200);
      expect(res.body.category).toMatchObject({ isAddon: true, kind: null });
      expect(storedKind(id)).toBeNull();
    });

    it('keeps an add-on without a type through a rename', async () => {
      const { call } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Syrup', isAddon: true })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { name: 'Syrups' });
      expect(res.status).toBe(200);
      expect(res.body.category).toMatchObject({ name: 'Syrups', kind: null });
    });

    it('refuses an add-on that becomes a menu category without a type, and changes nothing', async () => {
      const { call, db, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Syrup', isAddon: true })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { isAddon: false });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: KIND_REQUIRED, code: 'CATEGORY_KIND_REQUIRED' });
      expect(storedKind(id)).toBeNull();
      expect(
        (db.prepare('SELECT is_addon FROM categories WHERE id = ?').get(id) as { is_addon: number }).is_addon,
      ).toBe(1);

      // A rename in the same request is not saved either.
      const withName = await call('PATCH', `/categories/${id}`, { isAddon: false, name: 'Soda' });
      expect(withName.status).toBe(400);
      expect(
        (db.prepare('SELECT name FROM categories WHERE id = ?').get(id) as { name: string }).name,
      ).toBe('Syrup');
    });

    it('accepts an add-on that becomes a menu category with a type', async () => {
      const { call, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Soda', isAddon: true })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { isAddon: false, kind: 'DRINK' });
      expect(res.status).toBe(200);
      expect(res.body.category).toMatchObject({ isAddon: false, kind: 'DRINK' });
      expect(storedKind(id)).toBe('DRINK');
    });

    it('rejects an unknown type with the usual validation answer', async () => {
      const { call, storedKind } = await setup();
      const id: string = (await call('POST', '/categories', { name: 'Snack', kind: 'FOOD' })).body.category.id;
      const res = await call('PATCH', `/categories/${id}`, { kind: 'SNACK' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(storedKind(id)).toBe('FOOD');
    });
  });

  describe('reading categories', () => {
    it('returns the type in the category list and in the catalog', async () => {
      const { call } = await setup();
      await call('POST', '/categories', { name: 'Coffee', sortOrder: 1, kind: 'DRINK' });
      await call('POST', '/categories', { name: 'Snack', sortOrder: 2, kind: 'FOOD' });
      await call('POST', '/categories', { name: 'Syrup', sortOrder: 3, isAddon: true });

      const kindsOf = (categories: Array<{ name: string; kind: string | null }>) =>
        Object.fromEntries(categories.map((c) => [c.name, c.kind]));
      const expected = { Coffee: 'DRINK', Snack: 'FOOD', Syrup: null };

      const list = await call('GET', '/categories');
      expect(kindsOf(list.body.categories)).toEqual(expected);
      const catalog = await call('GET', '');
      expect(kindsOf(catalog.body.categories)).toEqual(expected);
    });
  });
});
