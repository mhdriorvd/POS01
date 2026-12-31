import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import {
  createCategory,
  createProduct,
  deleteCategory,
  deleteProduct,
  getCatalogWithAvailability,
  listDeletedProducts,
  restoreProduct,
  updateProduct,
} from '../../src/server/services/catalogService';
import { checkoutPosOrder } from '../../src/server/services/orderService';
import { openShift } from '../../src/server/services/shiftService';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const category = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
  const menu = (name: string, sku: string, extra: Record<string, unknown> = {}) =>
    createProduct(db, outletId, {
      categoryId: category.id,
      name,
      sku,
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      ...extra,
    } as never);
  const shownIds = () => getCatalogWithAvailability(db, outletId).products.map((p) => p.id);
  return { db, outletId, ownerId, category, menu, shownIds };
}

async function ownerCall(db: ReturnType<typeof openDb>) {
  const app = createApp(db);
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  const { token } = (await login.json()) as { token: string };
  return async (method: string, path: string) => {
    const res = await app.request(`/api/catalog${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
}

describe('Deleted menus', () => {
  it('moves a menu to Deleted menus: gone from the catalog, kept in the database, restorable', async () => {
    const { db, menu, shownIds } = setup();
    const latte = menu('Caffe Latte', 'KP-LAT');
    const call = await ownerCall(db);

    expect(await call('DELETE', `/products/${latte.id}`)).toEqual({ status: 200, body: { deletedId: latte.id } });
    expect(shownIds()).not.toContain(latte.id);
    const deleted = await call('GET', '/products/deleted');
    expect(deleted.status).toBe(200);
    expect(deleted.body.products).toMatchObject([
      { id: latte.id, name: 'Caffe Latte', priceRp: 20000, productType: 'REGULAR' },
    ]);
    expect(typeof deleted.body.products[0].deletedAt).toBe('string');

    const restored = await call('POST', `/products/${latte.id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.product).toMatchObject({ id: latte.id, isActive: true });
    expect(shownIds()).toContain(latte.id);
    expect((await call('GET', '/products/deleted')).body.products).toEqual([]);
  });

  it('restores a menu that was inactive when deleted as inactive', () => {
    const { db, outletId, menu } = setup();
    const latte = menu('Caffe Latte', 'KP-LAT', { isActive: false });

    deleteProduct(db, outletId, latte.id);

    expect(restoreProduct(db, outletId, latte.id).isActive).toBe(false);
  });

  it('keeps the link from past orders to a deleted menu', () => {
    const { db, outletId, menu } = setup();
    const latte = menu('Caffe Latte', 'KP-LAT');
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, subtotal, total_amount)
       VALUES ('ord-1', ?, 'POS-0001', 'POS', 'TAKEAWAY', 'PAID', 20000, 20000)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO order_items (id, outlet_id, order_id, product_id, product_name_snapshot, station, quantity, unit_price, line_total)
       VALUES ('item-1', ?, 'ord-1', ?, 'Caffe Latte', 'BAR', 1, 20000, 20000)`,
    ).run(outletId, latte.id);

    deleteProduct(db, outletId, latte.id);

    expect(db.prepare("SELECT product_id FROM order_items WHERE id = 'item-1'").get()).toEqual({
      product_id: latte.id,
    });
  });

  it('refuses new orders and edits for a deleted menu', () => {
    const { db, outletId, ownerId, menu } = setup();
    const latte = menu('Caffe Latte', 'KP-LAT');
    deleteProduct(db, outletId, latte.id);
    openShift(db, outletId, ownerId, 0);

    expect(() =>
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 20000, cashReceivedRp: 20000 }],
      } as never),
    ).toThrow(/not found or inactive/i);
    expect(() => updateProduct(db, outletId, latte.id, { priceRp: 25000 })).toThrow(
      '"Caffe Latte" is in Deleted menus. Restore it before changing it.',
    );
    expect(() => deleteProduct(db, outletId, latte.id)).toThrow('"Caffe Latte" is already in Deleted menus.');
  });

  it('refuses to delete a menu inside a combo until the combo is deleted', () => {
    const { db, outletId, category, menu } = setup();
    const latte = menu('Caffe Latte', 'KP-LAT');
    const combo = createProduct(db, outletId, {
      categoryId: category.id,
      name: 'Paket Pagi',
      sku: 'PKT-1',
      productType: 'COMBO',
      station: 'BAR',
      priceRp: 30000,
      comboItems: [{ productId: latte.id, qty: 1 }],
    } as never);

    expect(() => deleteProduct(db, outletId, latte.id)).toThrow(
      '"Caffe Latte" can\'t be deleted because it is in the combo "Paket Pagi". Remove it from the combo first.',
    );
    deleteProduct(db, outletId, combo.id);
    expect(deleteProduct(db, outletId, latte.id)).toEqual({ deletedId: latte.id });
  });

  it('lets a category go once its only menus are deleted, and names how many menus still use it', () => {
    const { db, outletId, category, menu } = setup();
    const latte = menu('Caffe Latte', 'KP-LAT');
    menu('Americano', 'KP-AME');

    expect(() => deleteCategory(db, outletId, category.id)).toThrow(
      'The category is still used by 2 menus. Move them to another category, or delete them, first.',
    );
    deleteProduct(db, outletId, latte.id);
    expect(() => deleteCategory(db, outletId, category.id)).toThrow(
      'The category is still used by 1 menu. Move it to another category, or delete it, first.',
    );
  });

  it('names the deleted menu that holds a SKU being reused', () => {
    const { db, outletId, menu } = setup();
    const latte = menu('Caffe Latte', 'KP-LAT');
    deleteProduct(db, outletId, latte.id);

    expect(() => menu('Latte Baru', 'KP-LAT')).toThrow(
      'That SKU belongs to "Caffe Latte" in Deleted menus. Restore it, or use another SKU.',
    );
    expect(listDeletedProducts(db, outletId).map((p) => p.id)).toEqual([latte.id]);
  });
});
