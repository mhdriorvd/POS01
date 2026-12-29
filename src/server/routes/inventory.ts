import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { INGREDIENT_CATEGORIES } from '../../shared/ingredientCategories';
import {
  detectImageType,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_SAVE,
  photoFilePath,
  removePhotoFiles,
  writePhoto,
} from '../lib/photoStore';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  createIngredient,
  getStockInPhoto,
  getSubRecipeFormula,
  InventoryError,
  listIngredients,
  listStockMovements,
  produceBatch,
  recordStockIn,
  recordStockInReceipt,
  recordStockOpname,
  recordWaste,
  saveSubRecipeFormula,
  updateIngredient,
  deleteIngredient,
  deleteStockIn,
} from '../services/inventoryService';

const ingredientTypeSchema = z.enum(['RAW', 'SUB_RECIPE']);

const ingredientCategorySchema = z.enum(INGREDIENT_CATEGORIES, {
  message: 'Choose a category from the list.',
});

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
    .min(1, 'Enter an ingredient name.')
    .max(120, 'The ingredient name can be at most 120 characters.'),
  sku: z
    .string()
    .trim()
    .min(1, 'Enter an ingredient SKU.')
    .max(60, 'The ingredient SKU can be at most 60 characters.'),
  ingredientType: ingredientTypeSchema,
  category: ingredientCategorySchema.nullable().optional(),
  baseUnit: z
    .string()
    .trim()
    .min(1, 'Enter a base unit.')
    .max(30, 'The base unit can be at most 30 characters.'),
  purchaseUnit: z
    .string()
    .trim()
    .min(1, 'Enter a purchase unit.')
    .max(30, 'The purchase unit can be at most 30 characters.')
    .optional(),
  purchaseConversion: z
    .number()
    .finite('Invalid purchase conversion.')
    .positive('The purchase conversion must be greater than 0.')
    .optional(),
  minStock: z
    .number()
    .finite('Invalid minimum stock.')
    .min(0, "Minimum stock can't be negative.")
    .optional(),
  subRecipeYieldQty: z
    .number()
    .finite('Invalid production yield.')
    .positive('The sub-recipe production yield must be greater than 0.')
    .optional()
    .nullable(),
  isActive: z.boolean().optional(),
});

const updateIngredientSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter an ingredient name.')
    .max(120, 'The ingredient name can be at most 120 characters.')
    .optional(),
  sku: z
    .string()
    .trim()
    .min(1, 'Enter an ingredient SKU.')
    .max(60, 'The ingredient SKU can be at most 60 characters.')
    .optional(),
  category: ingredientCategorySchema.nullable().optional(),
  baseUnit: z
    .string()
    .trim()
    .min(1, 'Enter a base unit.')
    .max(30, 'The base unit can be at most 30 characters.')
    .optional(),
  purchaseUnit: z
    .string()
    .trim()
    .min(1, 'Enter a purchase unit.')
    .max(30, 'The purchase unit can be at most 30 characters.')
    .optional(),
  purchaseConversion: z
    .number()
    .finite('Invalid purchase conversion.')
    .positive('The purchase conversion must be greater than 0.')
    .optional(),
  minStock: z
    .number()
    .finite('Invalid minimum stock.')
    .min(0, "Minimum stock can't be negative.")
    .optional(),
  subRecipeYieldQty: z
    .number()
    .finite('Invalid production yield.')
    .positive('The sub-recipe production yield must be greater than 0.')
    .optional()
    .nullable(),
  isActive: z.boolean().optional(),
});

const stockInSchema = z
  .object({
    ingredientId: z.string().trim().min(1, 'Choose an ingredient.'),
    qtyBase: z
      .number()
      .finite('Invalid base unit quantity.')
      .positive('The base unit quantity must be greater than 0.')
      .optional(),
    purchaseQty: z
      .number()
      .finite('Invalid purchase quantity.')
      .positive('The purchase quantity must be greater than 0.')
      .optional(),
    totalCostRp: z
      .number()
      .finite('Invalid total cost.')
      .int('The total cost must be a whole number.')
      .min(0, "The total cost can't be negative."),
    note: z.string().max(300, 'The note can be at most 300 characters.').optional(),
  })
  .refine(
    (data) => data.qtyBase !== undefined || data.purchaseQty !== undefined,
    { message: 'Enter the stock-in quantity.' },
  )
  .refine(
    (data) => !(data.qtyBase !== undefined && data.purchaseQty !== undefined),
    {
      message:
        'Fill in either the base unit quantity or the purchase quantity.',
    },
  );

const saveFormulaSchema = z.object({
  yieldQty: z
    .number()
    .finite('Invalid expected yield.')
    .positive('The sub-recipe expected yield must be greater than 0.'),
  lines: z
    .array(
      z.object({
        ingredientId: z.string().trim().min(1, 'Choose a formula ingredient.'),
        qty: z
          .number()
          .finite('Invalid ingredient amount.')
          .positive('Formula ingredient amounts must be greater than 0.'),
      }),
    )
    .min(1, 'A sub-recipe formula needs at least one ingredient.'),
});

const produceBatchSchema = z.object({
  subRecipeId: z.string().trim().min(1, 'Choose a sub-recipe.'),
  batchMultiplier: z
    .number()
    .finite('Invalid batch multiplier.')
    .positive('The batch multiplier must be greater than 0.'),
  actualYieldQty: z
    .number()
    .finite('Invalid actual yield.')
    .positive('The actual production yield must be greater than 0.')
    .optional(),
  note: z.string().max(300, 'The note can be at most 300 characters.').optional(),
});

const opnameSchema = z.object({
  items: z
    .array(
      z.object({
        ingredientId: z.string().trim().min(1, 'Choose an ingredient.'),
        physicalStock: z
          .number()
          .finite('Invalid counted stock.')
          .min(0, "Counted stock can't be negative."),
        note: z.string().max(300, 'The note can be at most 300 characters.').optional(),
      }),
    )
    .min(1, 'Enter at least one ingredient for the stock count.'),
});

const wasteSchema = z.object({
  ingredientId: z.string().trim().min(1, 'Choose an ingredient.'),
  qtyBase: z
    .number()
    .finite('Invalid wasted quantity.')
    .positive('The wasted quantity must be greater than 0.'),
  reason: z
    .string()
    .trim()
    .min(1, 'Enter a waste reason.')
    .max(120, 'The waste reason can be at most 120 characters.'),
  note: z.string().max(300, 'The note can be at most 300 characters.').optional(),
});

const listLedgerQuerySchema = z.object({
  ingredientId: z.string().trim().min(1).optional(),
  movementType: movementTypeSchema.optional(),
  limit: z.coerce
    .number()
    .int('The data limit must be a whole number.')
    .min(1, 'The data limit must be at least 1.')
    .max(500, 'The data limit can be at most 500.')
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
        { error: 'Invalid JSON format.', code: 'INVALID_JSON' },
        400,
      ),
    };
  }
}

const MAX_RECEIPT_LINES = 30;

const stockInReceiptSchema = z.object({
  lines: z.array(stockInSchema).max(MAX_RECEIPT_LINES, 'Add up to 30 items at a time.'),
  note: z.string().max(300, 'The note can be at most 300 characters.').optional(),
});

function receiptIssueMessage(issue: z.core.$ZodIssue | undefined): string {
  if (!issue) return 'Invalid stock-in data.';
  const [field, index] = issue.path;
  if (field === 'lines' && typeof index === 'number') {
    return `Line ${index + 1}: ${issue.message}`;
  }
  return issue.message;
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
          { error: 'Invalid ingredient type.', code: 'VALIDATION_ERROR' },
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
          error: parsed.error.issues[0]?.message ?? 'Invalid ingredient data.',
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
          error: parsed.error.issues[0]?.message ?? 'Invalid ingredient data.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    if (
      parsed.data.name === undefined &&
      parsed.data.sku === undefined &&
      parsed.data.category === undefined &&
      parsed.data.baseUnit === undefined &&
      parsed.data.purchaseUnit === undefined &&
      parsed.data.purchaseConversion === undefined &&
      parsed.data.minStock === undefined &&
      parsed.data.subRecipeYieldQty === undefined &&
      parsed.data.isActive === undefined
    ) {
      return c.json(
        { error: 'Nothing was changed.', code: 'EMPTY_UPDATE' },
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

  router.delete('/ingredients/:id', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const result = deleteIngredient(c.get('db'), user.outletId, c.req.param('id').trim());
      return c.json(result, 200);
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
            parsed.error.issues[0]?.message ?? 'Invalid stock-in data.',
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

  // A stock in recorded by mistake: adds a reversal row, never removes history
  router.delete('/stock-in/:movementId', requireAuth(['OWNER']), (c) => {
    try {
      const user = c.get('user');
      const deleted = deleteStockIn(
        c.get('db'),
        user.outletId,
        user.id,
        c.req.param('movementId').trim(),
      );
      return c.json({ deleted }, 200);
    } catch (err) {
      return handleInventoryError(c, err);
    }
  });

  // One purchase with its proof photos: multipart form with `payload` (JSON) and up to 3 `photos`
  router.post(
    '/stock-in/receipt',
    requireAuth(['OWNER']),
    bodyLimit({
      maxSize: 16 * 1024 * 1024,
      onError: (c) =>
        c.json(
          {
            error: 'The photos are too large to send. Use fewer or smaller photos.',
            code: 'PAYLOAD_TOO_LARGE',
          },
          413,
        ),
    }),
    async (c) => {
      let form: Record<string, string | File | (string | File)[]>;
      try {
        form = await c.req.parseBody({ all: true });
      } catch {
        return c.json({ error: 'Invalid form data.', code: 'INVALID_FORM' }, 400);
      }

      const payloadField = form['payload'];
      if (typeof payloadField !== 'string') {
        return c.json({ error: 'Missing purchase data.', code: 'VALIDATION_ERROR' }, 400);
      }
      let payloadJson: unknown;
      try {
        payloadJson = JSON.parse(payloadField);
      } catch {
        return c.json({ error: 'Invalid JSON format.', code: 'INVALID_JSON' }, 400);
      }
      const parsed = stockInReceiptSchema.safeParse(payloadJson);
      if (!parsed.success) {
        return c.json(
          { error: receiptIssueMessage(parsed.error.issues[0]), code: 'VALIDATION_ERROR' },
          400,
        );
      }
      if (parsed.data.lines.length === 0) {
        return c.json({ error: 'Add at least one item.', code: 'NO_LINES' }, 400);
      }

      const photoField = form['photos'];
      const files = (Array.isArray(photoField) ? photoField : photoField ? [photoField] : []).filter(
        (item): item is File => item instanceof File,
      );
      if (files.length > MAX_PHOTOS_PER_SAVE) {
        return c.json({ error: 'Add up to 3 photos.', code: 'TOO_MANY_PHOTOS' }, 400);
      }
      // Check every photo before anything is written, so a bad one leaves no files behind
      const checked: { bytes: Uint8Array; mime: NonNullable<ReturnType<typeof detectImageType>> }[] =
        [];
      for (const file of files) {
        if (file.size > MAX_PHOTO_BYTES) {
          return c.json(
            { error: 'Each photo must be 5 MB or less.', code: 'PHOTO_TOO_LARGE' },
            400,
          );
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const mime = detectImageType(bytes);
        if (!mime) {
          return c.json(
            { error: 'Photos must be JPG, PNG, or WebP.', code: 'PHOTO_TYPE' },
            400,
          );
        }
        checked.push({ bytes, mime });
      }

      const uploadsDir = c.get('uploadsDir');
      const written: string[] = [];
      try {
        const photos = checked.map(({ bytes, mime }) => {
          const id = randomUUID();
          const fileName = writePhoto(uploadsDir, id, mime, bytes);
          written.push(fileName);
          return { id, fileName, mime, size: bytes.length };
        });
        const user = c.get('user');
        const receipt = recordStockInReceipt(
          c.get('db'),
          user.outletId,
          user.id,
          parsed.data,
          photos,
        );
        return c.json({ receipt }, 201);
      } catch (err) {
        removePhotoFiles(uploadsDir, written);
        return handleInventoryError(c, err);
      }
    },
  );

  router.get('/stock-in/photos/:photoId', requireAuth(['OWNER']), (c) => {
    try {
      const photo = getStockInPhoto(c.get('db'), c.get('user').outletId, c.req.param('photoId'));
      let bytes: Buffer;
      try {
        bytes = readFileSync(photoFilePath(c.get('uploadsDir'), photo.fileName));
      } catch {
        // The row exists but the file is gone (e.g. the uploads folder was not backed up)
        return c.json({ error: 'Photo not found.', code: 'PHOTO_NOT_FOUND' }, 404);
      }
      return c.body(new Uint8Array(bytes), 200, {
        'Content-Type': photo.mime,
        'Cache-Control': 'private, max-age=86400',
      });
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
            'Invalid sub-recipe formula data.',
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
            'Invalid batch production data.',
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
            parsed.error.issues[0]?.message ?? 'Invalid stock count data.',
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
            parsed.error.issues[0]?.message ?? 'Invalid waste data.',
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
            parsed.error.issues[0]?.message ?? 'Invalid ledger parameters.',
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
