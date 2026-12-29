/**
 * Demo data for POS01: a fictional cafe ("Azhariv Coffee") with a full menu,
 * recipes, staff, tables, coupons and about two weeks of trading history.
 *
 * Everything goes through the real services (stock-in, batch production, checkout,
 * refunds, shifts) so stock, WAC/HPP and reports stay consistent. Services stamp rows
 * with the real clock; `DemoClock.at()` rewrites the timestamps of the rows an event
 * created to the simulated time, so the history spreads over past days.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { DeliveryChannelCode, OrderType, PaymentMethod, ProductHighlight } from '../../shared/types';
import { APP_NAME, BRAND_LOGO } from '../../shared/brand';
import { createStaffUser } from '../services/authService';
import {
  createCategory,
  createCoupon,
  createProduct,
  createTable,
  updateDeliveryChannels,
  updateOutletProfile,
  type CatalogProductRecord,
  type VariantGroupInput,
} from '../services/catalogService';
import {
  buildStandardGroups,
  standardGroupsProblem,
  syncIceWithTemperature,
  type StandardSizeKey,
} from '../../shared/standardGroups';
import {
  createIngredient,
  produceBatch,
  recordStockIn,
  recordStockOpname,
  recordWaste,
  saveSubRecipeFormula,
  updateIngredient,
} from '../services/inventoryService';
import {
  OrderError,
  checkoutPosOrder,
  saveHoldDraft,
  voidAndRefundOrder,
  type OrderItemInput,
  type OrderPaymentInput,
} from '../services/orderService';
import {
  calculateShiftExpectedCash,
  closeShift,
  openShift,
  recordCashMovement,
} from '../services/shiftService';
import { withTransaction } from './client';

export interface DemoSeedOptions {
  outletId: string;
  ownerId: string;
  /** Owner PIN, needed to authorise the demo refunds. */
  ownerPin: string;
  /** Days of closed history before today. Default 14. */
  historyDays?: number;
  /** "Now" for the simulation (tests pin it). Default Date.now(). */
  nowMs?: number;
  /** PRNG seed, so the same day always yields the same demo. Default 20261224. */
  randomSeed?: number;
}

export interface DemoSeedResult {
  ordersCreated: number;
  ordersSkipped: number;
  refunds: number;
  shiftsClosed: number;
  openShiftId: string | null;
  lowStockIngredients: string[];
  staff: Array<{ name: string; role: string; email: string; password: string; pin: string }>;
}

// ---------------------------------------------------------------------------
// Time helpers (WIB = UTC+7, no DST)
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const WIB_OFFSET_MS = 7 * 60 * MINUTE_MS;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function wibDateSlug(ms: number): string {
  return new Date(ms + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

function addDaysToSlug(slug: string, days: number): string {
  const d = new Date(`${slug}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Minutes since WIB midnight -> UTC epoch ms. */
function wibMs(slug: string, minuteOfDay: number): number {
  const h = Math.floor(minuteOfDay / 60);
  const m = Math.floor(minuteOfDay % 60);
  return Date.parse(`${slug}T${pad2(h)}:${pad2(m)}:00+07:00`);
}

function wibMinuteOfDay(ms: number): number {
  const d = new Date(ms + WIB_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function wibWeekday(slug: string): number {
  return new Date(`${slug}T12:00:00Z`).getUTCDay(); // 0 = Minggu
}

function sqliteTs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Rewrites the `*_at` columns of rows created inside `at()` to the simulated time.
 * Rows are found by rowid, so it works for every table without knowing ids.
 */
class DemoClock {
  private readonly tables: Array<{ name: string; maxSql: string; updateSql: string }>;
  private readonly stmtCache = new Map<string, ReturnType<DatabaseSync['prepare']>>();

  constructor(private readonly db: DatabaseSync) {
    const names = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .all() as Array<{ name: string }>;
    this.tables = [];
    for (const { name } of names) {
      const cols = (db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>)
        .map((c) => c.name)
        .filter((c) => c.endsWith('_at') && c !== 'expires_at');
      if (cols.length === 0) continue;
      const sets = cols
        .map(
          (c) =>
            `"${c}" = CASE WHEN "${c}" IS NULL THEN NULL WHEN instr("${c}", 'T') > 0 THEN :iso ELSE :sql END`,
        )
        .join(', ');
      this.tables.push({
        name,
        maxSql: `SELECT COALESCE(MAX(rowid), 0) AS m FROM "${name}"`,
        updateSql: `UPDATE "${name}" SET ${sets} WHERE rowid > :max`,
      });
    }
  }

  private stmt(sql: string): ReturnType<DatabaseSync['prepare']> {
    let s = this.stmtCache.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.stmtCache.set(sql, s);
    }
    return s;
  }

  at<T>(ms: number, fn: () => T): T {
    const marks = this.tables.map((t) => ({
      t,
      max: (this.stmt(t.maxSql).get() as { m: number }).m,
    }));
    try {
      return fn();
    } finally {
      const iso = new Date(ms).toISOString();
      const sql = sqliteTs(ms);
      for (const { t, max } of marks) {
        this.stmt(t.updateSql).run({ iso, sql, max });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pickOne<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function pickWeighted<T>(rng: Rng, entries: ReadonlyArray<readonly [T, number]>): T {
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [value, w] of entries) {
    r -= w;
    if (r < 0) return value;
  }
  return entries[entries.length - 1][0];
}

// ---------------------------------------------------------------------------
// Master data
// ---------------------------------------------------------------------------

export const DEMO_OUTLET_PROFILE = {
  name: APP_NAME,
  address: 'Jl. Teras Rindang No. 12, Coblong, Bandung 40132',
  phone: '022-2000-1212',
  logoUrl: BRAND_LOGO,
} as const;

const DEMO_STAFF = [
  { key: 'kasirPagi', name: 'Sari Wulandari', role: 'CASHIER', email: 'sari@rindang.demo', password: 'rindang123', pin: '111111' },
  { key: 'kasirSore', name: 'Bima Saputra', role: 'CASHIER', email: 'bima@rindang.demo', password: 'rindang123', pin: '222222' },
  { key: 'barista', name: 'Raka Pratama', role: 'BARISTA', email: 'raka@rindang.demo', password: 'rindang123', pin: '333333' },
  { key: 'dapur', name: 'Nur Aini', role: 'KITCHEN', email: 'nur@rindang.demo', password: 'rindang123', pin: '444444' },
] as const;

interface RawIngredientDef {
  sku: string;
  name: string;
  baseUnit: string;
  purchaseUnit: string;
  conversion: number;
  minStock: number;
  /** Price per purchase unit, Rupiah. */
  price: number;
  /** Purchase units bought on the opening day. */
  opening: number;
  supplier: string;
  /** Allowed to run low near the end, so the dashboard shows a low-stock list. */
  runsLow?: boolean;
}

const RAW_INGREDIENTS = {
  arabika: { sku: 'BB-KOPI-ARB', name: 'Biji Kopi Arabika Gayo', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 1000, price: 240_000, opening: 4, supplier: 'Roastery mitra' },
  robusta: { sku: 'BB-KOPI-ROB', name: 'Biji Kopi Robusta Temanggung', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 800, price: 135_000, opening: 4, supplier: 'Roastery mitra' },
  susu: { sku: 'BB-SUSU', name: 'Susu Segar Full Cream', baseUnit: 'ml', purchaseUnit: 'liter', conversion: 1000, minStock: 8000, price: 22_000, opening: 40, supplier: 'Distributor susu' },
  oat: { sku: 'BB-SUSU-OAT', name: 'Susu Oat Barista', baseUnit: 'ml', purchaseUnit: 'liter', conversion: 1000, minStock: 2500, price: 48_000, opening: 6, supplier: 'Distributor susu', runsLow: true },
  skm: { sku: 'BB-SKM', name: 'Susu Kental Manis', baseUnit: 'g', purchaseUnit: 'kaleng', conversion: 370, minStock: 740, price: 13_500, opening: 10, supplier: 'Grosir bahan kering' },
  gulaAren: { sku: 'BB-GULA-AREN', name: 'Gula Aren Blok', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 1000, price: 45_000, opening: 4, supplier: 'Grosir bahan kering' },
  gula: { sku: 'BB-GULA', name: 'Gula Pasir', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 1000, price: 17_500, opening: 5, supplier: 'Grosir bahan kering' },
  es: { sku: 'BB-ES', name: 'Es Batu Kristal', baseUnit: 'g', purchaseUnit: 'karung 10 kg', conversion: 10_000, minStock: 10_000, price: 15_000, opening: 5, supplier: 'Pabrik es' },
  air: { sku: 'BB-AIR', name: 'Air Mineral Galon', baseUnit: 'ml', purchaseUnit: 'galon', conversion: 19_000, minStock: 19_000, price: 22_000, opening: 4, supplier: 'Depot air' },
  matcha: { sku: 'BB-MATCHA', name: 'Bubuk Matcha Uji', baseUnit: 'g', purchaseUnit: 'pack 500 g', conversion: 500, minStock: 250, price: 175_000, opening: 1, supplier: 'Grosir bahan kering', runsLow: true },
  cokelat: { sku: 'BB-COKELAT', name: 'Bubuk Cokelat Premium', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 500, price: 120_000, opening: 2, supplier: 'Grosir bahan kering' },
  teh: { sku: 'BB-TEH', name: 'Teh Hitam Tubruk', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 200, price: 80_000, opening: 1, supplier: 'Grosir bahan kering' },
  lemon: { sku: 'BB-LEMON', name: 'Lemon Lokal', baseUnit: 'pcs', purchaseUnit: 'pcs', conversion: 1, minStock: 10, price: 3_000, opening: 30, supplier: 'Pasar pagi' },
  jeruk: { sku: 'BB-JERUK', name: 'Jeruk Peras Medan', baseUnit: 'pcs', purchaseUnit: 'kg', conversion: 6, minStock: 15, price: 25_000, opening: 8, supplier: 'Pasar pagi' },
  sirupVanila: { sku: 'BB-SIRUP-VANILA', name: 'Sirup Vanila', baseUnit: 'ml', purchaseUnit: 'botol 750 ml', conversion: 750, minStock: 375, price: 95_000, opening: 2, supplier: 'Grosir bahan kering' },
  sirupHazelnut: { sku: 'BB-SIRUP-HAZELNUT', name: 'Sirup Hazelnut', baseUnit: 'ml', purchaseUnit: 'botol 750 ml', conversion: 750, minStock: 375, price: 95_000, opening: 2, supplier: 'Grosir bahan kering' },
  sirupKaramel: { sku: 'BB-SIRUP-KARAMEL', name: 'Sirup Karamel', baseUnit: 'ml', purchaseUnit: 'botol 750 ml', conversion: 750, minStock: 375, price: 95_000, opening: 2, supplier: 'Grosir bahan kering' },
  krim: { sku: 'BB-KRIM', name: 'Whipping Cream', baseUnit: 'ml', purchaseUnit: 'liter', conversion: 1000, minStock: 500, price: 65_000, opening: 3, supplier: 'Distributor susu' },
  redVelvet: { sku: 'BB-REDVELVET', name: 'Bubuk Red Velvet', baseUnit: 'g', purchaseUnit: 'pack 1 kg', conversion: 1000, minStock: 300, price: 110_000, opening: 1, supplier: 'Grosir bahan kering' },
  beras: { sku: 'BB-BERAS', name: 'Beras Pandan Wangi', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 5000, price: 15_000, opening: 20, supplier: 'Pasar pagi' },
  mie: { sku: 'BB-MIE', name: 'Mie Telur Kering', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 1000, price: 32_000, opening: 3, supplier: 'Grosir bahan kering' },
  ayam: { sku: 'BB-AYAM', name: 'Ayam Fillet Paha', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 3000, price: 55_000, opening: 10, supplier: 'Pemasok ayam' },
  telur: { sku: 'BB-TELUR', name: 'Telur Ayam', baseUnit: 'pcs', purchaseUnit: 'kg', conversion: 16, minStock: 30, price: 29_000, opening: 6, supplier: 'Pasar pagi' },
  bawang: { sku: 'BB-BAWANG', name: 'Bawang Merah', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 800, price: 40_000, opening: 3, supplier: 'Pasar pagi' },
  cabai: { sku: 'BB-CABAI', name: 'Cabai Rawit', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 400, price: 60_000, opening: 2, supplier: 'Pasar pagi' },
  minyak: { sku: 'BB-MINYAK', name: 'Minyak Goreng', baseUnit: 'ml', purchaseUnit: 'jeriken 5 L', conversion: 5000, minStock: 4000, price: 90_000, opening: 4, supplier: 'Grosir bahan kering' },
  kecap: { sku: 'BB-KECAP', name: 'Kecap Manis', baseUnit: 'ml', purchaseUnit: 'botol 600 ml', conversion: 600, minStock: 600, price: 21_000, opening: 6, supplier: 'Grosir bahan kering' },
  kentang: { sku: 'BB-KENTANG', name: 'Kentang Beku Shoestring', baseUnit: 'g', purchaseUnit: 'pack 2,5 kg', conversion: 2500, minStock: 1500, price: 85_000, opening: 3, supplier: 'Distributor frozen food' },
  pisang: { sku: 'BB-PISANG', name: 'Pisang Kepok', baseUnit: 'pcs', purchaseUnit: 'sisir', conversion: 12, minStock: 12, price: 25_000, opening: 4, supplier: 'Pasar pagi' },
  keju: { sku: 'BB-KEJU', name: 'Keju Cheddar', baseUnit: 'g', purchaseUnit: 'blok 2 kg', conversion: 2000, minStock: 700, price: 180_000, opening: 1, supplier: 'Distributor frozen food', runsLow: true },
  roti: { sku: 'BB-ROTI', name: 'Roti Tawar Tebal', baseUnit: 'pcs', purchaseUnit: 'pack', conversion: 12, minStock: 12, price: 28_000, opening: 4, supplier: 'Toko roti mitra' },
  meses: { sku: 'BB-MESES', name: 'Meses Cokelat', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 200, price: 60_000, opening: 1, supplier: 'Grosir bahan kering' },
  tahu: { sku: 'BB-TAHU', name: 'Tahu Putih', baseUnit: 'pcs', purchaseUnit: 'pack isi 10', conversion: 10, minStock: 20, price: 15_000, opening: 6, supplier: 'Pasar pagi' },
  tepung: { sku: 'BB-TEPUNG', name: 'Tepung Bumbu Serbaguna', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 1000, price: 25_000, opening: 4, supplier: 'Grosir bahan kering' },
  croissant: { sku: 'BB-CROISSANT', name: 'Croissant Butter (beku)', baseUnit: 'pcs', purchaseUnit: 'box isi 24', conversion: 24, minStock: 12, price: 216_000, opening: 3, supplier: 'Toko roti mitra' },
  bananaBread: { sku: 'BB-BANANABREAD', name: 'Banana Bread (potong)', baseUnit: 'pcs', purchaseUnit: 'loyang isi 10', conversion: 10, minStock: 5, price: 90_000, opening: 2, supplier: 'Toko roti mitra' },
  sayur: { sku: 'BB-SAYUR', name: 'Sayur Pelengkap (timun & selada)', baseUnit: 'g', purchaseUnit: 'kg', conversion: 1000, minStock: 1000, price: 20_000, opening: 4, supplier: 'Pasar pagi' },
} satisfies Record<string, RawIngredientDef>;

type RawKey = keyof typeof RAW_INGREDIENTS;

interface SubRecipeDef {
  sku: string;
  name: string;
  baseUnit: string;
  minStock: number;
  yieldQty: number;
  lines: Array<[RawKey, number]>;
}

const SUB_RECIPES = {
  sirupAren: { sku: 'SR-SIRUP-AREN', name: 'Sirup Gula Aren', baseUnit: 'ml', minStock: 800, yieldQty: 1000, lines: [['gulaAren', 600], ['air', 450], ['gula', 100]] },
  coldBrew: { sku: 'SR-COLDBREW', name: 'Konsentrat Cold Brew', baseUnit: 'ml', minStock: 500, yieldQty: 1000, lines: [['arabika', 120], ['air', 1100]] },
  sambalMatah: { sku: 'SR-SAMBAL-MATAH', name: 'Sambal Matah', baseUnit: 'g', minStock: 200, yieldQty: 500, lines: [['bawang', 200], ['cabai', 100], ['minyak', 150]] },
} satisfies Record<string, SubRecipeDef>;

type SubKey = keyof typeof SUB_RECIPES;
type IngKey = RawKey | SubKey;

const CATEGORIES = [
  { key: 'kopi', name: 'Kopi' },
  { key: 'nonKopi', name: 'Non-Kopi' },
  { key: 'makanan', name: 'Makanan' },
  { key: 'camilan', name: 'Camilan' },
  { key: 'pastry', name: 'Pastry' },
  { key: 'paket', name: 'Paket Hemat' },
] as const;

type CategoryKey = (typeof CATEGORIES)[number]['key'];

type Ids = Record<IngKey, string>;
type GroupBuilder = (ids: Ids) => VariantGroupInput;

const pilihanSusu: GroupBuilder = (ids) => ({
  name: 'Milk',
  isRequired: true,
  sortOrder: 5,
  variants: [
    { name: 'Dairy milk', isDefault: true, sortOrder: 1 },
    {
      name: 'Oat milk',
      priceDeltaRp: 8000,
      sortOrder: 2,
      rules: [{ ruleType: 'REPLACE', targetRoleTag: 'milk', replacementIngredientId: ids.oat }],
    },
  ],
});

function toppingMinuman(bean: 'arabika' | 'robusta'): GroupBuilder {
  return (ids) => ({
    name: 'Topping',
    isRequired: false,
    isMultiSelect: true,
    sortOrder: 6,
    variants: [
      { name: 'Extra shot', priceDeltaRp: 6000, sortOrder: 1, rules: [{ ruleType: 'ADD', ingredientId: ids[bean], qty: 18 }] },
      { name: 'Whipped cream', priceDeltaRp: 5000, sortOrder: 2, rules: [{ ruleType: 'ADD', ingredientId: ids.krim, qty: 30 }] },
    ],
  });
}

const sirup: GroupBuilder = (ids) => ({
  name: 'Syrup',
  isRequired: false,
  isMultiSelect: true,
  sortOrder: 7,
  variants: [
    { name: 'Vanilla syrup', priceDeltaRp: 5000, sortOrder: 1, rules: [{ ruleType: 'ADD', ingredientId: ids.sirupVanila, qty: 15 }] },
    { name: 'Hazelnut syrup', priceDeltaRp: 5000, sortOrder: 2, rules: [{ ruleType: 'ADD', ingredientId: ids.sirupHazelnut, qty: 15 }] },
    { name: 'Caramel syrup', priceDeltaRp: 5000, sortOrder: 3, rules: [{ ruleType: 'ADD', ingredientId: ids.sirupKaramel, qty: 15 }] },
  ],
});

/** Milk, Topping and Syrup: the hand-made groups that follow the standard ones on a full drink. */
function milkToppingSyrup(bean: 'arabika' | 'robusta'): GroupBuilder[] {
  return [pilihanSusu, toppingMinuman(bean), sirup];
}

/**
 * Temperature, Size, Ice level and Sugar level of a drink, made by the same generator as the
 * menu form: the base recipe is the Regular, Iced, normal ice, normal sugar drink, and each size
 * lists the amounts that change.
 */
interface SeedStandardGroups {
  temperature?: boolean;
  iceLevel?: boolean;
  sugarLevel?: boolean;
  sizes?: Array<{ key: StandardSizeKey; priceDeltaRp: number; amounts: Partial<Record<IngKey, number>> }>;
}

const ALL_LEVELS = { temperature: true, iceLevel: true, sugarLevel: true } as const;

const levelPedas: GroupBuilder = () => ({
  name: 'Spice level',
  isRequired: true,
  sortOrder: 1,
  variants: [
    { name: 'Not spicy', sortOrder: 1, rules: [{ ruleType: 'REMOVE', targetRoleTag: 'chili' }] },
    { name: 'Medium', isDefault: true, sortOrder: 2 },
    { name: 'Spicy', sortOrder: 3, rules: [{ ruleType: 'SCALE', targetRoleTag: 'chili', scaleFactor: 2 }] },
  ],
});

const levelGeprek: GroupBuilder = () => ({
  name: 'Spice level',
  isRequired: true,
  sortOrder: 1,
  variants: [
    { name: 'Level 1', sortOrder: 1, rules: [{ ruleType: 'SCALE', targetRoleTag: 'chili', scaleFactor: 0.5 }] },
    { name: 'Level 3', isDefault: true, sortOrder: 2 },
    { name: 'Level 5', priceDeltaRp: 2000, sortOrder: 3, rules: [{ ruleType: 'SCALE', targetRoleTag: 'chili', scaleFactor: 2 }] },
  ],
});

function toppingMakanan(withEgg: boolean): GroupBuilder {
  return (ids) => ({
    name: 'Add-ons',
    isRequired: false,
    isMultiSelect: true,
    sortOrder: 2,
    variants: [
      ...(withEgg
        ? [{ name: 'Fried egg', priceDeltaRp: 5000, sortOrder: 1, rules: [{ ruleType: 'ADD' as const, ingredientId: ids.telur, qty: 1 }] }]
        : []),
      { name: 'Grated cheese', priceDeltaRp: 6000, sortOrder: 2, rules: [{ ruleType: 'ADD', ingredientId: ids.keju, qty: 25 }] },
    ],
  });
}

const bumbuKentang: GroupBuilder = (ids) => ({
  name: 'Seasoning',
  isRequired: true,
  sortOrder: 1,
  variants: [
    { name: 'Original', isDefault: true, sortOrder: 1 },
    { name: 'Balado', priceDeltaRp: 2000, sortOrder: 2, rules: [{ ruleType: 'ADD', ingredientId: ids.cabai, qty: 5 }] },
    { name: 'Cheese', priceDeltaRp: 4000, sortOrder: 3, rules: [{ ruleType: 'ADD', ingredientId: ids.keju, qty: 20 }] },
  ],
});

const shotEspresso: GroupBuilder = () => ({
  name: 'Shot',
  isRequired: true,
  sortOrder: 1,
  variants: [
    { name: 'Single', isDefault: true, sortOrder: 1 },
    { name: 'Double', priceDeltaRp: 6000, sortOrder: 2, rules: [{ ruleType: 'SCALE', targetRoleTag: 'coffee', scaleFactor: 2 }] },
  ],
});

type Slot = 'pagi' | 'siang' | 'sore' | 'malam';

interface ProductDef {
  key: string;
  sku: string;
  name: string;
  category: CategoryKey;
  station: 'BAR' | 'KITCHEN' | 'NONE';
  priceRp: number;
  description: string;
  /** Relative popularity inside its category. */
  popularity: number;
  recipe?: Array<[IngKey, number, string?]>;
  /** Temperature, Size, Ice level and Sugar level; they come before `groups`. */
  standard?: SeedStandardGroups;
  groups?: GroupBuilder[];
  combo?: Array<{ product: string; allowVariantSelection: boolean }>;
  /** Only ordered in these slots (combos). */
  slots?: Slot[];
}

/**
 * Menu labels of a fresh demo, so both label chips show on the cashier screen: the two best
 * sellers of the bar and of the kitchen, and one new menu from each.
 */
const DEMO_HIGHLIGHTS: Record<string, ProductHighlight> = {
  'es-kopi-susu-gula-aren': 'BEST_SELLER',
  'caffe-latte': 'BEST_SELLER',
  'nasi-goreng-kampung': 'BEST_SELLER',
  'ayam-geprek': 'BEST_SELLER',
  'red-velvet-latte': 'NEW_MENU',
  'nasi-ayam-sambal-matah': 'NEW_MENU',
};

const PRODUCTS: ProductDef[] = [
  // Kopi
  { key: 'es-kopi-susu-gula-aren', sku: 'KP-001', name: 'Es Kopi Susu Gula Aren', category: 'kopi', station: 'BAR', priceRp: 25_000, popularity: 16, description: 'Signature Rindang: espresso robusta, susu segar, sirup gula aren buatan sendiri.', recipe: [['robusta', 18, 'coffee'], ['susu', 150, 'milk'], ['sirupAren', 30, 'sweet'], ['es', 150, 'ice']], standard: { iceLevel: true, sugarLevel: true, sizes: [{ key: 'LARGE', priceDeltaRp: 6000, amounts: { susu: 210, sirupAren: 42, es: 200 } }, { key: 'JUMBO', priceDeltaRp: 10_000, amounts: { robusta: 27, susu: 270, sirupAren: 54, es: 250 } }] }, groups: milkToppingSyrup('robusta') },
  { key: 'americano', sku: 'KP-002', name: 'Americano', category: 'kopi', station: 'BAR', priceRp: 22_000, popularity: 6, description: 'Double shot arabika Gayo dengan air, bersih dan ringan.', recipe: [['arabika', 18, 'coffee'], ['air', 180, 'water'], ['es', 150, 'ice']], standard: { temperature: true, sizes: [{ key: 'LARGE', priceDeltaRp: 6000, amounts: { arabika: 25, air: 250, es: 200 } }] }, groups: [toppingMinuman('arabika')] },
  { key: 'caffe-latte', sku: 'KP-003', name: 'Caffe Latte', category: 'kopi', station: 'BAR', priceRp: 30_000, popularity: 8, description: 'Espresso arabika dengan susu segar yang lembut.', recipe: [['arabika', 18, 'coffee'], ['susu', 200, 'milk'], ['gula', 10, 'sweet'], ['es', 150, 'ice']], standard: { ...ALL_LEVELS, sizes: [{ key: 'LARGE', priceDeltaRp: 6000, amounts: { arabika: 25, susu: 280, gula: 14, es: 200 } }, { key: 'JUMBO', priceDeltaRp: 10_000, amounts: { arabika: 36, susu: 360, gula: 18, es: 250 } }] }, groups: milkToppingSyrup('arabika') },
  { key: 'cappuccino', sku: 'KP-004', name: 'Cappuccino', category: 'kopi', station: 'BAR', priceRp: 28_000, popularity: 6, description: 'Espresso, susu, dan foam tebal dengan latte art.', recipe: [['arabika', 18, 'coffee'], ['susu', 150, 'milk'], ['es', 150, 'ice']], standard: { temperature: true }, groups: milkToppingSyrup('arabika') },
  { key: 'espresso', sku: 'KP-005', name: 'Espresso', category: 'kopi', station: 'BAR', priceRp: 18_000, popularity: 3, description: 'Shot arabika Gayo, notes cokelat dan rempah.', recipe: [['arabika', 18, 'coffee']], groups: [shotEspresso] },
  { key: 'mocha', sku: 'KP-006', name: 'Mocha', category: 'kopi', station: 'BAR', priceRp: 32_000, popularity: 4, description: 'Perpaduan espresso, cokelat premium, dan susu.', recipe: [['arabika', 18, 'coffee'], ['cokelat', 20], ['susu', 180, 'milk'], ['es', 150, 'ice']], standard: { temperature: true }, groups: [pilihanSusu] },
  { key: 'cold-brew', sku: 'KP-007', name: 'Cold Brew', category: 'kopi', station: 'BAR', priceRp: 27_000, popularity: 4, description: 'Diseduh dingin 18 jam, rasa halus dengan keasaman rendah.', recipe: [['coldBrew', 150, 'coffee'], ['es', 150, 'ice'], ['air', 50, 'water']] },
  { key: 'kopi-tubruk', sku: 'KP-008', name: 'Kopi Tubruk', category: 'kopi', station: 'BAR', priceRp: 15_000, popularity: 3, description: 'Kopi robusta tubruk ala rumahan, disajikan panas.', recipe: [['robusta', 15, 'coffee'], ['gula', 15, 'sweet'], ['air', 200, 'water']], standard: { sugarLevel: true } },
  // Non-Kopi
  { key: 'matcha-latte', sku: 'NK-001', name: 'Matcha Latte', category: 'nonKopi', station: 'BAR', priceRp: 32_000, popularity: 6, description: 'Matcha Uji dengan susu segar, manis pas.', recipe: [['matcha', 6], ['susu', 200, 'milk'], ['gula', 10, 'sweet'], ['es', 150, 'ice']], standard: { ...ALL_LEVELS, sizes: [{ key: 'LARGE', priceDeltaRp: 6000, amounts: { matcha: 8, susu: 280, gula: 14, es: 200 } }, { key: 'JUMBO', priceDeltaRp: 10_000, amounts: { matcha: 11, susu: 360, gula: 18, es: 250 } }] }, groups: milkToppingSyrup('arabika') },
  { key: 'cokelat-rindang', sku: 'NK-002', name: 'Cokelat Rindang', category: 'nonKopi', station: 'BAR', priceRp: 28_000, popularity: 5, description: 'Cokelat pekat dengan susu, favorit yang tidak minum kopi.', recipe: [['cokelat', 30], ['susu', 200, 'milk'], ['gula', 10, 'sweet'], ['es', 150, 'ice']], standard: { temperature: true, sugarLevel: true } },
  { key: 'es-lemon-tea', sku: 'NK-003', name: 'Es Lemon Tea', category: 'nonKopi', station: 'BAR', priceRp: 18_000, popularity: 7, description: 'Teh hitam seduh dengan perasan lemon segar.', recipe: [['teh', 5], ['lemon', 0.5], ['gula', 20, 'sweet'], ['es', 150, 'ice'], ['air', 200, 'water']], standard: { sugarLevel: true } },
  { key: 'teh-tarik', sku: 'NK-004', name: 'Teh Tarik', category: 'nonKopi', station: 'BAR', priceRp: 20_000, popularity: 4, description: 'Teh hitam dan susu kental manis, ditarik sampai berbusa.', recipe: [['teh', 8], ['skm', 40, 'sweet'], ['air', 200, 'water'], ['es', 150, 'ice']], standard: { temperature: true, sugarLevel: true } },
  { key: 'red-velvet-latte', sku: 'NK-005', name: 'Red Velvet Latte', category: 'nonKopi', station: 'BAR', priceRp: 30_000, popularity: 3, description: 'Red velvet creamy dengan susu segar.', recipe: [['redVelvet', 30], ['susu', 200, 'milk'], ['es', 150, 'ice']], standard: { temperature: true }, groups: [pilihanSusu] },
  { key: 'es-jeruk-peras', sku: 'NK-006', name: 'Es Jeruk Peras', category: 'nonKopi', station: 'BAR', priceRp: 20_000, popularity: 3, description: 'Jeruk Medan diperas langsung, tanpa sirup.', recipe: [['jeruk', 3], ['gula', 15, 'sweet'], ['es', 120, 'ice']], standard: { sugarLevel: true } },
  // Makanan
  { key: 'nasi-goreng-kampung', sku: 'MK-001', name: 'Nasi Goreng Kampung', category: 'makanan', station: 'KITCHEN', priceRp: 35_000, popularity: 9, description: 'Nasi goreng bumbu bawang merah, telur, kerupuk, dan acar.', recipe: [['beras', 150], ['telur', 1], ['bawang', 15], ['cabai', 5, 'chili'], ['kecap', 15], ['minyak', 20], ['sayur', 30]], groups: [levelPedas, toppingMakanan(true)] },
  { key: 'ayam-geprek', sku: 'MK-002', name: 'Ayam Geprek', category: 'makanan', station: 'KITCHEN', priceRp: 32_000, popularity: 7, description: 'Ayam goreng tepung digeprek sambal bawang, dengan nasi hangat.', recipe: [['ayam', 150], ['tepung', 40], ['minyak', 60], ['cabai', 20, 'chili'], ['bawang', 10], ['beras', 150]], groups: [levelGeprek, toppingMakanan(false)] },
  { key: 'nasi-ayam-sambal-matah', sku: 'MK-003', name: 'Nasi Ayam Sambal Matah', category: 'makanan', station: 'KITCHEN', priceRp: 38_000, popularity: 6, description: 'Ayam panggang dengan sambal matah segar buatan dapur.', recipe: [['beras', 150], ['ayam', 150], ['minyak', 30], ['sambalMatah', 40], ['sayur', 30]] },
  { key: 'mie-goreng-jawa', sku: 'MK-004', name: 'Mie Goreng Jawa', category: 'makanan', station: 'KITCHEN', priceRp: 33_000, popularity: 5, description: 'Mie telur dimasak kecap dan bumbu jawa, dengan sayur.', recipe: [['mie', 100], ['telur', 1], ['bawang', 15], ['cabai', 5, 'chili'], ['kecap', 20], ['minyak', 20], ['sayur', 30]], groups: [levelPedas, toppingMakanan(true)] },
  // Camilan
  { key: 'kentang-goreng', sku: 'CM-001', name: 'Kentang Goreng', category: 'camilan', station: 'KITCHEN', priceRp: 22_000, popularity: 6, description: 'Kentang shoestring renyah, pilih bumbunya.', recipe: [['kentang', 150], ['minyak', 30]], groups: [bumbuKentang] },
  { key: 'pisang-goreng-keju', sku: 'CM-002', name: 'Pisang Goreng Keju', category: 'camilan', station: 'KITCHEN', priceRp: 22_000, popularity: 4, description: 'Pisang kepok goreng dengan keju parut dan susu kental manis.', recipe: [['pisang', 2], ['tepung', 40], ['minyak', 30], ['keju', 20], ['skm', 20]] },
  { key: 'roti-bakar-cokelat-keju', sku: 'CM-003', name: 'Roti Bakar Cokelat Keju', category: 'camilan', station: 'KITCHEN', priceRp: 24_000, popularity: 4, description: 'Roti tebal dibakar, isi meses cokelat dan keju.', recipe: [['roti', 2], ['meses', 20], ['keju', 20], ['skm', 20]] },
  { key: 'tahu-crispy-cabe-garam', sku: 'CM-004', name: 'Tahu Crispy Cabe Garam', category: 'camilan', station: 'KITCHEN', priceRp: 20_000, popularity: 3, description: 'Tahu goreng renyah ditumis cabai, bawang, dan garam.', recipe: [['tahu', 4], ['tepung', 30], ['minyak', 30], ['cabai', 5, 'chili'], ['bawang', 10]] },
  // Pastry
  { key: 'croissant-butter', sku: 'PS-001', name: 'Croissant Butter', category: 'pastry', station: 'NONE', priceRp: 24_000, popularity: 5, description: 'Croissant butter berlapis, dipanggang setiap pagi.', recipe: [['croissant', 1]] },
  { key: 'banana-bread', sku: 'PS-002', name: 'Banana Bread', category: 'pastry', station: 'NONE', priceRp: 22_000, popularity: 3, description: 'Banana bread lembut dengan potongan pisang dan kenari.', recipe: [['bananaBread', 1]] },
  // Paket
  { key: 'paket-sarapan', sku: 'PK-001', name: 'Paket Sarapan', category: 'paket', station: 'NONE', priceRp: 42_000, popularity: 6, description: 'Es Kopi Susu Gula Aren + Croissant Butter. Hemat Rp7.000.', combo: [{ product: 'es-kopi-susu-gula-aren', allowVariantSelection: true }, { product: 'croissant-butter', allowVariantSelection: false }], slots: ['pagi'] },
  { key: 'paket-makan-siang', sku: 'PK-002', name: 'Paket Makan Siang', category: 'paket', station: 'NONE', priceRp: 45_000, popularity: 6, description: 'Nasi Goreng Kampung + Es Lemon Tea. Hemat Rp8.000.', combo: [{ product: 'nasi-goreng-kampung', allowVariantSelection: true }, { product: 'es-lemon-tea', allowVariantSelection: true }], slots: ['siang'] },
];

const SLOT_CATEGORY_WEIGHTS: Record<Slot, Record<CategoryKey, number>> = {
  pagi: { kopi: 45, nonKopi: 10, makanan: 10, camilan: 7, pastry: 16, paket: 12 },
  siang: { kopi: 24, nonKopi: 18, makanan: 36, camilan: 8, pastry: 4, paket: 10 },
  sore: { kopi: 36, nonKopi: 24, makanan: 8, camilan: 22, pastry: 10, paket: 0 },
  malam: { kopi: 22, nonKopi: 24, makanan: 32, camilan: 20, pastry: 2, paket: 0 },
};

/** Orders per hour, WIB 07:00-21:59. */
const HOURLY_WEIGHTS: Array<[number, number]> = [
  [7, 4], [8, 8], [9, 7], [10, 5], [11, 6], [12, 10], [13, 9], [14, 5],
  [15, 6], [16, 7], [17, 6], [18, 7], [19, 8], [20, 6], [21, 3],
];

const CUSTOMER_NAMES = [
  'Andi', 'Putri', 'Rizky', 'Nadia', 'Fajar', 'Ayu', 'Dimas', 'Intan', 'Yoga', 'Salsa',
  'Bayu', 'Citra', 'Gilang', 'Maya', 'Hendra', 'Tiara', 'Reza', 'Laras', 'Arif', 'Wulan',
  'Kevin', 'Anisa', 'Farhan', 'Bella', 'Galih', 'Rina', 'Ilham', 'Sekar',
];

const ITEM_NOTES = ['Es sedikit', 'Dipisah sambalnya', 'Jangan terlalu manis', 'Tanpa acar', 'Panas sekali'];

const SHIFT_PAGI = { open: 7 * 60, close: 15 * 60 };
const SHIFT_SORE = { open: 15 * 60, close: 22 * 60 };
const OPENING_CASH_RP = 500_000;

function slotOf(minuteOfDay: number): Slot {
  if (minuteOfDay < 11 * 60) return 'pagi';
  if (minuteOfDay < 15 * 60) return 'siang';
  if (minuteOfDay < 18 * 60) return 'sore';
  return 'malam';
}

// ---------------------------------------------------------------------------
// Seeder
// ---------------------------------------------------------------------------

interface SeededProduct {
  def: ProductDef;
  record: CatalogProductRecord;
}

class DemoSeeder {
  private readonly rng: Rng;
  private readonly clock: DemoClock;
  private readonly ing = {} as Ids;
  private readonly ingByIdIsSub = new Map<string, boolean>();
  private readonly products = new Map<string, SeededProduct>();
  private readonly staff = {} as Record<(typeof DEMO_STAFF)[number]['key'], string>;
  private tableIds: string[] = [];
  /** Estimated daily use per ingredient (base units), learnt from the simulation. */
  private readonly dailyUse = new Map<string, number>();
  private stockAfterMorning = new Map<string, number>();
  private result: DemoSeedResult = {
    ordersCreated: 0,
    ordersSkipped: 0,
    refunds: 0,
    shiftsClosed: 0,
    openShiftId: null,
    lowStockIngredients: [],
    staff: [],
  };
  private firstErrors: string[] = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly opts: Required<DemoSeedOptions>,
  ) {
    this.rng = mulberry32(opts.randomSeed);
    this.clock = new DemoClock(db);
  }

  run(): DemoSeedResult {
    const { nowMs, historyDays } = this.opts;
    const todaySlug = wibDateSlug(nowMs);
    const firstDaySlug = addDaysToSlug(todaySlug, -historyDays);
    const setupSlug = addDaysToSlug(firstDaySlug, -1);

    withTransaction(this.db, () => {
      this.clock.at(wibMs(setupSlug, 10 * 60), () => this.setupMasterData(todaySlug));
      this.clock.at(wibMs(setupSlug, 16 * 60), () => this.openingStock());
    });

    for (let d = 0; d <= historyDays; d += 1) {
      const slug = addDaysToSlug(firstDaySlug, d);
      const isToday = slug === todaySlug;
      const isFinalStretch = historyDays - d < 4;
      withTransaction(this.db, () => this.simulateDay(slug, d, isToday, isFinalStretch));
    }

    withTransaction(this.db, () => this.finishLowStock(todaySlug));
    if (this.firstErrors.length > 0) {
      console.warn(`[demo-seed] ${this.result.ordersSkipped} pesanan dilewati. Contoh:`, this.firstErrors);
    }
    return this.result;
  }

  // ----- master data ---------------------------------------------------------

  private setupMasterData(todaySlug: string): void {
    const { db } = this;
    const outletId = this.opts.outletId;

    updateOutletProfile(db, outletId, { ...DEMO_OUTLET_PROFILE });
    updateDeliveryChannels(db, outletId, [
      { channelCode: 'GOFOOD', displayName: 'GoFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20 },
      { channelCode: 'GRABFOOD', displayName: 'GrabFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20 },
      { channelCode: 'SHOPEEFOOD', displayName: 'ShopeeFood', isActive: true, defaultMarkupPct: 15, commissionPct: 15 },
    ]);

    for (const s of DEMO_STAFF) {
      const user = createStaffUser(db, outletId, {
        name: s.name,
        email: s.email,
        password: s.password,
        role: s.role,
        pin: s.pin,
      });
      this.staff[s.key] = user.id;
      this.result.staff.push({ name: s.name, role: s.role, email: s.email, password: s.password, pin: s.pin });
    }

    for (let i = 1; i <= 8; i += 1) {
      const t = createTable(db, outletId, {
        area: 'Indoor',
        code: `A${pad2(i)}`,
        label: `Meja ${i}`,
        capacity: i <= 4 ? 2 : 4,
      });
      this.tableIds.push(t.id);
    }
    for (let i = 1; i <= 4; i += 1) {
      const t = createTable(db, outletId, {
        area: 'Teras',
        code: `T${pad2(i)}`,
        label: `Teras ${i}`,
        capacity: 4,
      });
      this.tableIds.push(t.id);
    }

    createCoupon(db, outletId, {
      code: 'HEMAT10',
      name: 'Diskon 10% min. belanja Rp50.000',
      discountType: 'PERCENT',
      discountValue: 10,
      maxDiscountAmount: 15_000,
      minOrderAmount: 50_000,
      channelScope: 'BOTH',
      validFrom: addDaysToSlug(todaySlug, -30),
      validUntil: addDaysToSlug(todaySlug, 60),
    });
    createCoupon(db, outletId, {
      code: 'NGOPIPAGI',
      name: 'Potongan Rp5.000 ngopi pagi',
      discountType: 'FIXED',
      discountValue: 5_000,
      minOrderAmount: 25_000,
      channelScope: 'POS',
      quota: 500,
      validFrom: addDaysToSlug(todaySlug, -30),
      validUntil: addDaysToSlug(todaySlug, 60),
    });

    for (const [key, def] of Object.entries(RAW_INGREDIENTS) as Array<[RawKey, RawIngredientDef]>) {
      const rec = createIngredient(db, outletId, {
        name: def.name,
        sku: def.sku,
        ingredientType: 'RAW',
        baseUnit: def.baseUnit,
        purchaseUnit: def.purchaseUnit,
        purchaseConversion: def.conversion,
        minStock: def.minStock,
      });
      this.ing[key] = rec.id;
      this.ingByIdIsSub.set(rec.id, false);
      this.dailyUse.set(rec.id, (def.opening * def.conversion) / 5);
    }
    for (const [key, def] of Object.entries(SUB_RECIPES) as Array<[SubKey, SubRecipeDef]>) {
      const rec = createIngredient(db, outletId, {
        name: def.name,
        sku: def.sku,
        ingredientType: 'SUB_RECIPE',
        baseUnit: def.baseUnit,
        minStock: def.minStock,
        subRecipeYieldQty: def.yieldQty,
      });
      this.ing[key] = rec.id;
      this.ingByIdIsSub.set(rec.id, true);
      this.dailyUse.set(rec.id, def.yieldQty * 0.6);
      saveSubRecipeFormula(db, outletId, rec.id, {
        yieldQty: def.yieldQty,
        lines: def.lines.map(([k, qty]) => ({ ingredientId: this.ing[k], qty })),
      });
    }

    const categoryIds = {} as Record<CategoryKey, string>;
    CATEGORIES.forEach((c, i) => {
      categoryIds[c.key] = createCategory(db, outletId, { name: c.name, sortOrder: i + 1 }).id;
    });

    // Regular products first: combos reference them.
    const ordered = [...PRODUCTS.filter((p) => !p.combo), ...PRODUCTS.filter((p) => p.combo)];
    ordered.forEach((def) => {
      // Global order (Kopi first, Paket last), so the POS "Semua" tab stays grouped by category.
      const sortOrder = PRODUCTS.indexOf(def) + 1;
      const baseRecipe = (def.recipe ?? []).map(([k, qty, roleTag]) => ({
        ingredientId: this.ing[k],
        qty,
        roleTag: roleTag ?? null,
      }));
      const record = createProduct(db, outletId, {
        categoryId: categoryIds[def.category],
        sku: def.sku,
        name: def.name,
        description: def.description,
        imageUrl: `/demo/menu/${def.key}.webp`,
        highlight: DEMO_HIGHLIGHTS[def.key] ?? null,
        productType: def.combo ? 'COMBO' : 'REGULAR',
        station: def.station,
        priceRp: def.priceRp,
        sortOrder,
        baseRecipe,
        variantGroups: [...this.standardGroups(def, baseRecipe), ...(def.groups ?? []).map((g) => g(this.ing))],
        comboItems: def.combo?.map((c, i) => ({
          productId: this.mustProduct(c.product).record.id,
          qty: 1,
          allowVariantSelection: c.allowVariantSelection,
          sortOrder: i + 1,
        })),
      });
      this.products.set(def.key, { def, record });
    });
  }

  private mustProduct(key: string): SeededProduct {
    const p = this.products.get(key);
    if (!p) throw new Error(`Produk demo ${key} belum dibuat.`);
    return p;
  }

  // ----- stock ---------------------------------------------------------------

  private stockOf(ingredientId: string): number {
    const row = this.db
      .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
      .get(ingredientId) as { current_stock: number } | undefined;
    return row?.current_stock ?? 0;
  }

  private buy(key: RawKey, units: number, note: string): void {
    if (units <= 0) return;
    const def: RawIngredientDef = RAW_INGREDIENTS[key];
    const priceNoise = 1 + (this.rng() - 0.5) * 0.08;
    const totalCostRp = Math.round((def.price * units * priceNoise) / 100) * 100;
    recordStockIn(this.db, this.opts.outletId, this.opts.ownerId, {
      ingredientId: this.ing[key],
      purchaseQty: units,
      totalCostRp,
      note: `${note} (${def.supplier})`,
    });
  }

  private produce(key: SubKey, batches: number, note: string): void {
    if (batches <= 0) return;
    const def: SubRecipeDef = SUB_RECIPES[key];
    const theoretical = def.yieldQty * batches;
    const actual = Math.round(theoretical * (0.96 + this.rng() * 0.04));
    // Make sure the components are there first.
    for (const [rawKey, qty] of def.lines) {
      const need = qty * batches;
      const have = this.stockOf(this.ing[rawKey]);
      if (have < need) {
        const raw: RawIngredientDef = RAW_INGREDIENTS[rawKey];
        this.buy(rawKey, Math.ceil((need - have) / raw.conversion) + 1, 'Belanja tambahan untuk produksi');
      }
    }
    produceBatch(this.db, this.opts.outletId, this.staff.barista, {
      subRecipeId: this.ing[key],
      batchMultiplier: batches,
      actualYieldQty: actual,
      note,
    });
  }

  private openingStock(): void {
    for (const [key, def] of Object.entries(RAW_INGREDIENTS) as Array<[RawKey, RawIngredientDef]>) {
      this.buy(key, def.opening, 'Stok awal pembukaan');
    }
    this.produce('sirupAren', 3, 'Produksi awal');
    this.produce('coldBrew', 2, 'Produksi awal');
    this.produce('sambalMatah', 2, 'Produksi awal');
    this.snapshotMorningStock();
  }

  private snapshotMorningStock(): void {
    this.stockAfterMorning = new Map(
      Object.values(this.ing).map((id) => [id, this.stockOf(id)]),
    );
  }

  /** Learns yesterday's usage, then restocks and produces like a morning crew would. */
  private morningRoutine(isFinalStretch: boolean): void {
    for (const [id, morningStock] of this.stockAfterMorning) {
      const used = Math.max(0, morningStock - this.stockOf(id));
      const prev = this.dailyUse.get(id) ?? used;
      this.dailyUse.set(id, prev * 0.5 + used * 0.5);
    }

    for (const [key, def] of Object.entries(RAW_INGREDIENTS) as Array<[RawKey, RawIngredientDef]>) {
      const id = this.ing[key];
      const use = this.dailyUse.get(id) ?? 0;
      const stock = this.stockOf(id);
      const lowMode = isFinalStretch && def.runsLow === true;
      const threshold = lowMode ? use * 1.2 : Math.max(def.minStock * 1.5, use * 2.2);
      const target = lowMode ? use * 1.6 : Math.max(def.minStock * 3, use * 4.5);
      if (stock < threshold) {
        this.buy(key, Math.ceil((target - stock) / def.conversion), 'Pembelian rutin');
      }
    }

    for (const [key, def] of Object.entries(SUB_RECIPES) as Array<[SubKey, SubRecipeDef]>) {
      const id = this.ing[key];
      const use = this.dailyUse.get(id) ?? 0;
      const stock = this.stockOf(id);
      if (stock < Math.max(def.minStock * 1.5, use * 1.8)) {
        const target = Math.max(def.minStock * 2.5, use * 3);
        this.produce(key, Math.max(1, Math.ceil((target - stock) / def.yieldQty)), 'Produksi pagi');
      }
    }
    this.snapshotMorningStock();
  }

  private handleShortage(ingredientIds: string[], isFinalStretch: boolean): boolean {
    let fixed = false;
    for (const id of ingredientIds) {
      const subKey = (Object.keys(SUB_RECIPES) as SubKey[]).find((k) => this.ing[k] === id);
      if (subKey) {
        this.produce(subKey, 2, 'Produksi tambahan (stok menipis)');
        fixed = true;
        continue;
      }
      const rawKey = (Object.keys(RAW_INGREDIENTS) as RawKey[]).find((k) => this.ing[k] === id);
      if (!rawKey) continue;
      const def: RawIngredientDef = RAW_INGREDIENTS[rawKey];
      if (isFinalStretch && def.runsLow) continue; // item is "habis" for the day
      this.buy(rawKey, Math.max(1, Math.ceil((def.minStock * 2) / def.conversion)), 'Belanja darurat');
      fixed = true;
    }
    return fixed;
  }

  // ----- one day -------------------------------------------------------------

  private simulateDay(slug: string, dayIndex: number, isToday: boolean, isFinalStretch: boolean): void {
    const { nowMs, outletId } = this.opts;
    const limit = isToday ? wibMinuteOfDay(nowMs) - 1 : 24 * 60;

    if (limit > 6 * 60 + 30) {
      this.clock.at(wibMs(slug, 6 * 60 + 30), () => this.morningRoutine(isFinalStretch));
    }

    const schedule = this.buildSchedule(slug, dayIndex);
    // Every third day one order gets voided and refunded.
    let refundDone = dayIndex % 3 !== 1;
    const refundAfterIdx = randInt(this.rng, 5, Math.max(6, schedule.length - 5));

    const shifts = [
      { ...SHIFT_PAGI, cashier: this.staff.kasirPagi },
      { ...SHIFT_SORE, cashier: this.staff.kasirSore },
    ];
    for (const shift of shifts) {
      if (shift.open >= limit) break;
      const opened = this.clock.at(wibMs(slug, shift.open), () =>
        openShift(this.db, outletId, shift.cashier, OPENING_CASH_RP),
      );

      if (this.rng() < 0.35) {
        const minute = randInt(this.rng, shift.open + 60, shift.close - 60);
        if (minute < limit) {
          const move = this.rng() < 0.25
            ? { type: 'CASH_IN' as const, amountRp: 200_000, note: 'Tambahan uang kembalian dari owner' }
            : pickOne(this.rng, [
                { type: 'CASH_OUT' as const, amountRp: 35_000, note: 'Beli es batu tambahan' },
                { type: 'CASH_OUT' as const, amountRp: 22_000, note: 'Isi ulang gas elpiji 3 kg' },
                { type: 'CASH_OUT' as const, amountRp: 40_000, note: 'Beli lemon dan jeruk di pasar' },
                { type: 'CASH_OUT' as const, amountRp: 25_000, note: 'Uang kebersihan dan parkir' },
              ]);
          this.clock.at(wibMs(slug, minute), () =>
            recordCashMovement(this.db, outletId, shift.cashier, move),
          );
        }
      }

      schedule.forEach((minute, idx) => {
        if (minute < shift.open || minute >= shift.close || minute >= limit) return;
        const orderId = this.placeOrder(slug, minute, shift.cashier, isFinalStretch);
        if (
          !refundDone &&
          orderId &&
          idx >= refundAfterIdx &&
          minute + 25 < Math.min(shift.close, limit)
        ) {
          refundDone = this.refundOrder(orderId, wibMs(slug, minute + randInt(this.rng, 8, 20)));
        }
      });

      // Today the running shift stays open so the cashier can sell right away.
      const shiftEnded = shift.close <= limit;
      const keepOpen = isToday && (!shiftEnded || shift === shifts[shifts.length - 1]);
      if (keepOpen) {
        this.result.openShiftId = opened.id;
        break;
      }
      const closeMs = wibMs(slug, shift.close + randInt(this.rng, 3, 12));
      this.clock.at(closeMs, () => this.closeShiftWithVariance(opened.id, shift.cashier));
      this.db.prepare('UPDATE shifts SET closed_at = ? WHERE id = ?').run(sqliteTs(closeMs), opened.id);
      this.result.shiftsClosed += 1;
    }

    if (isToday) {
      if (!this.result.openShiftId) {
        // Seeded before opening time: open a shift now so the POS is usable.
        const opened = this.clock.at(nowMs - 5 * MINUTE_MS, () =>
          openShift(this.db, outletId, this.staff.kasirPagi, OPENING_CASH_RP),
        );
        this.result.openShiftId = opened.id;
      }
      this.clock.at(nowMs - 4 * MINUTE_MS, () => this.holdDraftForDemo());
    } else {
      if (this.rng() < 0.5) this.clock.at(wibMs(slug, 21 * 60 + 40), () => this.recordDailyWaste());
      if (dayIndex % 7 === 6) this.clock.at(wibMs(slug, 22 * 60 + 20), () => this.stockOpname());
    }

    this.settleDay(slug, isToday);
  }

  /** One parked order, so "Pesanan ditahan" has something to show. */
  private holdDraftForDemo(): void {
    const latte = this.mustProduct('caffe-latte').record;
    const pisang = this.mustProduct('pisang-goreng-keju').record;
    const tableId = this.tableIds[this.tableIds.length - 3];
    try {
      saveHoldDraft(this.db, this.opts.outletId, this.staff.kasirPagi, {
        orderType: 'DINE_IN',
        tableId,
        notes: 'Menunggu teman datang, bayar nanti',
        items: [
          { productId: latte.id, qty: 2, variantIds: this.defaultVariantIds(latte) },
          { productId: pisang.id, qty: 1 },
        ],
      });
    } catch (err) {
      if (this.firstErrors.length < 5) this.firstErrors.push(`draft: ${String(err)}`);
    }
  }

  private standardGroups(
    def: ProductDef,
    baseRecipe: Array<{ ingredientId: string; qty: number; roleTag: string | null }>,
  ): VariantGroupInput[] {
    if (!def.standard) return [];
    const spec = {
      temperature: Boolean(def.standard.temperature),
      iceLevel: Boolean(def.standard.iceLevel),
      sugarLevel: Boolean(def.standard.sugarLevel),
      sizes:
        def.standard.sizes?.map((size) => ({
          key: size.key,
          priceDeltaRp: size.priceDeltaRp,
          amounts: Object.fromEntries(
            Object.entries(size.amounts).map(([k, qty]) => [this.ing[k as IngKey], qty as number]),
          ),
        })) ?? null,
    };
    const problem = standardGroupsProblem(spec, baseRecipe);
    if (problem) throw new Error(`${def.name}: ${problem}`);
    return buildStandardGroups(spec, baseRecipe);
  }

  private defaultVariantIds(record: CatalogProductRecord): string[] {
    return record.variantGroups
      .filter((g) => g.isRequired)
      .map((g) => (g.variants.find((v) => v.isDefault) ?? g.variants[0]).id);
  }

  private buildSchedule(slug: string, dayIndex: number): number[] {
    const weekday = wibWeekday(slug);
    const weekend = weekday === 0 || weekday === 6;
    const base = (weekend ? 64 : 46) + dayIndex * 0.6 + (weekday === 5 ? 6 : 0);
    const count = Math.max(20, Math.round(base + (this.rng() - 0.5) * 14));
    const minutes: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const hour = pickWeighted(this.rng, HOURLY_WEIGHTS.map(([h, w]) => [h, weekend && h >= 10 && h <= 16 ? w * 1.2 : w] as const));
      minutes.push(hour * 60 + randInt(this.rng, 0, 59));
    }
    return minutes.sort((a, b) => a - b);
  }

  // ----- orders --------------------------------------------------------------

  private pickVariantIds(record: CatalogProductRecord): string[] {
    const picks: Record<string, string[]> = {};
    for (const group of record.variantGroups) {
      const ids: string[] = (picks[group.id] = []);
      const variants = group.variants.filter((v) => v.isActive);
      if (variants.length === 0) continue;
      if (group.isRequired) {
        const def = variants.find((v) => v.isDefault) ?? variants[0];
        if (this.rng() < 0.72 || variants.length === 1) {
          ids.push(def.id);
        } else {
          const others = variants.filter((v) => v.id !== def.id);
          ids.push(pickOne(this.rng, others).id);
        }
      } else if (this.rng() < 0.12) {
        ids.push(pickOne(this.rng, variants).id);
      }
    }
    // A Hot drink is always No ice, as at the till.
    return Object.values(syncIceWithTemperature(record.variantGroups, {}, picks)).flat();
  }

  private buildItems(slot: Slot, maxLines: number): OrderItemInput[] {
    const lines = Math.min(maxLines, pickWeighted(this.rng, [[1, 35], [2, 40], [3, 18], [4, 7]] as const));
    const items: OrderItemInput[] = [];
    const catWeights = SLOT_CATEGORY_WEIGHTS[slot];
    for (let i = 0; i < lines; i += 1) {
      const category = pickWeighted(
        this.rng,
        (Object.entries(catWeights) as Array<[CategoryKey, number]>).filter(([, w]) => w > 0),
      );
      const candidates = [...this.products.values()].filter(
        (p) => p.def.category === category && (!p.def.slots || p.def.slots.includes(slot)),
      );
      if (candidates.length === 0) continue;
      const product = pickWeighted(
        this.rng,
        candidates.map((p) => [p, p.def.popularity] as const),
      );
      const qty = pickWeighted(this.rng, [[1, 85], [2, 13], [3, 2]] as const);
      const item: OrderItemInput = { productId: product.record.id, qty };
      if (product.def.combo) {
        item.comboSelections = product.record.comboItems
          .filter((c) => c.allowVariantSelection)
          .map((c) => {
            const child = [...this.products.values()].find((p) => p.record.id === c.productId);
            return { componentProductId: c.productId, variantIds: child ? this.pickVariantIds(child.record) : [] };
          });
      } else {
        const variantIds = this.pickVariantIds(product.record);
        if (variantIds.length > 0) item.variantIds = variantIds;
      }
      if (this.rng() < 0.06) item.notes = pickOne(this.rng, ITEM_NOTES);
      items.push(item);
    }
    return items;
  }

  private buildPayments(orderType: OrderType, channel: DeliveryChannelCode | null, totalRp: number): OrderPaymentInput[] {
    if (orderType === 'DELIVERY' && channel && channel !== 'CAFE_COURIER') {
      return [{ method: `${channel}_SETTLEMENT` as PaymentMethod, amountRp: totalRp }];
    }
    const method = pickWeighted(this.rng, [
      ['QRIS_POS', 45], ['CASH', 35], ['CARD', 12], ['TRANSFER', 3], ['SPLIT', 5],
    ] as const);
    if (method === 'SPLIT' && totalRp >= 20_000) {
      const cashPart = Math.round((totalRp * 0.5) / 1000) * 1000;
      return [
        { method: 'CASH', amountRp: cashPart, tenderRp: Math.ceil(cashPart / 10_000) * 10_000 },
        { method: 'QRIS_POS', amountRp: totalRp - cashPart },
      ];
    }
    if (method === 'CASH' || method === 'SPLIT') {
      const tender = pickWeighted(this.rng, [
        [totalRp, 15],
        [Math.ceil(totalRp / 10_000) * 10_000, 35],
        [Math.ceil(totalRp / 50_000) * 50_000, 30],
        [Math.ceil(totalRp / 100_000) * 100_000, 20],
      ] as const);
      return [{ method: 'CASH', amountRp: totalRp, tenderRp: tender }];
    }
    return [{
      method,
      amountRp: totalRp,
      referenceNo: method === 'CARD' ? `EDC-${randInt(this.rng, 100000, 999999)}` : null,
    }];
  }

  private placeOrder(slug: string, minute: number, cashierId: string, isFinalStretch: boolean): string | null {
    const slot = slotOf(minute);
    const orderType = pickWeighted(this.rng, [['DINE_IN', 50], ['TAKEAWAY', 30], ['DELIVERY', 20]] as const);
    const deliveryChannel: DeliveryChannelCode | null =
      orderType === 'DELIVERY'
        ? pickWeighted(this.rng, [['GOFOOD', 45], ['GRABFOOD', 35], ['SHOPEEFOOD', 20]] as const)
        : null;
    const items = this.buildItems(slot, orderType === 'DELIVERY' ? 3 : 4);
    if (items.length === 0) return null;

    const customerName = orderType === 'DINE_IN' ? '' : pickOne(this.rng, CUSTOMER_NAMES);
    const tableId = orderType === 'DINE_IN' ? pickOne(this.rng, this.tableIds) : null;
    const externalOrderRef =
      deliveryChannel === 'GOFOOD'
        ? `F-${randInt(this.rng, 100000000, 999999999)}`
        : deliveryChannel === 'GRABFOOD'
          ? `A-${randInt(this.rng, 10000000, 99999999)}`
          : deliveryChannel === 'SHOPEEFOOD'
            ? `SF${randInt(this.rng, 1000000, 9999999)}`
            : null;

    let couponCode: string | null = null;
    if (orderType !== 'DELIVERY') {
      if (slot === 'pagi' && this.rng() < 0.08) couponCode = 'NGOPIPAGI';
      else if (this.rng() < 0.06) couponCode = 'HEMAT10';
    }

    const base = { orderType, deliveryChannel, externalOrderRef, tableId, customerName, items };
    const at = wibMs(slug, minute);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return this.clock.at(at, () =>
          withTransaction(this.db, () => {
            const draft = saveHoldDraft(this.db, this.opts.outletId, cashierId, { ...base, couponCode });
            const paid = checkoutPosOrder(this.db, this.opts.outletId, cashierId, {
              ...base,
              couponCode,
              draftId: draft.id,
              payments: this.buildPayments(orderType, deliveryChannel, draft.totalRp),
            });
            this.result.ordersCreated += 1;
            return paid.order.id;
          }),
        );
      } catch (err) {
        if (err instanceof OrderError && err.code.startsWith('COUPON_') && couponCode) {
          couponCode = null;
          continue;
        }
        if (err instanceof OrderError && err.code === 'STOCK_DEPLETED') {
          const shortages = (err.details?.shortages ?? []) as Array<{ ingredientId: string }>;
          const fixed = this.clock.at(at, () =>
            this.handleShortage(shortages.map((s) => s.ingredientId), isFinalStretch),
          );
          if (fixed) continue;
        }
        this.result.ordersSkipped += 1;
        if (this.firstErrors.length < 5) {
          this.firstErrors.push(err instanceof OrderError ? `${err.code}: ${err.userMessage}` : String(err));
        }
        return null;
      }
    }
    this.result.ordersSkipped += 1;
    return null;
  }

  private refundOrder(orderId: string, atMs: number): boolean {
    const order = this.db
      .prepare(
        `SELECT o.order_type, p.method FROM orders o
         JOIN payments p ON p.order_id = o.id
         WHERE o.id = ? ORDER BY p.rowid LIMIT 1`,
      )
      .get(orderId) as { order_type: OrderType; method: PaymentMethod } | undefined;
    if (!order || order.order_type === 'DELIVERY') return false;
    const reason = pickOne(this.rng, [
      { reason: 'Salah input menu, pelanggan batal pesan', restock: 'RESTOCK' as const },
      { reason: 'Minuman tumpah sebelum diterima pelanggan', restock: 'WASTE' as const },
      { reason: 'Pelanggan komplain rasa, dana dikembalikan', restock: 'WASTE' as const },
      { reason: 'Pesanan terlalu lama, pelanggan batal', restock: 'RESTOCK' as const },
    ]);
    try {
      this.clock.at(atMs, () =>
        voidAndRefundOrder(this.db, this.opts.outletId, this.opts.ownerId, orderId, {
          ownerPin: this.opts.ownerPin,
          reason: reason.reason,
          restockDecision: reason.restock,
          refundMethod: order.method,
        }),
      );
      this.db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(sqliteTs(atMs), orderId);
      this.result.refunds += 1;
      return true;
    } catch (err) {
      if (this.firstErrors.length < 5) {
        this.firstErrors.push(`refund: ${err instanceof OrderError ? `${err.code}: ${err.userMessage}` : String(err)}`);
      }
      return false;
    }
  }

  private closeShiftWithVariance(shiftId: string, cashierId: string): void {
    const expected = calculateShiftExpectedCash(this.db, shiftId, this.opts.outletId).expectedCashRp;
    const variance = pickWeighted(this.rng, [[0, 70], [-2000, 8], [-5000, 5], [1000, 6], [-1000, 6], [3000, 5]] as const);
    closeShift(
      this.db,
      this.opts.outletId,
      cashierId,
      Math.max(0, expected + variance),
      variance === 0
        ? 'Kas sesuai.'
        : variance < 0
          ? 'Selisih kurang, kemungkinan salah kembalian.'
          : 'Selisih lebih, pelanggan tidak mengambil kembalian.',
    );
  }

  private recordDailyWaste(): void {
    const options: Array<{ key: IngKey; qty: number; reason: string; note: string }> = [
      { key: 'susu', qty: 1000, reason: 'Susu basi', note: 'Satu karton lewat tanggal' },
      { key: 'croissant', qty: 2, reason: 'Kedaluwarsa', note: 'Sisa display kemarin' },
      { key: 'pisang', qty: 3, reason: 'Terlalu matang', note: 'Tidak layak goreng' },
      { key: 'bananaBread', qty: 2, reason: 'Kedaluwarsa', note: 'Sisa display' },
      { key: 'beras', qty: 300, reason: 'Nasi gosong', note: 'Rice cooker tidak mati otomatis' },
      { key: 'sirupAren', qty: 150, reason: 'Tumpah', note: 'Botol jatuh saat persiapan' },
    ];
    const pick = pickOne(this.rng, options);
    const id = this.ing[pick.key];
    if (this.stockOf(id) < pick.qty * 2) return;
    recordWaste(this.db, this.opts.outletId, this.staff.dapur, {
      ingredientId: id,
      qtyBase: pick.qty,
      reason: pick.reason,
      note: pick.note,
    });
  }

  private stockOpname(): void {
    const checks: Array<{ key: RawKey; diffPct: number; note: string }> = [
      { key: 'arabika', diffPct: -0.02, note: 'Selisih timbang grinder' },
      { key: 'robusta', diffPct: -0.015, note: 'Selisih timbang grinder' },
      { key: 'susu', diffPct: -0.03, note: 'Sisa di pitcher terbuang' },
      { key: 'gula', diffPct: 0.01, note: 'Kemasan baru belum tercatat' },
      { key: 'telur', diffPct: -0.05, note: 'Pecah saat penyimpanan' },
      { key: 'minyak', diffPct: -0.02, note: 'Penyusutan pemakaian' },
    ];
    const items = checks
      .map((c) => {
        const id = this.ing[c.key];
        const system = this.stockOf(id);
        const def: RawIngredientDef = RAW_INGREDIENTS[c.key];
        const raw = system * (1 + c.diffPct);
        const physicalStock = def.baseUnit === 'pcs' ? Math.max(0, Math.floor(raw)) : Math.max(0, Math.round(raw));
        return { ingredientId: id, physicalStock, note: c.note };
      })
      .filter((i) => i.physicalStock > 0);
    if (items.length > 0) {
      recordStockOpname(this.db, this.opts.outletId, this.opts.ownerId, { items });
    }
  }

  /** Marks the day's kitchen tickets, orders, tables and print jobs as done. */
  private settleDay(slug: string, isToday: boolean): void {
    const dayStart = sqliteTs(wibMs(slug, 0));
    const liveFrom = isToday ? sqliteTs(this.opts.nowMs - 25 * MINUTE_MS) : '9999-12-31 00:00:00';
    // Rows written by DemoClock keep the format the service used; compare via datetime().
    this.db
      .prepare(
        `UPDATE kds_tickets
         SET kds_status = 'READY',
             started_at = datetime(created_at, '+2 minutes'),
             ready_at = datetime(created_at, '+' || (6 + abs(random() % 9)) || ' minutes'),
             updated_at = datetime(created_at, '+15 minutes')
         WHERE outlet_id = ? AND kds_status <> 'READY'
           AND datetime(created_at) >= ? AND datetime(created_at) < ?`,
      )
      .run(this.opts.outletId, dayStart, liveFrom);
    this.db
      .prepare(
        `UPDATE orders
         SET status = 'COMPLETED',
             completed_at = datetime(paid_at, '+' || (12 + abs(random() % 15)) || ' minutes'),
             updated_at = datetime(paid_at, '+20 minutes')
         WHERE outlet_id = ? AND status IN ('PAID', 'IN_PROGRESS', 'READY')
           AND datetime(paid_at) >= ? AND datetime(paid_at) < ?`,
      )
      .run(this.opts.outletId, dayStart, liveFrom);
    this.db
      .prepare(
        `UPDATE print_jobs SET status = 'PRINTED', attempts = 1, last_error = NULL
         WHERE outlet_id = ? AND status <> 'PRINTED'`,
      )
      .run(this.opts.outletId);
    if (isToday) {
      // Keep only the tables of still-running dine-in orders occupied.
      this.db
        .prepare(
          `UPDATE tables SET status = CASE WHEN id IN (
             SELECT table_id FROM orders
             WHERE outlet_id = ? AND table_id IS NOT NULL
               AND status IN ('PAID', 'IN_PROGRESS', 'READY')
           ) THEN 'OCCUPIED' ELSE 'AVAILABLE' END
           WHERE outlet_id = ?`,
        )
        .run(this.opts.outletId, this.opts.outletId);
    } else {
      this.db
        .prepare("UPDATE tables SET status = 'AVAILABLE' WHERE outlet_id = ?")
        .run(this.opts.outletId);
    }
  }

  // ----- final touches -------------------------------------------------------

  private finishLowStock(todaySlug: string): void {
    const { outletId, nowMs } = this.opts;
    const lowNames: string[] = [];
    for (const [key, def] of Object.entries(RAW_INGREDIENTS) as Array<[RawKey, RawIngredientDef]>) {
      const id = this.ing[key];
      let stock = this.stockOf(id);
      if (def.runsLow) {
        if (stock < def.minStock * 0.15) {
          // A small top-up so the item is low, not sold out.
          const units = Math.max(1, Math.round((def.minStock * 0.4) / def.conversion));
          this.clock.at(wibMs(todaySlug, Math.min(wibMinuteOfDay(nowMs) - 2, 6 * 60 + 35)), () =>
            this.buy(key, units, 'Pembelian parsial, supplier kehabisan stok'),
          );
          stock = this.stockOf(id);
        }
        if (stock >= def.minStock) {
          updateIngredient(this.db, outletId, id, { minStock: Math.ceil((stock * 1.6) / 10) * 10 });
        }
        lowNames.push(def.name);
      } else if (stock < def.minStock) {
        this.clock.at(nowMs - 5 * MINUTE_MS, () =>
          this.buy(key, Math.ceil((def.minStock * 2 - stock) / def.conversion), 'Pembelian rutin'),
        );
      }
    }
    this.result.lowStockIngredients = lowNames;
  }
}

/**
 * Fills a freshly seeded outlet with demo data. Expects an outlet with no catalog yet:
 * run it on a new database (the CLI's --reset does that).
 */
export function seedDemoData(db: DatabaseSync, options: DemoSeedOptions): DemoSeedResult {
  const existing = db
    .prepare('SELECT COUNT(*) AS n FROM products WHERE outlet_id = ?')
    .get(options.outletId) as { n: number };
  if (existing.n > 0) {
    throw new Error(
      'Outlet ini sudah memiliki produk. Data demo hanya boleh diisi ke database baru (gunakan --reset).',
    );
  }
  const seeder = new DemoSeeder(db, {
    historyDays: 14,
    nowMs: Date.now(),
    randomSeed: 20261224,
    ...options,
  });
  return seeder.run();
}
