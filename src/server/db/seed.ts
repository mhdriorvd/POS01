import type { DatabaseSync } from 'node:sqlite';
import type { DeliveryChannelCode, OrderType } from '../../shared/types';
import { hashSecret } from '../lib/crypto';
import { withTransaction } from './client';

const DEFAULT_OUTLET_ID = 'outlet-default';
const DEFAULT_OWNER_ID = 'user-owner-default';

export interface SeedOptions {
  ownerEmail?: string;
  ownerPassword?: string;
  ownerPin?: string;
}

const DEFAULT_TAX_RULES: ReadonlyArray<{
  id: string;
  order_type: OrderType;
  service_charge_pct: number;
  tax_pct: number;
  tax_includes_service: number;
}> = [
  {
    id: 'tax-dine-in',
    order_type: 'DINE_IN',
    service_charge_pct: 5,
    tax_pct: 10,
    tax_includes_service: 1,
  },
  {
    id: 'tax-takeaway',
    order_type: 'TAKEAWAY',
    service_charge_pct: 0,
    tax_pct: 10,
    tax_includes_service: 1,
  },
  {
    id: 'tax-delivery',
    order_type: 'DELIVERY',
    service_charge_pct: 0,
    tax_pct: 0,
    tax_includes_service: 1,
  },
];

const DEFAULT_DELIVERY_CHANNELS: ReadonlyArray<{
  id: string;
  channel_code: DeliveryChannelCode;
  display_name: string;
  default_markup_pct: number;
  commission_pct: number;
}> = [
  {
    id: 'channel-gofood',
    channel_code: 'GOFOOD',
    display_name: 'GoFood',
    default_markup_pct: 20,
    commission_pct: 20,
  },
  {
    id: 'channel-grabfood',
    channel_code: 'GRABFOOD',
    display_name: 'GrabFood',
    default_markup_pct: 20,
    commission_pct: 20,
  },
  {
    id: 'channel-shopeefood',
    channel_code: 'SHOPEEFOOD',
    display_name: 'ShopeeFood',
    default_markup_pct: 20,
    commission_pct: 20,
  },
];

export function seedDefaultOutlet(
  db: DatabaseSync,
  opts: SeedOptions = {},
): { outletId: string; ownerId: string } {
  const ownerEmail =
    opts.ownerEmail ?? process.env.SEED_OWNER_EMAIL ?? 'owner@pos01.local';
  const ownerPassword =
    opts.ownerPassword ?? process.env.SEED_OWNER_PASSWORD ?? 'admin123';
  const ownerPin = opts.ownerPin ?? process.env.SEED_OWNER_PIN ?? '123456';

  return withTransaction(db, () => {
    const existingOutlet = db
      .prepare('SELECT id FROM outlets WHERE id = ?')
      .get(DEFAULT_OUTLET_ID) as { id: string } | undefined;

    const outletId = existingOutlet?.id ?? DEFAULT_OUTLET_ID;
    if (!existingOutlet) {
      db.prepare(
        `INSERT INTO outlets (id, name, address, phone, language)
         VALUES (?, ?, '', '', 'id')`,
      ).run(outletId, 'Kafe POS01');
    }

    const existingOwner = db
      .prepare(
        "SELECT id FROM users WHERE outlet_id = ? AND role = 'OWNER' ORDER BY created_at ASC LIMIT 1",
      )
      .get(outletId) as { id: string } | undefined;

    const ownerId = existingOwner?.id ?? DEFAULT_OWNER_ID;
    if (!existingOwner) {
      db.prepare(
        `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 'OWNER', 1)`,
      ).run(
        ownerId,
        outletId,
        'Pemilik Kafe',
        ownerEmail.trim().toLowerCase(),
        hashSecret(ownerPassword),
        hashSecret(ownerPin),
      );
    }

    const insertTaxRule = db.prepare(
      `INSERT OR IGNORE INTO order_type_tax_rules
       (id, outlet_id, order_type, service_charge_pct, tax_pct, tax_includes_service)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const rule of DEFAULT_TAX_RULES) {
      insertTaxRule.run(
        rule.id,
        outletId,
        rule.order_type,
        rule.service_charge_pct,
        rule.tax_pct,
        rule.tax_includes_service,
      );
    }

    const insertChannel = db.prepare(
      `INSERT OR IGNORE INTO delivery_channels
       (id, outlet_id, channel_code, display_name, is_active, default_markup_pct, commission_pct)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    );
    for (const channel of DEFAULT_DELIVERY_CHANNELS) {
      insertChannel.run(
        channel.id,
        outletId,
        channel.channel_code,
        channel.display_name,
        channel.default_markup_pct,
        channel.commission_pct,
      );
    }

    return { outletId, ownerId };
  });
}
