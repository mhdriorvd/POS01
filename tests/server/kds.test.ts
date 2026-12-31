import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb, withTransaction } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import { createRealtimeHub, type RealtimeEvent } from '../../src/server/realtime/hub';
import { createSession } from '../../src/server/services/authService';
import {
  createCategory,
  createProduct,
  createTable,
  createTableArea,
  updateOutletProfile,
} from '../../src/server/services/catalogService';
import {
  KdsError,
  advanceKdsTicket,
  listKdsTickets,
  undoKdsTicket,
} from '../../src/server/services/kdsService';
import {
  checkoutPosOrder,
  voidAndRefundOrder,
} from '../../src/server/services/orderService';
import { openShift } from '../../src/server/services/shiftService';

interface TestEnv {
  db: DatabaseSync;
  outletId: string;
  ownerId: string;
  cashierId: string;
  baristaId: string;
  kitchenId: string;
  ownerToken: string;
  cashierToken: string;
  baristaToken: string;
  kitchenToken: string;
}

function setupEnv(): TestEnv {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  openShift(db, outletId, ownerId, 100_000);

  const cashierId = 'user-cashier-1';
  const baristaId = 'user-barista-1';
  const kitchenId = 'user-kitchen-1';
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Kasir Satu', NULL, NULL, ?, 'CASHIER', 1)`,
  ).run(cashierId, outletId, hashSecret('5678'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Barista Satu', NULL, NULL, ?, 'BARISTA', 1)`,
  ).run(baristaId, outletId, hashSecret('9012'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Dapur Satu', NULL, NULL, ?, 'KITCHEN', 1)`,
  ).run(kitchenId, outletId, hashSecret('3456'));

  return {
    db,
    outletId,
    ownerId,
    cashierId,
    baristaId,
    kitchenId,
    ownerToken: createSession(db, ownerId, outletId).token,
    cashierToken: createSession(db, cashierId, outletId).token,
    baristaToken: createSession(db, baristaId, outletId).token,
    kitchenToken: createSession(db, kitchenId, outletId).token,
  };
}

function setupOtherOutlet(db: DatabaseSync): {
  otherOutletId: string;
  otherOwnerId: string;
  otherBaristaToken: string;
} {
  const otherOutletId = 'outlet-2';
  const otherOwnerId = 'user-owner-2';
  const otherBaristaId = 'user-barista-2';
  db.prepare(
    `INSERT INTO outlets (id, name, address, phone, language)
     VALUES (?, 'Cabang Dua', 'Jl. Teh 99', '08111111111', 'id')`,
  ).run(otherOutletId);
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Owner Dua', 'owner2@kafe.local', ?, ?, 'OWNER', 1)`,
  ).run(otherOwnerId, otherOutletId, hashSecret('pw222222'), hashSecret('2222'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Barista Dua', NULL, NULL, ?, 'BARISTA', 1)`,
  ).run(otherBaristaId, otherOutletId, hashSecret('8888'));

  return {
    otherOutletId,
    otherOwnerId,
    otherBaristaToken: createSession(db, otherBaristaId, otherOutletId).token,
  };
}

describe('KDS station splitting, Combo global order sync, and Undo (RF-3.3)', () => {
  it('keeps Combo order IN_PROGRESS until both BAR and KITCHEN tickets are READY, and supports Undo', () => {
    const { db, outletId, ownerId } = setupEnv();

    const cat = createCategory(db, outletId, { name: 'Combo', sortOrder: 1, kind: 'DRINK' });
    const bar = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Kopi',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });
    const kit = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Roti',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 20_000,
    });
    const combo = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Paket Hemat',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 35_000,
      comboItems: [
        { productId: bar.id, qty: 1 },
        { productId: kit.id, qty: 1 },
      ],
    });

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: combo.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 38_500 }],
    });

    const barTicket = paid.kdsTickets.find((t) => t.station === 'BAR')!;
    const kitTicket = paid.kdsTickets.find((t) => t.station === 'KITCHEN')!;
    expect(barTicket).toBeDefined();
    expect(kitTicket).toBeDefined();

    const hub = createRealtimeHub();

    const barPrep = advanceKdsTicket(db, hub, outletId, barTicket.id, 'PREPARING');
    expect(barPrep.status).toBe('PREPARING');
    expect(barPrep.startedAt).toMatch(/Z$/);
    expect(barPrep.readyAt).toBeNull();
    expect(barPrep.orderStatus).toBe('IN_PROGRESS');
    expect(
      (db.prepare('SELECT status FROM orders WHERE id = ?').get(paid.order.id) as { status: string }).status,
    ).toBe('IN_PROGRESS');

    const barReady = advanceKdsTicket(db, hub, outletId, barTicket.id, 'READY');
    expect(barReady.status).toBe('READY');
    expect(barReady.readyAt).toMatch(/Z$/);
    expect(barReady.orderStatus).toBe('IN_PROGRESS');
    expect(
      (db.prepare('SELECT status FROM orders WHERE id = ?').get(paid.order.id) as { status: string }).status,
    ).toBe('IN_PROGRESS');

    const kitReady = advanceKdsTicket(db, hub, outletId, kitTicket.id, 'READY');
    expect(kitReady.status).toBe('READY');
    expect(kitReady.orderStatus).toBe('READY');
    expect(
      (db.prepare('SELECT status FROM orders WHERE id = ?').get(paid.order.id) as { status: string }).status,
    ).toBe('READY');

    const kitUndo = undoKdsTicket(db, hub, outletId, kitTicket.id);
    expect(kitUndo.status).toBe('PREPARING');
    expect(kitUndo.readyAt).toBeNull();
    expect(kitUndo.orderStatus).toBe('IN_PROGRESS');
    expect(
      (db.prepare('SELECT status FROM orders WHERE id = ?').get(paid.order.id) as { status: string }).status,
    ).toBe('IN_PROGRESS');

    db.close();
  });

  it('supports QUEUED -> READY shortcut on partial Combo without prematurely marking order READY, and completes single-station order directly', () => {
    const { db, outletId, ownerId } = setupEnv();
    const hub = createRealtimeHub();

    const cat = createCategory(db, outletId, { name: 'Menu', sortOrder: 1, kind: 'DRINK' });
    const bar = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Es Kopi',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });
    const kit = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Croissant',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 25_000,
    });
    const combo = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Sarapan',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 40_000,
      comboItems: [
        { productId: bar.id, qty: 1 },
        { productId: kit.id, qty: 1 },
      ],
    });

    const comboOrder = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: combo.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 44_000 }],
    });
    const comboBar = comboOrder.kdsTickets.find((t) => t.station === 'BAR')!;
    const shortcutView = advanceKdsTicket(db, hub, outletId, comboBar.id, 'READY');
    expect(shortcutView.status).toBe('READY');
    expect(shortcutView.startedAt).toMatch(/Z$/);
    expect(shortcutView.readyAt).toMatch(/Z$/);
    expect(shortcutView.orderStatus).toBe('IN_PROGRESS');

    const singleOrder = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });
    const singleBar = singleOrder.kdsTickets[0]!;
    const singleView = advanceKdsTicket(db, hub, outletId, singleBar.id, 'READY');
    expect(singleView.status).toBe('READY');
    expect(singleView.orderStatus).toBe('READY');

    db.close();
  });

  it('rejects invalid transitions with 409 INVALID_TICKET_TRANSITION and missing ticket with 404', () => {
    const { db, outletId, ownerId } = setupEnv();
    const hub = createRealtimeHub();

    const cat = createCategory(db, outletId, { name: 'Minuman', sortOrder: 1, kind: 'DRINK' });
    const bar = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });
    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });
    const ticketId = paid.kdsTickets[0]!.id;

    // Cannot undo QUEUED ticket
    expect(() => undoKdsTicket(db, hub, outletId, ticketId)).toThrowError(KdsError);
    try {
      undoKdsTicket(db, hub, outletId, ticketId);
    } catch (err) {
      expect((err as KdsError).status).toBe(409);
      expect((err as KdsError).code).toBe('INVALID_TICKET_TRANSITION');
    }

    advanceKdsTicket(db, hub, outletId, ticketId, 'PREPARING');

    // PREPARING -> PREPARING rejected
    try {
      advanceKdsTicket(db, hub, outletId, ticketId, 'PREPARING');
      expect.unreachable('should fail');
    } catch (err) {
      expect((err as KdsError).status).toBe(409);
      expect((err as KdsError).code).toBe('INVALID_TICKET_TRANSITION');
    }

    // Cannot undo PREPARING ticket
    try {
      undoKdsTicket(db, hub, outletId, ticketId);
      expect.unreachable('should fail');
    } catch (err) {
      expect((err as KdsError).status).toBe(409);
      expect((err as KdsError).code).toBe('INVALID_TICKET_TRANSITION');
    }

    advanceKdsTicket(db, hub, outletId, ticketId, 'READY');

    // READY -> PREPARING via advance rejected (must use undo)
    try {
      advanceKdsTicket(db, hub, outletId, ticketId, 'PREPARING');
      expect.unreachable('should fail');
    } catch (err) {
      expect((err as KdsError).status).toBe(409);
      expect((err as KdsError).code).toBe('INVALID_TICKET_TRANSITION');
    }

    // READY -> READY rejected
    try {
      advanceKdsTicket(db, hub, outletId, ticketId, 'READY');
      expect.unreachable('should fail');
    } catch (err) {
      expect((err as KdsError).status).toBe(409);
      expect((err as KdsError).code).toBe('INVALID_TICKET_TRANSITION');
    }

    // Missing ticket -> 404
    try {
      advanceKdsTicket(db, hub, outletId, 'non-existent', 'PREPARING');
      expect.unreachable('should fail');
    } catch (err) {
      expect((err as KdsError).status).toBe(404);
      expect((err as KdsError).code).toBe('KDS_TICKET_NOT_FOUND');
    }

    db.close();
  });

  it('excludes VOIDED/REFUNDED/CANCELLED orders from queue and blocks KDS transitions on non-active orders', () => {
    const { db, outletId, ownerId } = setupEnv();
    const hub = createRealtimeHub();

    const cat = createCategory(db, outletId, { name: 'Minuman', sortOrder: 1, kind: 'DRINK' });
    const bar = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
    });

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 27_500 }],
    });
    const readyTicketId = paid.kdsTickets[0]!.id;
    advanceKdsTicket(db, hub, outletId, readyTicketId, 'READY');

    // Void/refund after ticket became READY leaves the READY ticket row while order becomes VOIDED
    voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
      ownerPin: '1234',
      reason: 'Salah pesanan',
      restockDecision: 'WASTE',
      refundMethod: 'CASH',
    });

    expect(listKdsTickets(db, outletId, { status: 'READY' })).toEqual([]);
    expect(listKdsTickets(db, outletId, { status: 'ACTIVE' })).toEqual([]);

    try {
      undoKdsTicket(db, hub, outletId, readyTicketId);
      expect.unreachable('should fail');
    } catch (err) {
      expect((err as KdsError).status).toBe(409);
      expect((err as KdsError).code).toBe('INVALID_ORDER_STATUS');
    }

    // Create a second paid order and mark CANCELLED directly to verify advance guard
    const paid2 = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 27_500 }],
    });
    const ticket2Id = paid2.kdsTickets[0]!.id;
    db.prepare(`UPDATE orders SET status = 'CANCELLED' WHERE id = ?`).run(paid2.order.id);

    expect(listKdsTickets(db, outletId, { status: 'ACTIVE' })).toEqual([]);
    try {
      advanceKdsTicket(db, hub, outletId, ticket2Id, 'PREPARING');
      expect.unreachable('should fail');
    } catch (err) {
      expect((err as KdsError).status).toBe(409);
      expect((err as KdsError).code).toBe('INVALID_ORDER_STATUS');
    }

    db.close();
  });

  it('formats comboTag, variantsText, locationLabel, UTC ISO timestamps, and filters/sorts queues accurately', () => {
    const { db, outletId, ownerId } = setupEnv();
    const hub = createRealtimeHub();

    createTableArea(db, outletId, { name: 'Indoor' });
    const table = createTable(db, outletId, {
      area: 'Indoor',
      label: 'Meja 04',
    });
    const cat = createCategory(db, outletId, { name: 'Menu', sortOrder: 1, kind: 'DRINK' });
    const kopi = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Kopi Susu',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      variantGroups: [
        {
          name: 'Suhu',
          isRequired: true,
          isMultiSelect: false,
          variants: [
            { name: 'Es', priceDeltaRp: 0, isDefault: true },
            { name: 'Less ice', priceDeltaRp: 0 },
          ],
        },
        {
          name: 'Susu',
          isRequired: false,
          isMultiSelect: false,
          variants: [{ name: 'Oat Milk', priceDeltaRp: 5_000 }],
        },
      ],
    });
    const roti = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Roti Bakar',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 20_000,
    });
    const paketHemat = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Paket Hemat',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 35_000,
      comboItems: [
        { productId: kopi.id, qty: 1 },
        { productId: roti.id, qty: 1 },
      ],
    });
    const sarapan = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Sarapan',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 35_000,
      comboItems: [
        { productId: kopi.id, qty: 1 },
        { productId: roti.id, qty: 1 },
      ],
    });

    const kopiVariants = db
      .prepare(
        `SELECT v.id, v.name FROM variants v
         INNER JOIN variant_groups vg ON vg.id = v.variant_group_id
         WHERE vg.product_id = ?`,
      )
      .all(kopi.id) as Array<{ id: string; name: string }>;
    const esId = kopiVariants.find((v) => v.name === 'Es')!.id;
    const lessIceId = kopiVariants.find((v) => v.name === 'Less ice')!.id;
    const oatMilkId = kopiVariants.find((v) => v.name === 'Oat Milk')!.id;

    // Order 1: Dine-in with table (a table label wins over the stand label), Paket Hemat + variants + notes
    const dineIn = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      tableId: table.id,
      standNumber: 5,
      items: [
        {
          productId: paketHemat.id,
          qty: 1,
          comboSelections: [
            { componentProductId: kopi.id, variantIds: [lessIceId, oatMilkId] },
          ],
          notes: 'Jangan terlalu manis',
        },
      ],
      payments: [{ method: 'CASH', amountRp: 46_200 }],
    });

    // Order 2: Takeaway with customerName + Sarapan combo
    const takeaway = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      customerName: 'Budi',
      items: [
        {
          productId: sarapan.id,
          qty: 1,
          comboSelections: [{ componentProductId: kopi.id, variantIds: [esId] }],
        },
      ],
      payments: [{ method: 'CASH', amountRp: 38_500 }],
    });

    // Order 3: Delivery GoFood with externalOrderRef & regular item note
    const delivery = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DELIVERY',
      deliveryChannel: 'GOFOOD',
      externalOrderRef: '#GF-882',
      items: [{ productId: roti.id, qty: 2, notes: 'Jangan terlalu manis' }],
      payments: [{ method: 'GOFOOD_SETTLEMENT', amountRp: 48_000 }],
    });

    // Order 4: Delivery CAFE_COURIER without externalOrderRef & Takeaway plain
    const courierOrder = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DELIVERY',
      deliveryChannel: 'CAFE_COURIER',
      items: [{ productId: roti.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 20_000 }],
    });
    const plainTakeaway = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: roti.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });

    // Explicit timestamps to test ordering & UTC ISO conversion
    const dineInBarId = dineIn.kdsTickets.find((t) => t.station === 'BAR')!.id;
    const dineInKitId = dineIn.kdsTickets.find((t) => t.station === 'KITCHEN')!.id;
    const takeawayBarId = takeaway.kdsTickets.find((t) => t.station === 'BAR')!.id;
    const deliveryKitId = delivery.kdsTickets[0]!.id;
    const courierKitId = courierOrder.kdsTickets[0]!.id;
    const plainTakeawayKitId = plainTakeaway.kdsTickets[0]!.id;

    db.prepare(`UPDATE kds_tickets SET created_at = '2026-12-23 10:00:00' WHERE id = ?`).run(
      dineInBarId,
    );
    db.prepare(`UPDATE kds_tickets SET created_at = '2026-12-23 10:05:00' WHERE id = ?`).run(
      takeawayBarId,
    );
    db.prepare(`UPDATE kds_tickets SET created_at = '2026-12-23 10:10:00' WHERE id = ?`).run(
      deliveryKitId,
    );

    const activeAll = listKdsTickets(db, outletId, { station: 'ALL', status: 'ACTIVE' });
    const barOnly = listKdsTickets(db, outletId, { station: 'BAR', status: 'ACTIVE' });
    const kitchenOnly = listKdsTickets(db, outletId, {
      station: 'KITCHEN',
      status: 'ACTIVE',
    });

    expect(barOnly.map((t) => t.id)).toEqual([dineInBarId, takeawayBarId]);
    expect(kitchenOnly.every((t) => t.station === 'KITCHEN')).toBe(true);
    expect(activeAll.length).toBe(7);

    const dineInBarView = barOnly[0]!;
    expect(dineInBarView.locationLabel).toBe('Meja 04');
    expect(dineInBarView.createdAt).toBe('2026-12-23T10:00:00.000Z');
    expect(Date.parse(dineInBarView.createdAt)).toBe(Date.parse('2026-12-23T10:00:00.000Z'));
    expect(dineInBarView.items[0]).toMatchObject({
      name: 'Kopi Susu',
      qty: 1,
      comboTag: 'Paket Hemat',
      variants: ['Less ice', 'Oat Milk'],
      variantsText: 'Less ice, Oat Milk',
      note: '',
    });

    const takeawayBarView = barOnly[1]!;
    expect(takeawayBarView.locationLabel).toBe('Takeaway - Budi');
    expect(takeawayBarView.items[0]?.comboTag).toBe('Combo Sarapan');

    const deliveryKitView = kitchenOnly.find((t) => t.id === deliveryKitId)!;
    expect(deliveryKitView.locationLabel).toBe('GoFood #GF-882');
    expect(deliveryKitView.items[0]).toMatchObject({
      name: 'Roti Bakar',
      qty: 2,
      comboTag: null,
      note: 'Jangan terlalu manis',
    });

    const courierKitView = kitchenOnly.find((t) => t.id === courierKitId)!;
    expect(courierKitView.locationLabel).toBe('Cafe courier');

    const plainTakeawayView = kitchenOnly.find((t) => t.id === plainTakeawayKitId)!;
    expect(plainTakeawayView.locationLabel).toBe('Takeaway');

    // READY queue sorted newest ready_at first
    advanceKdsTicket(db, hub, outletId, dineInKitId, 'READY');
    advanceKdsTicket(db, hub, outletId, deliveryKitId, 'READY');
    db.prepare(
      `UPDATE kds_tickets SET ready_at = '2026-12-23 11:00:00' WHERE id = ?`,
    ).run(dineInKitId);
    db.prepare(
      `UPDATE kds_tickets SET ready_at = '2026-12-23 11:05:00' WHERE id = ?`,
    ).run(deliveryKitId);

    const readyList = listKdsTickets(db, outletId, { station: 'ALL', status: 'READY' });
    expect(readyList.map((t) => t.id)).toEqual([deliveryKitId, dineInKitId]);
    expect(readyList[0]!.readyAt).toBe('2026-12-23T11:05:00.000Z');

    db.close();
  });

  it('shows the stand number as the location of a POS dine-in order', () => {
    const { db, outletId, ownerId } = setupEnv();
    const cat = createCategory(db, outletId, { name: 'Menu', sortOrder: 1, kind: 'DRINK' });
    const kopi = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Kopi Susu',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 7,
      items: [{ productId: kopi.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 23_100 }],
    });

    const [ticket] = listKdsTickets(db, outletId, { status: 'ACTIVE' });
    expect(ticket.id).toBe(paid.kdsTickets[0]!.id);
    expect(ticket.locationLabel).toBe('Stand 7');

    db.close();
  });

  it('publishes kds.ticket.updated and order.updated post-commit to kds, pos, and order:<orderId>', () => {
    const { db, outletId, ownerId } = setupEnv();
    const hub = createRealtimeHub();

    const cat = createCategory(db, outletId, { name: 'Minuman', sortOrder: 1, kind: 'DRINK' });
    const bar = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Espresso',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 18_000,
    });
    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 19_800 }],
    });
    const ticketId = paid.kdsTickets[0]!.id;

    const kdsEvents: RealtimeEvent[] = [];
    const posEvents: RealtimeEvent[] = [];
    const orderEvents: RealtimeEvent[] = [];

    const offKds = hub.subscribe(outletId, 'kds', (e) => kdsEvents.push(e));
    const offPos = hub.subscribe(outletId, 'pos', (e) => posEvents.push(e));
    const offOrder = hub.subscribe(outletId, `order:${paid.order.id}`, (e) =>
      orderEvents.push(e),
    );

    // Rollback inside outer transaction must NOT emit SSE events
    expect(() =>
      withTransaction(db, () => {
        advanceKdsTicket(db, hub, outletId, ticketId, 'PREPARING');
        throw new Error('force rollback');
      }),
    ).toThrow('force rollback');
    expect(kdsEvents).toHaveLength(0);
    expect(posEvents).toHaveLength(0);
    expect(orderEvents).toHaveLength(0);

    // Committed transition emits to all target channels
    advanceKdsTicket(db, hub, outletId, ticketId, 'READY');
    expect(kdsEvents.map((e) => e.event)).toEqual([
      'kds.ticket.updated',
      'order.updated',
    ]);
    expect(posEvents.map((e) => e.event)).toEqual([
      'kds.ticket.updated',
      'order.updated',
    ]);
    expect(orderEvents.map((e) => e.event)).toEqual(['order.updated']);
    expect((orderEvents[0]!.data as { status: string }).status).toBe('READY');

    kdsEvents.length = 0;
    posEvents.length = 0;
    orderEvents.length = 0;

    undoKdsTicket(db, hub, outletId, ticketId);
    expect(kdsEvents.map((e) => e.event)).toEqual([
      'kds.ticket.updated',
      'order.updated',
    ]);
    expect(posEvents.map((e) => e.event)).toEqual([
      'kds.ticket.updated',
      'order.updated',
    ]);
    expect(orderEvents.map((e) => e.event)).toEqual(['order.updated']);
    expect((orderEvents[0]!.data as { status: string }).status).toBe('IN_PROGRESS');

    offKds();
    offPos();
    offOrder();
    db.close();
  });
});

describe('/api/kds HTTP routes, RBAC, SLA config, and outlet isolation', () => {
  it('enforces RBAC for OWNER/CASHIER/BARISTA/KITCHEN, rejects 401 unauthenticated, and enforces outlet isolation', async () => {
    const env = setupEnv();
    const other = setupOtherOutlet(env.db);
    updateOutletProfile(env.db, env.outletId, {
      kdsSlaWarnMin: 8,
      kdsSlaCriticalMin: 12,
    });

    const cat = createCategory(env.db, env.outletId, { name: 'Combo', sortOrder: 1, kind: 'DRINK' });
    const bar = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Teh Tarik',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 18_000,
    });
    const kit = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Nasi Goreng',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 30_000,
    });
    const combo = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Paket Kenyang',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 45_000,
      comboItems: [
        { productId: bar.id, qty: 1 },
        { productId: kit.id, qty: 1 },
      ],
    });
    const paid = checkoutPosOrder(env.db, env.outletId, env.ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: combo.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 49_500 }],
    });
    const barTicketId = paid.kdsTickets.find((t) => t.station === 'BAR')!.id;
    const kitTicketId = paid.kdsTickets.find((t) => t.station === 'KITCHEN')!.id;

    const app = createApp(env.db);

    // Unauthenticated -> 401
    const unauth = await app.request('/api/kds/tickets');
    expect(unauth.status).toBe(401);

    // All 4 real roles can access GET /api/kds/tickets
    for (const token of [
      env.ownerToken,
      env.cashierToken,
      env.baristaToken,
      env.kitchenToken,
    ]) {
      const res = await app.request('/api/kds/tickets?station=ALL&status=ACTIVE', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        tickets: unknown[];
        slaWarnMinutes: number;
        slaCriticalMinutes: number;
      };
      expect(body.tickets).toHaveLength(2);
      expect(body.slaWarnMinutes).toBe(8);
      expect(body.slaCriticalMinutes).toBe(12);
    }

    // Invalid query param -> 400
    const badQuery = await app.request('/api/kds/tickets?station=INVALID', {
      headers: { Authorization: `Bearer ${env.baristaToken}` },
    });
    expect(badQuery.status).toBe(400);

    // Outlet isolation: other outlet sees 0 tickets and gets 404 on advance/undo
    const otherList = await app.request('/api/kds/tickets', {
      headers: { Authorization: `Bearer ${other.otherBaristaToken}` },
    });
    expect(otherList.status).toBe(200);
    expect(((await otherList.json()) as { tickets: unknown[] }).tickets).toHaveLength(0);

    const otherAdvance = await app.request(`/api/kds/tickets/${barTicketId}/status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${other.otherBaristaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'PREPARING' }),
    });
    expect(otherAdvance.status).toBe(404);

    // Barista advances BAR ticket, Kitchen advances KITCHEN ticket, Cashier undoes KITCHEN ticket
    const barRes = await app.request(`/api/kds/tickets/${barTicketId}/status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.baristaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'READY' }),
    });
    expect(barRes.status).toBe(200);
    expect(((await barRes.json()) as { ticket: { orderStatus: string } }).ticket.orderStatus).toBe(
      'IN_PROGRESS',
    );

    const kitRes = await app.request(`/api/kds/tickets/${kitTicketId}/status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.kitchenToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'READY' }),
    });
    expect(kitRes.status).toBe(200);
    expect(((await kitRes.json()) as { ticket: { orderStatus: string } }).ticket.orderStatus).toBe(
      'READY',
    );

    const undoRes = await app.request(`/api/kds/tickets/${kitTicketId}/undo`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.cashierToken}`,
      },
    });
    expect(undoRes.status).toBe(200);
    const undoBody = (await undoRes.json()) as {
      ticket: { status: string; orderStatus: string; readyAt: string | null };
    };
    expect(undoBody.ticket.status).toBe('PREPARING');
    expect(undoBody.ticket.readyAt).toBeNull();
    expect(undoBody.ticket.orderStatus).toBe('IN_PROGRESS');

    // Invalid body & malformed JSON on status route -> 400
    const badStatus = await app.request(`/api/kds/tickets/${barTicketId}/status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.baristaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'QUEUED' }),
    });
    expect(badStatus.status).toBe(400);

    const badJson = await app.request(`/api/kds/tickets/${barTicketId}/status`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.baristaToken}`,
        'Content-Type': 'application/json',
      },
      body: '{bad-json',
    });
    expect(badJson.status).toBe(400);

    // GET /api/kds/tickets?status=READY returns barTicketId
    const readyRes = await app.request('/api/kds/tickets?station=BAR&status=READY', {
      headers: { Authorization: `Bearer ${env.baristaToken}` },
    });
    expect(readyRes.status).toBe(200);
    const readyBody = (await readyRes.json()) as { tickets: Array<{ id: string }> };
    expect(readyBody.tickets.map((t) => t.id)).toEqual([barTicketId]);

    // DINE_IN fallback label (an order with no table and no stand) + TAKEAWAY queueNumber label
    const dineInFallback = checkoutPosOrder(env.db, env.outletId, env.ownerId, {
      orderType: 'DINE_IN',
      standNumber: 5,
      items: [{ productId: bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 20_790 }],
    });
    env.db
      .prepare('UPDATE orders SET stand_number = NULL WHERE id = ?')
      .run(dineInFallback.order.id);
    const takeawayQueue = checkoutPosOrder(env.db, env.outletId, env.ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: kit.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 33_000 }],
    });
    env.db
      .prepare(`UPDATE orders SET queue_number = 'Q-07' WHERE id = ?`)
      .run(takeawayQueue.order.id);

    const activeList = listKdsTickets(env.db, env.outletId, { status: 'ACTIVE' });
    expect(
      activeList.find((t) => t.id === dineInFallback.kdsTickets[0]!.id)?.locationLabel,
    ).toBe('Dine in');
    expect(
      activeList.find((t) => t.id === takeawayQueue.kdsTickets[0]!.id)?.locationLabel,
    ).toBe('Takeaway - queue Q-07');

    env.db.close();
  });
});
