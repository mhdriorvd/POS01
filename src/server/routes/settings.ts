import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  MAX_PHOTO_BYTES,
  MENU_PHOTO_FILE,
  MIME_BY_EXTENSION,
  QRIS_PHOTO_SUBDIR,
  detectImageType,
  photoFilePath,
  writePhoto,
} from '../lib/photoStore';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  CatalogError,
  getOutletSettings,
  updateDeliveryChannels,
  updateOutletProfile,
  updateTaxRules,
} from '../services/catalogService';
import { MAX_STAND_COUNT, MIN_STAND_COUNT, STAND_COUNT_MESSAGE } from '../../shared/stands';
import { formatZodErrorId } from './catalog';

const updateOutletSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter the outlet name.')
    .max(120, 'The outlet name can be at most 120 characters.')
    .optional(),
  address: z.string().max(300, 'The address can be at most 300 characters.').optional(),
  phone: z.string().max(40, 'The phone number can be at most 40 characters.').optional(),
  logoUrl: z.string().nullable().optional(),
  staticQrisUrl: z.string().nullable().optional(),
  demoPaymentEnabled: z.boolean().optional(),
  kdsSlaWarnMin: z
    .number()
    .int('The KDS SLA warning limit must be a whole number.')
    .positive('The KDS SLA warning limit must be greater than 0.')
    .optional(),
  kdsSlaCriticalMin: z
    .number()
    .int('The KDS SLA critical limit must be a whole number.')
    .positive('The KDS SLA critical limit must be greater than 0.')
    .optional(),
  standCount: z
    .number(STAND_COUNT_MESSAGE)
    .int(STAND_COUNT_MESSAGE)
    .min(MIN_STAND_COUNT, STAND_COUNT_MESSAGE)
    .max(MAX_STAND_COUNT, STAND_COUNT_MESSAGE)
    .optional(),
  printerConfig: z.record(z.string(), z.unknown()).optional(),
  language: z
    .string()
    .trim()
    .min(2, 'Invalid language.')
    .max(10, 'Invalid language.')
    .optional(),
});

const taxRulesBodySchema = z.object({
  rules: z
    .array(
      z.object({
        orderType: z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY'], {
          message: 'Invalid order type.',
        }),
        serviceChargePct: z
          .number()
          .finite('Invalid service charge percentage.')
          .min(0, "The service charge percentage can't be negative.")
          .max(100, 'The service charge percentage can be at most 100.'),
        taxPct: z
          .number()
          .finite('Invalid PB1 tax percentage.')
          .min(0, "The PB1 tax percentage can't be negative.")
          .max(100, 'The PB1 tax percentage can be at most 100.'),
        taxIncludesService: z.boolean(),
      }),
    )
    .min(1, 'Fill in at least one tax rule.'),
});

const deliveryChannelsBodySchema = z.object({
  channels: z
    .array(
      z.object({
        channelCode: z.enum(
          ['GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER'],
          { message: 'Invalid delivery channel code.' },
        ),
        displayName: z
          .string()
          .trim()
          .max(60, 'The channel display name can be at most 60 characters.')
          .optional(),
        isActive: z.boolean(),
        defaultMarkupPct: z
          .number()
          .finite('Invalid default markup percentage.')
          .min(0, "The default markup percentage can't be negative."),
        commissionPct: z
          .number()
          .finite('Invalid platform commission percentage.')
          .min(0, "The platform commission percentage can't be negative.")
          .max(100, 'The platform commission percentage can be at most 100.'),
      }),
    )
    .min(1, 'Fill in at least one delivery channel.'),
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

function handleSettingsError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof CatalogError) {
    return c.json({ error: err.userMessage, code: err.code }, err.status);
  }
  throw err;
}

export function createSettingsRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get(
    '/',
    requireAuth(['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN']),
    (c) => {
      try {
        const user = c.get('user');
        const settings = getOutletSettings(c.get('db'), user.outletId);
        return c.json(settings, 200);
      } catch (err) {
        return handleSettingsError(c, err);
      }
    },
  );

  // The cafe's QRIS image: one image in the `photo` field. Returns the address to save as the
  // outlet's staticQrisUrl; saving the outlet profile keeps it.
  router.post(
    '/qris-photos',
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
      const fileName = writePhoto(c.get('uploadsDir'), randomUUID(), mime, bytes, QRIS_PHOTO_SUBDIR);
      return c.json({ staticQrisUrl: `/api/settings/qris-photos/${fileName}` }, 201);
    },
  );

  // Public on purpose: the cashier's payment popup and the guests' QR menu both show it.
  router.get('/qris-photos/:fileName', (c) => {
    const fileName = c.req.param('fileName');
    if (!MENU_PHOTO_FILE.test(fileName)) {
      return c.json({ error: 'Photo not found.', code: 'PHOTO_NOT_FOUND' }, 404);
    }
    let bytes: Buffer;
    try {
      bytes = readFileSync(photoFilePath(c.get('uploadsDir'), fileName, QRIS_PHOTO_SUBDIR));
    } catch {
      return c.json({ error: 'Photo not found.', code: 'PHOTO_NOT_FOUND' }, 404);
    }
    const extension = fileName.slice(fileName.lastIndexOf('.') + 1);
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': MIME_BY_EXTENSION[extension],
      // A new uuid per upload, so the file at an address never changes.
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  });

  router.patch('/outlet', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = updateOutletSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(
            parsed.error,
            'Invalid outlet profile data.',
          ),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const outlet = updateOutletProfile(
        c.get('db'),
        user.outletId,
        parsed.data,
      );
      return c.json({ outlet }, 200);
    } catch (err) {
      return handleSettingsError(c, err);
    }
  });

  router.put('/tax-rules', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = taxRulesBodySchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(
            parsed.error,
            'Invalid tax rule data.',
          ),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const taxRules = updateTaxRules(
        c.get('db'),
        user.outletId,
        parsed.data.rules,
      );
      return c.json({ taxRules }, 200);
    } catch (err) {
      return handleSettingsError(c, err);
    }
  });

  router.put('/delivery-channels', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = deliveryChannelsBodySchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(
            parsed.error,
            'Invalid delivery channel data.',
          ),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const deliveryChannels = updateDeliveryChannels(
        c.get('db'),
        user.outletId,
        parsed.data.channels,
      );
      return c.json({ deliveryChannels }, 200);
    } catch (err) {
      return handleSettingsError(c, err);
    }
  });

  return router;
}
