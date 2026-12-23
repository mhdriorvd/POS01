import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  CatalogError,
  createCategory,
  createCoupon,
  createProduct,
  createTable,
  deleteCategory,
  generateTableQrSvg,
  getCatalogWithAvailability,
  getTableById,
  listCategories,
  listCoupons,
  listTables,
  regenerateTableQrToken,
  setManualOverride,
  updateCategory,
  updateCoupon,
  updateProduct,
  updateTable,
  type CatalogProductRecord,
} from '../services/catalogService';

const FIELD_LABELS_ID: Record<string, string> = {
  name: 'nama',
  sortOrder: 'urutan',
  isActive: 'status aktif',
  ingredientId: 'bahan',
  qty: 'jumlah',
  roleTag: 'tag peran',
  ruleType: 'jenis aturan resep',
  targetRoleTag: 'tag peran target',
  targetIngredientId: 'bahan target',
  replacementIngredientId: 'bahan pengganti',
  scaleFactor: 'faktor skala',
  id: 'ID',
  priceDeltaRp: 'selisih harga varian',
  isDefault: 'opsi bawaan',
  isRequired: 'status wajib',
  isMultiSelect: 'status pilihan ganda',
  variants: 'opsi varian',
  rules: 'aturan',
  channelCode: 'kode channel',
  overridePriceRp: 'harga khusus channel',
  productId: 'produk komponen',
  allowVariantSelection: 'izin pilihan varian',
  categoryId: 'kategori',
  sku: 'SKU',
  barcode: 'barcode',
  description: 'deskripsi',
  imageUrl: 'URL foto produk',
  productType: 'tipe produk',
  station: 'stasiun',
  priceRp: 'harga produk',
  baseRecipe: 'resep dasar',
  variantGroups: 'grup varian',
  channelPrices: 'harga channel',
  comboItems: 'komponen paket',
  manualOverride: 'status override ketersediaan',
  area: 'area meja',
  code: 'kode',
  label: 'label meja',
  capacity: 'kapasitas meja',
  status: 'status meja',
  discountType: 'tipe diskon',
  discountValue: 'nilai diskon',
  maxDiscountAmount: 'batas maksimum diskon',
  minOrderAmount: 'minimum belanja',
  channelScope: 'cakupan channel',
  quota: 'kuota kupon',
  validFrom: 'tanggal mulai kupon',
  validUntil: 'tanggal berakhir kupon',
  address: 'alamat',
  phone: 'nomor telepon',
  logoUrl: 'URL logo',
  staticQrisUrl: 'URL QRIS statis',
  demoPaymentEnabled: 'mode simulasi pembayaran',
  kdsSlaWarnMin: 'batas peringatan SLA KDS',
  kdsSlaCriticalMin: 'batas kritis SLA KDS',
  printerConfig: 'konfigurasi printer',
  language: 'bahasa',
  orderType: 'tipe pesanan',
  serviceChargePct: 'persentase service charge',
  taxPct: 'persentase pajak PB1',
  taxIncludesService: 'opsi pajak termasuk layanan',
  channels: 'daftar channel pengiriman',
  displayName: 'nama tampilan channel',
  defaultMarkupPct: 'persentase markup default',
  commissionPct: 'persentase komisi platform',
};

const ENGLISH_ZOD_MESSAGE_REGEX =
  /^(Invalid\b|Expected\b|Required\b|Too small\b|Too big\b|Unrecognized\b|Not a\b|Number must\b|String must\b|Array must\b)/i;

export function formatZodErrorId(error: z.ZodError, fallback: string): string {
  const issue = error.issues[0];
  if (!issue) {
    return fallback;
  }
  const msg = issue.message?.trim() ?? '';
  if (msg && !ENGLISH_ZOD_MESSAGE_REGEX.test(msg)) {
    return msg;
  }

  let fieldKey = '';
  for (let i = issue.path.length - 1; i >= 0; i--) {
    const seg = issue.path[i];
    if (typeof seg === 'string') {
      fieldKey = seg;
      break;
    }
  }
  const label = FIELD_LABELS_ID[fieldKey] ?? '';

  switch (issue.code) {
    case 'invalid_type':
      return label ? `Format nilai ${label} tidak valid.` : fallback;
    case 'invalid_value':
      return label ? `Pilihan ${label} tidak valid.` : fallback;
    case 'too_small':
      return label ? `Nilai ${label} terlalu kecil.` : fallback;
    case 'too_big':
      return label ? `Nilai ${label} terlalu besar.` : fallback;
    case 'invalid_format':
      return label ? `Format ${label} tidak valid.` : fallback;
    case 'unrecognized_keys':
      return 'Terdapat kolom data yang tidak dikenali.';
    default:
      return fallback;
  }
}

const productTypeSchema = z.enum(['REGULAR', 'COMBO'], {
  message: 'Tipe produk tidak valid.',
});
const stationSchema = z.enum(['BAR', 'KITCHEN', 'NONE'], {
  message: 'Stasiun tidak valid.',
});
const deliveryChannelCodeSchema = z.enum(
  ['GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER'],
  { message: 'Kode channel pengiriman tidak valid.' },
);
const recipeRuleTypeSchema = z.enum(['ADD', 'REPLACE', 'REMOVE', 'SCALE'], {
  message: 'Jenis aturan resep varian tidak valid.',
});
const tableStatusSchema = z.enum(['AVAILABLE', 'OCCUPIED'], {
  message: 'Status meja tidak valid.',
});
const couponDiscountTypeSchema = z.enum(['PERCENT', 'FIXED'], {
  message: 'Tipe diskon kupon tidak valid.',
});
const couponChannelScopeSchema = z.enum(['POS', 'QR', 'BOTH'], {
  message: 'Cakupan channel kupon tidak valid.',
});

const createCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nama kategori wajib diisi.')
    .max(80, 'Nama kategori maksimal 80 karakter.'),
  sortOrder: z
    .number()
    .int('Urutan kategori harus berupa bilangan bulat.')
    .optional(),
  isActive: z.boolean().optional(),
});

const updateCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nama kategori wajib diisi.')
    .max(80, 'Nama kategori maksimal 80 karakter.')
    .optional(),
  sortOrder: z
    .number()
    .int('Urutan kategori harus berupa bilangan bulat.')
    .optional(),
  isActive: z.boolean().optional(),
});

const recipeLineSchema = z.object({
  ingredientId: z.string().trim().min(1, 'Bahan resep wajib dipilih.'),
  qty: z
    .number()
    .finite('Takaran bahan tidak valid.')
    .positive('Takaran bahan resep harus lebih besar dari 0.'),
  roleTag: z
    .string()
    .trim()
    .max(40, 'Tag peran maksimal 40 karakter.')
    .nullable()
    .optional(),
});

const variantRecipeRuleSchema = z.object({
  ruleType: recipeRuleTypeSchema,
  targetRoleTag: z
    .string()
    .trim()
    .max(40, 'Tag peran target maksimal 40 karakter.')
    .nullable()
    .optional(),
  targetIngredientId: z
    .string()
    .trim()
    .min(1, 'Bahan target wajib dipilih.')
    .nullable()
    .optional(),
  replacementIngredientId: z
    .string()
    .trim()
    .min(1, 'Bahan pengganti wajib dipilih.')
    .nullable()
    .optional(),
  ingredientId: z
    .string()
    .trim()
    .min(1, 'Bahan aturan wajib dipilih.')
    .nullable()
    .optional(),
  qty: z
    .number()
    .finite('Takaran aturan tidak valid.')
    .positive('Takaran aturan harus lebih besar dari 0.')
    .nullable()
    .optional(),
  scaleFactor: z
    .number()
    .finite('Faktor skala tidak valid.')
    .positive('Faktor skala harus lebih besar dari 0.')
    .nullable()
    .optional(),
});

const variantInputSchema = z.object({
  id: z.string().trim().min(1, 'ID varian tidak boleh kosong.').optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Nama opsi varian wajib diisi.')
    .max(80, 'Nama opsi varian maksimal 80 karakter.'),
  priceDeltaRp: z
    .number()
    .int('Selisih harga varian harus berupa bilangan bulat.')
    .optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Urutan varian harus berupa bilangan bulat.')
    .optional(),
  isActive: z.boolean().optional(),
  rules: z.array(variantRecipeRuleSchema).optional(),
});

const variantGroupInputSchema = z.object({
  id: z.string().trim().min(1, 'ID grup varian tidak boleh kosong.').optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Nama grup varian wajib diisi.')
    .max(80, 'Nama grup varian maksimal 80 karakter.'),
  isRequired: z.boolean().optional(),
  isMultiSelect: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Urutan grup varian harus berupa bilangan bulat.')
    .optional(),
  variants: z.array(variantInputSchema),
});

const channelPriceOverrideSchema = z.object({
  channelCode: deliveryChannelCodeSchema,
  overridePriceRp: z
    .number()
    .int('Harga khusus channel harus berupa bilangan bulat.')
    .min(0, 'Harga khusus channel tidak boleh negatif.')
    .nullable(),
});

const comboItemInputSchema = z.object({
  productId: z.string().trim().min(1, 'Komponen produk paket wajib dipilih.'),
  qty: z
    .number()
    .int('Jumlah komponen paket harus berupa bilangan bulat.')
    .positive('Jumlah komponen paket harus lebih besar dari 0.'),
  allowVariantSelection: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Urutan komponen paket harus berupa bilangan bulat.')
    .optional(),
});

const createProductSchema = z.object({
  categoryId: z
    .string()
    .trim()
    .min(1, 'Kategori produk tidak boleh kosong.')
    .nullable()
    .optional(),
  sku: z.string().trim().max(60, 'SKU maksimal 60 karakter.').optional(),
  barcode: z
    .string()
    .trim()
    .max(60, 'Barcode maksimal 60 karakter.')
    .nullable()
    .optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Nama produk wajib diisi.')
    .max(120, 'Nama produk maksimal 120 karakter.'),
  description: z.string().max(400, 'Deskripsi maksimal 400 karakter.').optional(),
  imageUrl: z.string().nullable().optional(),
  productType: productTypeSchema,
  station: stationSchema,
  priceRp: z
    .number()
    .int('Harga produk harus berupa bilangan bulat.')
    .min(0, 'Harga produk tidak boleh negatif.'),
  isActive: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Urutan produk harus berupa bilangan bulat.')
    .optional(),
  baseRecipe: z.array(recipeLineSchema).optional(),
  variantGroups: z.array(variantGroupInputSchema).optional(),
  channelPrices: z.array(channelPriceOverrideSchema).optional(),
  comboItems: z.array(comboItemInputSchema).optional(),
});

const updateProductSchema = z.object({
  categoryId: z
    .string()
    .trim()
    .min(1, 'Kategori produk tidak boleh kosong.')
    .nullable()
    .optional(),
  sku: z
    .string()
    .trim()
    .min(1, 'SKU produk wajib diisi.')
    .max(60, 'SKU maksimal 60 karakter.')
    .optional(),
  barcode: z
    .string()
    .trim()
    .max(60, 'Barcode maksimal 60 karakter.')
    .nullable()
    .optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Nama produk wajib diisi.')
    .max(120, 'Nama produk maksimal 120 karakter.')
    .optional(),
  description: z.string().max(400, 'Deskripsi maksimal 400 karakter.').optional(),
  imageUrl: z.string().nullable().optional(),
  productType: productTypeSchema.optional(),
  station: stationSchema.optional(),
  priceRp: z
    .number()
    .int('Harga produk harus berupa bilangan bulat.')
    .min(0, 'Harga produk tidak boleh negatif.')
    .optional(),
  isActive: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Urutan produk harus berupa bilangan bulat.')
    .optional(),
  baseRecipe: z.array(recipeLineSchema).optional(),
  variantGroups: z.array(variantGroupInputSchema).optional(),
  channelPrices: z.array(channelPriceOverrideSchema).optional(),
  comboItems: z.array(comboItemInputSchema).optional(),
});

const manualOverrideSchema = z.object({
  manualOverride: z.boolean({
    message: 'Status override ketersediaan harus berupa boolean.',
  }),
});

const createTableSchema = z.object({
  area: z.string().trim().max(60, 'Area meja maksimal 60 karakter.').optional(),
  code: z
    .string()
    .trim()
    .min(1, 'Kode meja wajib diisi.')
    .max(40, 'Kode meja maksimal 40 karakter.'),
  label: z
    .string()
    .trim()
    .min(1, 'Label meja wajib diisi.')
    .max(60, 'Label meja maksimal 60 karakter.'),
  capacity: z
    .number()
    .int('Kapasitas meja harus berupa bilangan bulat.')
    .positive('Kapasitas meja harus lebih besar dari 0.')
    .optional(),
  isActive: z.boolean().optional(),
});

const updateTableSchema = z.object({
  area: z
    .string()
    .trim()
    .min(1, 'Area meja wajib diisi.')
    .max(60, 'Area meja maksimal 60 karakter.')
    .optional(),
  code: z
    .string()
    .trim()
    .min(1, 'Kode meja wajib diisi.')
    .max(40, 'Kode meja maksimal 40 karakter.')
    .optional(),
  label: z
    .string()
    .trim()
    .min(1, 'Label meja wajib diisi.')
    .max(60, 'Label meja maksimal 60 karakter.')
    .optional(),
  capacity: z
    .number()
    .int('Kapasitas meja harus berupa bilangan bulat.')
    .positive('Kapasitas meja harus lebih besar dari 0.')
    .optional(),
  status: tableStatusSchema.optional(),
  isActive: z.boolean().optional(),
});

const createCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Kode kupon wajib diisi.')
    .max(40, 'Kode kupon maksimal 40 karakter.'),
  name: z
    .string()
    .trim()
    .min(1, 'Nama kupon wajib diisi.')
    .max(120, 'Nama kupon maksimal 120 karakter.'),
  discountType: couponDiscountTypeSchema,
  discountValue: z
    .number()
    .int('Nilai diskon harus berupa bilangan bulat.')
    .positive('Nilai diskon harus lebih besar dari 0.'),
  maxDiscountAmount: z
    .number()
    .int('Batas maksimum diskon harus berupa bilangan bulat.')
    .min(0, 'Batas maksimum diskon tidak boleh negatif.')
    .nullable()
    .optional(),
  minOrderAmount: z
    .number()
    .int('Minimum belanja harus berupa bilangan bulat.')
    .min(0, 'Minimum belanja tidak boleh negatif.')
    .optional(),
  channelScope: couponChannelScopeSchema.optional(),
  quota: z
    .number()
    .int('Kuota kupon harus berupa bilangan bulat.')
    .min(0, 'Kuota kupon tidak boleh negatif.')
    .nullable()
    .optional(),
  validFrom: z.string().trim().nullable().optional(),
  validUntil: z.string().trim().nullable().optional(),
  isActive: z.boolean().optional(),
});

const updateCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Kode kupon wajib diisi.')
    .max(40, 'Kode kupon maksimal 40 karakter.')
    .optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Nama kupon wajib diisi.')
    .max(120, 'Nama kupon maksimal 120 karakter.')
    .optional(),
  discountType: couponDiscountTypeSchema.optional(),
  discountValue: z
    .number()
    .int('Nilai diskon harus berupa bilangan bulat.')
    .positive('Nilai diskon harus lebih besar dari 0.')
    .optional(),
  maxDiscountAmount: z
    .number()
    .int('Batas maksimum diskon harus berupa bilangan bulat.')
    .min(0, 'Batas maksimum diskon tidak boleh negatif.')
    .nullable()
    .optional(),
  minOrderAmount: z
    .number()
    .int('Minimum belanja harus berupa bilangan bulat.')
    .min(0, 'Minimum belanja tidak boleh negatif.')
    .optional(),
  channelScope: couponChannelScopeSchema.optional(),
  quota: z
    .number()
    .int('Kuota kupon harus berupa bilangan bulat.')
    .min(0, 'Kuota kupon tidak boleh negatif.')
    .nullable()
    .optional(),
  validFrom: z.string().trim().nullable().optional(),
  validUntil: z.string().trim().nullable().optional(),
  isActive: z.boolean().optional(),
});

async function readJsonBody(
  c: Context<AppEnv>,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data = await c.req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: c.json(
        { error: 'Format JSON tidak valid.', code: 'INVALID_JSON' },
        400,
      ),
    };
  }
}

function handleCatalogError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof CatalogError) {
    return c.json({ error: err.userMessage, code: err.code }, err.status);
  }
  throw err;
}

function parseIncludeInactive(c: Context<AppEnv>): boolean {
  const param = c.req.query('includeInactive');
  return param === undefined ? true : param !== 'false';
}

function redactProductForNonOwner(product: CatalogProductRecord) {
  const {
    estimatedCogsRp: _estimatedCogsRp,
    normalMarginPct: _normalMarginPct,
    ojolNetMarginPct: _ojolNetMarginPct,
    baseRecipe: _baseRecipe,
    variantGroups,
    ...rest
  } = product;
  return {
    ...rest,
    variantGroups: variantGroups.map((group) => ({
      ...group,
      variants: group.variants.map(({ rules: _rules, ...variant }) => variant),
    })),
  };
}

export function createCatalogRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const user = c.get('user');
    const catalog = getCatalogWithAvailability(c.get('db'), user.outletId, {
      includeInactive: parseIncludeInactive(c),
    });
    if (user.role !== 'OWNER') {
      return c.json(
        {
          ...catalog,
          products: catalog.products.map(redactProductForNonOwner),
        },
        200,
      );
    }
    return c.json(catalog, 200);
  });

  // Categories
  router.get('/categories', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const user = c.get('user');
    const categories = listCategories(c.get('db'), user.outletId, {
      includeInactive: parseIncludeInactive(c),
    });
    return c.json({ categories }, 200);
  });

  router.post('/categories', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = createCategorySchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data kategori tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const category = createCategory(c.get('db'), user.outletId, parsed.data);
      return c.json({ category }, 201);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.patch('/categories/:id', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = updateCategorySchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data kategori tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const category = updateCategory(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
        parsed.data,
      );
      return c.json({ category }, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.delete('/categories/:id', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const result = deleteCategory(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
      );
      return c.json(result, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  // Products
  router.post('/products', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = createProductSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data produk tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const product = createProduct(c.get('db'), user.outletId, parsed.data);
      return c.json({ product }, 201);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.patch('/products/:id', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = updateProductSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data produk tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const product = updateProduct(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
        parsed.data,
      );
      return c.json({ product }, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.patch(
    '/products/:id/override',
    requireAuth(['OWNER', 'CASHIER']),
    async (c) => {
      const raw = await readJsonBody(c);
      if (!raw.ok) return raw.response;
      const parsed = manualOverrideSchema.safeParse(raw.data);
      if (!parsed.success) {
        return c.json(
          {
            error: formatZodErrorId(
              parsed.error,
              'Status override ketersediaan tidak valid.',
            ),
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      try {
        const user = c.get('user');
        const product = setManualOverride(
          c.get('db'),
          user.outletId,
          c.req.param('id').trim(),
          parsed.data.manualOverride,
        );
        return c.json(
          {
            product:
              user.role === 'OWNER'
                ? product
                : redactProductForNonOwner(product),
          },
          200,
        );
      } catch (err) {
        return handleCatalogError(c, err);
      }
    },
  );

  // Tables & QR
  router.get('/tables', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const user = c.get('user');
    const tables = listTables(c.get('db'), user.outletId, {
      includeInactive: parseIncludeInactive(c),
    });
    return c.json({ tables }, 200);
  });

  router.post('/tables', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = createTableSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data meja tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const table = createTable(c.get('db'), user.outletId, parsed.data);
      return c.json({ table }, 201);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.patch('/tables/:id', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = updateTableSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data meja tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const table = updateTable(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
        parsed.data,
      );
      return c.json({ table }, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.post('/tables/:id/regenerate-qr', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const table = regenerateTableQrToken(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
      );
      return c.json({ table }, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.get(
    '/tables/:id/qr-svg',
    requireAuth(['OWNER', 'CASHIER']),
    async (c) => {
      try {
        const user = c.get('user');
        const table = getTableById(
          c.get('db'),
          user.outletId,
          c.req.param('id').trim(),
        );
        const origin = c.req.query('origin');
        const svg = await generateTableQrSvg(table, origin);
        return c.body(svg, 200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
        });
      } catch (err) {
        return handleCatalogError(c, err);
      }
    },
  );

  // Coupons
  router.get('/coupons', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const user = c.get('user');
    const coupons = listCoupons(c.get('db'), user.outletId, {
      includeInactive: parseIncludeInactive(c),
    });
    return c.json({ coupons }, 200);
  });

  router.post('/coupons', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = createCouponSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data kupon tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const coupon = createCoupon(c.get('db'), user.outletId, parsed.data);
      return c.json({ coupon }, 201);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.patch('/coupons/:id', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = updateCouponSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data kupon tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const coupon = updateCoupon(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
        parsed.data,
      );
      return c.json({ coupon }, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  return router;
}
