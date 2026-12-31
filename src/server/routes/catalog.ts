import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  MAX_PHOTO_BYTES,
  MENU_PHOTO_FILE,
  MENU_PHOTO_SUBDIR,
  MIME_BY_EXTENSION,
  detectImageType,
  photoFilePath,
  writePhoto,
} from '../lib/photoStore';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  CatalogError,
  createCategory,
  createCoupon,
  createProduct,
  createTable,
  createTableArea,
  deleteCategory,
  deleteProduct,
  deleteTable,
  deleteTableArea,
  listDeletedProducts,
  restoreProduct,
  generateTableQrSvg,
  getCatalogWithAvailability,
  getTableById,
  listCategories,
  listCoupons,
  listTableAreas,
  listTables,
  regenerateTableQrToken,
  setManualOverride,
  updateCategory,
  updateCoupon,
  updateProduct,
  updateTable,
  updateTableArea,
  type CatalogProductRecord,
} from '../services/catalogService';

const FIELD_LABELS: Record<string, string> = {
  name: 'name',
  sortOrder: 'order',
  isActive: 'active status',
  ingredientId: 'ingredient',
  qty: 'quantity',
  roleTag: 'role tag',
  ruleType: 'recipe rule type',
  targetRoleTag: 'target role tag',
  targetIngredientId: 'target ingredient',
  replacementIngredientId: 'replacement ingredient',
  scaleFactor: 'scale factor',
  id: 'ID',
  priceDeltaRp: 'variant price difference',
  isDefault: 'default option',
  isRequired: 'required status',
  isMultiSelect: 'multiple choice status',
  preset: 'standard group',
  presetKey: 'standard option',
  variants: 'variant options',
  rules: 'rules',
  channelCode: 'channel code',
  overridePriceRp: 'channel price',
  productId: 'component product',
  allowVariantSelection: 'variant choice permission',
  categoryId: 'category',
  sku: 'SKU',
  barcode: 'barcode',
  description: 'description',
  imageUrl: 'product photo URL',
  productType: 'product type',
  station: 'station',
  priceRp: 'product price',
  baseRecipe: 'base recipe',
  variantGroups: 'variant groups',
  addonCategoryIds: 'add-on categories',
  addonTargets: 'swapped recipe lines',
  addonKind: 'add-on kind',
  channelPrices: 'channel prices',
  comboItems: 'combo components',
  manualOverride: 'availability override',
  area: 'table area',
  code: 'code',
  label: 'table label',
  capacity: 'table capacity',
  discountType: 'discount type',
  discountValue: 'discount value',
  maxDiscountAmount: 'maximum discount',
  minOrderAmount: 'minimum spend',
  channelScope: 'channel scope',
  quota: 'coupon quota',
  validFrom: 'coupon start date',
  validUntil: 'coupon end date',
  address: 'address',
  phone: 'phone number',
  logoUrl: 'logo URL',
  staticQrisUrl: 'static QRIS URL',
  demoPaymentEnabled: 'payment simulation mode',
  kdsSlaWarnMin: 'KDS SLA warning limit',
  kdsSlaCriticalMin: 'KDS SLA critical limit',
  printerConfig: 'printer configuration',
  language: 'language',
  orderType: 'order type',
  serviceChargePct: 'service charge percentage',
  taxPct: 'PB1 tax percentage',
  taxIncludesService: 'tax-includes-service option',
  channels: 'delivery channel list',
  displayName: 'channel display name',
  defaultMarkupPct: 'default markup percentage',
  commissionPct: 'platform commission percentage',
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
  const label = FIELD_LABELS[fieldKey] ?? '';

  switch (issue.code) {
    case 'invalid_type':
      return label ? `Invalid ${label} value.` : fallback;
    case 'invalid_value':
      return label ? `Invalid ${label} choice.` : fallback;
    case 'too_small':
      return label ? `The ${label} value is too small.` : fallback;
    case 'too_big':
      return label ? `The ${label} value is too large.` : fallback;
    case 'invalid_format':
      return label ? `Invalid ${label} format.` : fallback;
    case 'unrecognized_keys':
      return 'The data has unrecognized fields.';
    default:
      return fallback;
  }
}

const productTypeSchema = z.enum(['REGULAR', 'COMBO'], {
  message: 'Invalid product type.',
});
const stationSchema = z.enum(['BAR', 'KITCHEN', 'NONE'], {
  message: 'Invalid station.',
});
const deliveryChannelCodeSchema = z.enum(
  ['GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER'],
  { message: 'Invalid delivery channel code.' },
);
const recipeRuleTypeSchema = z.enum(['ADD', 'REPLACE', 'REMOVE', 'SCALE'], {
  message: 'Invalid variant recipe rule type.',
});
const couponDiscountTypeSchema = z.enum(['PERCENT', 'FIXED'], {
  message: 'Invalid coupon discount type.',
});
const couponChannelScopeSchema = z.enum(['POS', 'QR', 'BOTH'], {
  message: 'Invalid coupon channel scope.',
});

const createCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter a category name.')
    .max(80, 'The category name can be at most 80 characters.'),
  sortOrder: z
    .number()
    .int('Category order must be a whole number.')
    .optional(),
  isActive: z.boolean().optional(),
  isAddon: z.boolean().optional(),
  addonKind: z.enum(['ADD', 'SWAP'], { message: 'Pick how the add-on works.' }).optional(),
});

const updateCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter a category name.')
    .max(80, 'The category name can be at most 80 characters.')
    .optional(),
  sortOrder: z
    .number()
    .int('Category order must be a whole number.')
    .optional(),
  isActive: z.boolean().optional(),
  isAddon: z.boolean().optional(),
  addonKind: z.enum(['ADD', 'SWAP'], { message: 'Pick how the add-on works.' }).optional(),
});

const tableAreaNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter an area name.')
  .max(40, 'The area name can be at most 40 characters.');

// Areas are listed A to Z with no ordering setting. z.object drops unknown keys, so an older
// client that still sends sortOrder is accepted and the value is ignored.
const createTableAreaSchema = z.object({
  name: tableAreaNameSchema,
  isActive: z.boolean().optional(),
});

const updateTableAreaSchema = z.object({
  name: tableAreaNameSchema.optional(),
  isActive: z.boolean().optional(),
});

const recipeLineSchema = z.object({
  ingredientId: z.string().trim().min(1, 'Choose a recipe ingredient.'),
  qty: z
    .number()
    .finite('Invalid ingredient amount.')
    .positive('Recipe ingredient amounts must be greater than 0.'),
  roleTag: z
    .string()
    .trim()
    .max(40, 'The role tag can be at most 40 characters.')
    .nullable()
    .optional(),
});

const variantRecipeRuleSchema = z.object({
  ruleType: recipeRuleTypeSchema,
  targetRoleTag: z
    .string()
    .trim()
    .max(40, 'The target role tag can be at most 40 characters.')
    .nullable()
    .optional(),
  targetIngredientId: z
    .string()
    .trim()
    .min(1, 'Choose a target ingredient.')
    .nullable()
    .optional(),
  replacementIngredientId: z
    .string()
    .trim()
    .min(1, 'Choose a replacement ingredient.')
    .nullable()
    .optional(),
  ingredientId: z
    .string()
    .trim()
    .min(1, 'Choose a rule ingredient.')
    .nullable()
    .optional(),
  qty: z
    .number()
    .finite('Invalid rule amount.')
    .positive('The rule amount must be greater than 0.')
    .nullable()
    .optional(),
  scaleFactor: z
    .number()
    .finite('Invalid scale factor.')
    .positive('The scale factor must be greater than 0.')
    .nullable()
    .optional(),
});

const variantInputSchema = z.object({
  id: z.string().trim().min(1, "The variant ID can't be empty.").optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a variant option name.')
    .max(80, 'The variant option name can be at most 80 characters.'),
  presetKey: z
    .enum(['ICED', 'HOT', 'REGULAR', 'LARGE', 'JUMBO', 'NORMAL', 'LESS', 'NONE'])
    .nullable()
    .optional(),
  priceDeltaRp: z
    .number()
    .int('The variant price difference must be a whole number.')
    .optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Variant order must be a whole number.')
    .optional(),
  isActive: z.boolean().optional(),
  rules: z.array(variantRecipeRuleSchema).optional(),
});

const variantGroupInputSchema = z.object({
  id: z.string().trim().min(1, "The variant group ID can't be empty.").optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a variant group name.')
    .max(80, 'The variant group name can be at most 80 characters.'),
  preset: z.enum(['TEMPERATURE', 'SIZE', 'ICE_LEVEL', 'SUGAR_LEVEL']).nullable().optional(),
  isRequired: z.boolean().optional(),
  isMultiSelect: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Variant group order must be a whole number.')
    .optional(),
  variants: z.array(variantInputSchema),
});

const channelPriceOverrideSchema = z.object({
  channelCode: deliveryChannelCodeSchema,
  overridePriceRp: z
    .number()
    .int('The channel price must be a whole number.')
    .min(0, "The channel price can't be negative.")
    .nullable(),
});

const comboItemInputSchema = z.object({
  productId: z.string().trim().min(1, 'Choose a combo component product.'),
  qty: z
    .number()
    .int('The combo component quantity must be a whole number.')
    .positive('The combo component quantity must be greater than 0.'),
  allowVariantSelection: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Combo component order must be a whole number.')
    .optional(),
});

const highlightSchema = z.enum(['BEST_SELLER', 'NEW_MENU'], {
  message: 'The menu label must be Best Seller, New Menu or none.',
});

const createProductSchema = z.object({
  categoryId: z
    .string()
    .trim()
    .min(1, "The product category can't be empty.")
    .nullable()
    .optional(),
  sku: z.string().trim().max(60, 'The SKU can be at most 60 characters.').optional(),
  barcode: z
    .string()
    .trim()
    .max(60, 'The barcode can be at most 60 characters.')
    .nullable()
    .optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a product name.')
    .max(120, 'The product name can be at most 120 characters.'),
  description: z.string().max(400, 'The description can be at most 400 characters.').optional(),
  imageUrl: z.string().nullable().optional(),
  highlight: highlightSchema.nullable().optional(),
  productType: productTypeSchema,
  station: stationSchema,
  priceRp: z
    .number()
    .int('The product price must be a whole number.')
    .min(0, "The product price can't be negative."),
  isActive: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Product order must be a whole number.')
    .optional(),
  baseRecipe: z.array(recipeLineSchema).optional(),
  variantGroups: z.array(variantGroupInputSchema).optional(),
  addonCategoryIds: z
    .array(z.string().trim().min(1, "The add-on category can't be empty."))
    .max(10, 'Pick at most 10 add-on categories.')
    .optional(),
  addonTargets: z
    .record(z.string().trim().min(1), z.string().trim().min(1, 'Pick the recipe line to swap.'))
    .optional(),
  channelPrices: z.array(channelPriceOverrideSchema).optional(),
  comboItems: z.array(comboItemInputSchema).optional(),
});

const updateProductSchema = z.object({
  categoryId: z
    .string()
    .trim()
    .min(1, "The product category can't be empty.")
    .nullable()
    .optional(),
  sku: z
    .string()
    .trim()
    .min(1, 'Enter a product SKU.')
    .max(60, 'The SKU can be at most 60 characters.')
    .optional(),
  barcode: z
    .string()
    .trim()
    .max(60, 'The barcode can be at most 60 characters.')
    .nullable()
    .optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a product name.')
    .max(120, 'The product name can be at most 120 characters.')
    .optional(),
  description: z.string().max(400, 'The description can be at most 400 characters.').optional(),
  imageUrl: z.string().nullable().optional(),
  highlight: highlightSchema.nullable().optional(),
  productType: productTypeSchema.optional(),
  station: stationSchema.optional(),
  priceRp: z
    .number()
    .int('The product price must be a whole number.')
    .min(0, "The product price can't be negative.")
    .optional(),
  isActive: z.boolean().optional(),
  sortOrder: z
    .number()
    .int('Product order must be a whole number.')
    .optional(),
  baseRecipe: z.array(recipeLineSchema).optional(),
  variantGroups: z.array(variantGroupInputSchema).optional(),
  addonCategoryIds: z
    .array(z.string().trim().min(1, "The add-on category can't be empty."))
    .max(10, 'Pick at most 10 add-on categories.')
    .optional(),
  addonTargets: z
    .record(z.string().trim().min(1), z.string().trim().min(1, 'Pick the recipe line to swap.'))
    .optional(),
  channelPrices: z.array(channelPriceOverrideSchema).optional(),
  comboItems: z.array(comboItemInputSchema).optional(),
});

const manualOverrideSchema = z.object({
  manualOverride: z.boolean({
    message: 'The availability override must be a boolean.',
  }),
});

// The code is made from the area, so a code in the body is dropped (zod strips unknown keys).
const createTableSchema = z.object({
  area: z.string().trim().max(60, 'The table area can be at most 60 characters.').optional(),
  label: z
    .string()
    .trim()
    .min(1, 'Enter a table label.')
    .max(60, 'The table label can be at most 60 characters.'),
  capacity: z
    .number()
    .int('Table capacity must be a whole number.')
    .positive('Table capacity must be greater than 0.')
    .optional(),
  isActive: z.boolean().optional(),
});

const updateTableSchema = z.object({
  // Any area other than the table's own is the service's call (TABLE_AREA_LOCKED).
  area: z.string().trim().max(60, 'The table area can be at most 60 characters.').optional(),
  label: z
    .string()
    .trim()
    .min(1, 'Enter a table label.')
    .max(60, 'The table label can be at most 60 characters.')
    .optional(),
  capacity: z
    .number()
    .int('Table capacity must be a whole number.')
    .positive('Table capacity must be greater than 0.')
    .optional(),
  isActive: z.boolean().optional(),
});

const createCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Enter a coupon code.')
    .max(40, 'The coupon code can be at most 40 characters.'),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a coupon name.')
    .max(120, 'The coupon name can be at most 120 characters.'),
  discountType: couponDiscountTypeSchema,
  discountValue: z
    .number()
    .int('The discount value must be a whole number.')
    .positive('The discount value must be greater than 0.'),
  maxDiscountAmount: z
    .number()
    .int('The maximum discount must be a whole number.')
    .min(0, "The maximum discount can't be negative.")
    .nullable()
    .optional(),
  minOrderAmount: z
    .number()
    .int('The minimum spend must be a whole number.')
    .min(0, "The minimum spend can't be negative.")
    .optional(),
  channelScope: couponChannelScopeSchema.optional(),
  quota: z
    .number()
    .int('The coupon quota must be a whole number.')
    .min(0, "The coupon quota can't be negative.")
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
    .min(1, 'Enter a coupon code.')
    .max(40, 'The coupon code can be at most 40 characters.')
    .optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a coupon name.')
    .max(120, 'The coupon name can be at most 120 characters.')
    .optional(),
  discountType: couponDiscountTypeSchema.optional(),
  discountValue: z
    .number()
    .int('The discount value must be a whole number.')
    .positive('The discount value must be greater than 0.')
    .optional(),
  maxDiscountAmount: z
    .number()
    .int('The maximum discount must be a whole number.')
    .min(0, "The maximum discount can't be negative.")
    .nullable()
    .optional(),
  minOrderAmount: z
    .number()
    .int('The minimum spend must be a whole number.')
    .min(0, "The minimum spend can't be negative.")
    .optional(),
  channelScope: couponChannelScopeSchema.optional(),
  quota: z
    .number()
    .int('The coupon quota must be a whole number.')
    .min(0, "The coupon quota can't be negative.")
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
        { error: 'Invalid JSON format.', code: 'INVALID_JSON' },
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
    const db = c.get('db');
    const catalog = getCatalogWithAvailability(db, user.outletId, {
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
          error: formatZodErrorId(parsed.error, 'Invalid category data.'),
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
          error: formatZodErrorId(parsed.error, 'Invalid category data.'),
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
  // Menu photo: one image in the `photo` field. Returns the address to save as the menu's imageUrl.
  router.post(
    '/menu-photos',
    requireAuth(['OWNER']),
    bodyLimit({
      maxSize: 6 * 1024 * 1024,
      onError: (c) =>
        c.json({ error: 'The photo must be 5 MB or less.', code: 'PHOTO_TOO_LARGE' }, 413),
    }),
    async (c) => {
      let form: Record<string, string | File | (string | File)[]>;
      try {
        form = await c.req.parseBody({ all: true });
      } catch {
        return c.json({ error: 'Invalid form data.', code: 'INVALID_FORM' }, 400);
      }
      const file = form['photo'];
      if (!(file instanceof File)) {
        return c.json({ error: 'Choose a photo.', code: 'PHOTO_MISSING' }, 400);
      }
      if (file.size > MAX_PHOTO_BYTES) {
        return c.json({ error: 'The photo must be 5 MB or less.', code: 'PHOTO_TOO_LARGE' }, 400);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mime = detectImageType(bytes);
      if (!mime) {
        return c.json({ error: 'The photo must be JPG, PNG, or WebP.', code: 'PHOTO_TYPE' }, 400);
      }
      const fileName = writePhoto(c.get('uploadsDir'), randomUUID(), mime, bytes, MENU_PHOTO_SUBDIR);
      return c.json({ imageUrl: `/api/catalog/menu-photos/${fileName}` }, 201);
    },
  );

  // Public on purpose: the cashier and the guests' QR menu show these photos.
  router.get('/menu-photos/:fileName', (c) => {
    const fileName = c.req.param('fileName');
    if (!MENU_PHOTO_FILE.test(fileName)) {
      return c.json({ error: 'Photo not found.', code: 'PHOTO_NOT_FOUND' }, 404);
    }
    let bytes: Buffer;
    try {
      bytes = readFileSync(photoFilePath(c.get('uploadsDir'), fileName, MENU_PHOTO_SUBDIR));
    } catch {
      return c.json({ error: 'Photo not found.', code: 'PHOTO_NOT_FOUND' }, 404);
    }
    const extension = fileName.slice(fileName.lastIndexOf('.') + 1);
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': MIME_BY_EXTENSION[extension],
      // The name is a new uuid per upload, so the file at an address never changes.
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  });

  router.post('/products', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = createProductSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid product data.'),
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

  // Deleted menus (owner's call 2026-12-31): kept, hidden everywhere, restorable at any time.
  router.get('/products/deleted', requireAuth(['OWNER']), (c) => {
    const user = c.get('user');
    return c.json({ products: listDeletedProducts(c.get('db'), user.outletId) }, 200);
  });

  router.delete('/products/:id', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      return c.json(deleteProduct(c.get('db'), user.outletId, c.req.param('id').trim()), 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.post('/products/:id/restore', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const product = restoreProduct(c.get('db'), user.outletId, c.req.param('id').trim());
      return c.json({ product }, 200);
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
          error: formatZodErrorId(parsed.error, 'Invalid product data.'),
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
              'Invalid availability override status.',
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

  // Table areas (Indoor, Teras): managed like menu categories, picked from a list in the table form
  router.get('/table-areas', requireAuth(['OWNER']), (c) => {
    const user = c.get('user');
    return c.json({ areas: listTableAreas(c.get('db'), user.outletId) }, 200);
  });

  router.post('/table-areas', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = createTableAreaSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid area data.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const area = createTableArea(c.get('db'), user.outletId, parsed.data);
      return c.json({ area }, 201);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.patch('/table-areas/:id', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = updateTableAreaSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid area data.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const area = updateTableArea(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
        parsed.data,
      );
      return c.json({ area }, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

  router.delete('/table-areas/:id', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const result = deleteTableArea(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
      );
      return c.json(result, 200);
    } catch (err) {
      return handleCatalogError(c, err);
    }
  });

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
          error: formatZodErrorId(parsed.error, 'Invalid table data.'),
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
          error: formatZodErrorId(parsed.error, 'Invalid table data.'),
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

  router.delete('/tables/:id', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const result = deleteTable(
        c.get('db'),
        user.outletId,
        c.req.param('id').trim(),
      );
      return c.json(result, 200);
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
          error: formatZodErrorId(parsed.error, 'Invalid coupon data.'),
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
          error: formatZodErrorId(parsed.error, 'Invalid coupon data.'),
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
