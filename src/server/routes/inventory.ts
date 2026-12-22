import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  createIngredient,
  getSubRecipeFormula,
  InventoryError,
  listIngredients,
  listStockMovements,
  produceBatch,
  recordStockIn,
  recordStockOpname,
  recordWaste,
  saveSubRecipeFormula,
  updateIngredient,
} from '../services/inventoryService';

const ingredientTypeSchema = z.enum(['RAW', 'SUB_RECIPE']);

const movementTypeSchema = z.enum([
  'STOCK_IN',
  'BATCH_CONSUME',
  'BATCH_PRODUCE',
  'SALE',
  'VOID_RESTOCK',
  'WASTE',
  'OPNAME',
]);

const createIngredientSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nama bahan wajib diisi.')
    .max(120, 'Nama bahan maksimal 120 karakter.'),
  sku: z
    .string()
    .trim()
    .min(1, 'SKU bahan wajib diisi.')
    .max(60, 'SKU bahan maksimal 60 karakter.'),
  ingredientType: ingredientTypeSchema,
  baseUnit: z
    .string()
    .trim()
    .min(1, 'Satuan dasar wajib diisi.')
    .max(30, 'Satuan dasar maksimal 30 karakter.'),
  purchaseUnit: z
    .string()
    .trim()
    .min(1, 'Satuan pembelian wajib diisi.')
    .max(30, 'Satuan pembelian maksimal 30 karakter.')
    .optional(),
  purchaseConversion: z
    .number()
    .finite('Konversi pembelian tidak valid.')
    .positive('Konversi pembelian harus lebih besar dari 0.')
    .optional(),
  minStock: z
    .number()
    .finite('Stok minimum tidak valid.')
    .min(0, 'Stok minimum tidak boleh negatif.')
    .optional(),
  subRecipeYieldQty: z
    .number()
    .finite('Hasil produksi tidak valid.')
    .positive('Hasil produksi sub-resep harus lebih besar dari 0.')
    .optional()
    .nullable(),
  isActive: z.boolean().optional(),
});

const updateIngredientSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nama bahan wajib diisi.')
    .max(120, 'Nama bahan maksimal 120 karakter.')
    .optional(),
  sku: z
    .string()
    .trim()
    .min(1, 'SKU bahan wajib diisi.')
    .max(60, 'SKU bahan maksimal 60 karakter.')
    .optional(),
  baseUnit: z
    .string()
    .trim()
    .min(1, 'Satuan dasar wajib diisi.')
    .max(30, 'Satuan dasar maksimal 30 karakter.')
    .optional(),
  purchaseUnit: z
    .string()
    .trim()
    .min(1, 'Satuan pembelian wajib diisi.')
    .max(30, 'Satuan pembelian maksimal 30 karakter.')
    .optional(),
  purchaseConversion: z
    .number()
    .finite('Konversi pembelian tidak valid.')
    .positive('Konversi pembelian harus lebih besar dari 0.')
    .optional(),
  minStock: z
    .number()
    .finite('Stok minimum tidak valid.')
    .min(0, 'Stok minimum tidak boleh negatif.')
    .optional(),
  subRecipeYieldQty: z
    .number()
    .finite('Hasil produksi tidak valid.')
    .positive('Hasil produksi sub-resep harus lebih besar dari 0.')
    .optional()
    .nullable(),
  isActive: z.boolean().optional(),
});

const stockInSchema = z
  .object({
    ingredientId: z.string().trim().min(1, 'Bahan wajib dipilih.'),
    qtyBase: z
      .number()
      .finite('Jumlah satuan dasar tidak valid.')
      .positive('Jumlah satuan dasar harus lebih besar dari 0.')
      .optional(),
    purchaseQty: z
      .number()
      .finite('Jumlah pembelian tidak valid.')
      .positive('Jumlah pembelian harus lebih besar dari 0.')
      .optional(),
    totalCostRp: z
      .number()
      .finite('Total biaya tidak valid.')
      .int('Total biaya harus berupa bilangan bulat.')
      .min(0, 'Total biaya tidak boleh negatif.'),
    note: z.string().max(300, 'Catatan maksimal 300 karakter.').optional(),
  })
  .refine(
    (data) => data.qtyBase !== undefined || data.purchaseQty !== undefined,
    { message: 'Jumlah stok masuk wajib diisi.' },
  )
  .refine(
    (data) => !(data.qtyBase !== undefined && data.purchaseQty !== undefined),
    {
      message:
        'Isi salah satu antara jumlah satuan dasar atau jumlah pembelian.',
    },
  );

const saveFormulaSchema = z.object({
  yieldQty: z
    .number()
    .finite('Hasil teoritis tidak valid.')
    .positive('Hasil teoritis sub-resep harus lebih besar dari 0.'),
  lines: z
    .array(
      z.object({
        ingredientId: z.string().trim().min(1, 'Bahan formula wajib dipilih.'),
        qty: z
          .number()
          .finite('Takaran bahan tidak valid.')
          .positive('Takaran bahan formula harus lebih besar dari 0.'),
      }),
    )
    .min(1, 'Formula sub-resep minimal memiliki satu bahan.'),
});

const produceBatchSchema = z.object({
  subRecipeId: z.string().trim().min(1, 'Sub-resep wajib dipilih.'),
  batchMultiplier: z
    .number()
    .finite('Pengali batch tidak valid.')
    .positive('Pengali batch harus lebih besar dari 0.'),
  actualYieldQty: z
    .number()
    .finite('Hasil aktual tidak valid.')
    .positive('Hasil aktual produksi harus lebih besar dari 0.')
    .optional(),
  note: z.string().max(300, 'Catatan maksimal 300 karakter.').optional(),
});

const opnameSchema = z.object({
  items: z
    .array(
      z.object({
        ingredientId: z.string().trim().min(1, 'Bahan wajib dipilih.'),
        physicalStock: z
          .number()
          .finite('Stok fisik tidak valid.')
          .min(0, 'Stok fisik tidak boleh negatif.'),
        note: z.string().max(300, 'Catatan maksimal 300 karakter.').optional(),
      }),
    )
    .min(1, 'Minimal satu bahan harus dimasukkan untuk stok opname.'),
});

const wasteSchema = z.object({
  ingredientId: z.string().trim().min(1, 'Bahan wajib dipilih.'),
  qtyBase: z
    .number()
    .finite('Jumlah bahan terbuang tidak valid.')
    .positive('Jumlah bahan terbuang harus lebih besar dari 0.'),
  reason: z
    .string()
    .trim()
    .min(1, 'Alasan pembuangan wajib diisi.')
    .max(120, 'Alasan pembuangan maksimal 120 karakter.'),
  note: z.string().max(300, 'Catatan maksimal 300 karakter.').optional(),
});

const listLedgerQuerySchema = z.object({
  ingredientId: z.string().trim().min(1).optional(),
  movementType: movementTypeSchema.optional(),
  limit: z.coerce
    .number()
    .int('Batas data harus berupa bilangan bulat.')
    .min(1, 'Batas data minimal 1.')
    .max(500, 'Batas data maksimal 500.')
    .optional(),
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

function handleInventoryError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof InventoryError) {
    return c.json({ error: err.userMessage, code: err.code }, err.status);
  }
  throw err;
}

export function createInventoryRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/ingredients', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const typeParam = c.req.query('type');
    let ingredientType: 'RAW' | 'SUB_RECIPE' | undefined;
    if (typeParam !== undefined && typeParam.length > 0) {
      const parsedType = ingredientTypeSchema.safeParse(typeParam);
      if (!parsedType.success) {
        return c.json(
          { error: 'Tipe bahan tidak valid.', code: 'VALIDATION_ERROR' },
          400,
        );
      }
      ingredientType = parsedType.data;
    }

    const includeInactiveParam = c.req.query('includeInactive');
    const includeInactive =
      includeInactiveParam === undefined
        ? true
        : includeInactiveParam !== 'false';
    const search = c.req.query('search');

    const user = c.get('user');
    const ingredients = listIngredients(c.get('db'), user.outletId, {
      ingredientType,
      includeInactive,
      search,
    });
    const payloadIngredients =
      user.role === 'OWNER'
        ? ingredients
        : ingredients.map(({ wacCostMicros: _wacCostMicros, ...rest }) => rest);
    return c.json({ ingredients: payloadIngredients }, 200);
  });

  router.post('/ingredients', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }
    const parsed = createIngredientSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Data bahan tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const user = c.get('user');
      const ingredient = createIngredient(
        c.get('db'),
        user.outletId,
        parsed.data,
      );
      return c.json({ ingredient }, 201);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.patch('/ingredients/:id', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }
    const parsed = updateIngredientSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Data bahan tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    if (
      parsed.data.name === undefined &&
      parsed.data.sku === undefined &&
      parsed.data.baseUnit === undefined &&
      parsed.data.purchaseUnit === undefined &&
      parsed.data.purchaseConversion === undefined &&
      parsed.data.minStock === undefined &&
      parsed.data.subRecipeYieldQty === undefined &&
      parsed.data.isActive === undefined
    ) {
      return c.json(
        { error: 'Tidak ada data yang diubah.', code: 'EMPTY_UPDATE' },
        400,
      );
    }

    try {
      const user = c.get('user');
      const ingredientId = c.req.param('id').trim();
      const ingredient = updateIngredient(
        c.get('db'),
        user.outletId,
        ingredientId,
        parsed.data,
      );
      return c.json({ ingredient }, 200);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.post('/stock-in', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }
    const parsed = stockInSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Data stok masuk tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const user = c.get('user');
      const stockIn = recordStockIn(
        c.get('db'),
        user.outletId,
        user.id,
        parsed.data,
      );
      return c.json({ stockIn }, 201);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.get('/sub-recipes/:ingredientId', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const subRecipeId = c.req.param('ingredientId').trim();
      const formula = getSubRecipeFormula(
        c.get('db'),
        user.outletId,
        subRecipeId,
      );
      return c.json(formula, 200);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.put('/sub-recipes/:ingredientId', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }
    const parsed = saveFormulaSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            'Data formula sub-resep tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const user = c.get('user');
      const subRecipeId = c.req.param('ingredientId').trim();
      const formula = saveSubRecipeFormula(
        c.get('db'),
        user.outletId,
        subRecipeId,
        parsed.data,
      );
      return c.json({ formula }, 200);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.post('/batches', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }
    const parsed = produceBatchSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            'Data produksi batch tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const user = c.get('user');
      const batch = produceBatch(
        c.get('db'),
        user.outletId,
        user.id,
        parsed.data,
      );
      return c.json({ batch }, 201);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.post('/opname', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }
    const parsed = opnameSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Data stok opname tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const user = c.get('user');
      const opnames = recordStockOpname(
        c.get('db'),
        user.outletId,
        user.id,
        parsed.data,
      );
      return c.json({ opnames }, 201);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.post('/waste', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }
    const parsed = wasteSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Data waste tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const user = c.get('user');
      const waste = recordWaste(
        c.get('db'),
        user.outletId,
        user.id,
        parsed.data,
      );
      return c.json({ waste }, 201);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  router.get('/ledger', requireAuth(['OWNER']), (c) => {
    const parsed = listLedgerQuerySchema.safeParse({
      ingredientId: c.req.query('ingredientId') || undefined,
      movementType: c.req.query('movementType') || undefined,
      limit: c.req.query('limit') || undefined,
    });
    if (!parsed.success) {
      return c.json(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Parameter ledger tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const user = c.get('user');
    const movements = listStockMovements(
      c.get('db'),
      user.outletId,
      parsed.data,
    );
    return c.json({ movements }, 200);
  });

  return router;
}
