import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  CatalogError,
  getOutletSettings,
  updateDeliveryChannels,
  updateOutletProfile,
  updateTaxRules,
} from '../services/catalogService';
import { formatZodErrorId } from './catalog';

const updateOutletSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nama outlet wajib diisi.')
    .max(120, 'Nama outlet maksimal 120 karakter.')
    .optional(),
  address: z.string().max(300, 'Alamat maksimal 300 karakter.').optional(),
  phone: z.string().max(40, 'Nomor telepon maksimal 40 karakter.').optional(),
  logoUrl: z.string().nullable().optional(),
  staticQrisUrl: z.string().nullable().optional(),
  demoPaymentEnabled: z.boolean().optional(),
  kdsSlaWarnMin: z
    .number()
    .int('Batas peringatan SLA KDS harus berupa bilangan bulat.')
    .positive('Batas peringatan SLA KDS harus lebih besar dari 0.')
    .optional(),
  kdsSlaCriticalMin: z
    .number()
    .int('Batas kritis SLA KDS harus berupa bilangan bulat.')
    .positive('Batas kritis SLA KDS harus lebih besar dari 0.')
    .optional(),
  printerConfig: z.record(z.string(), z.unknown()).optional(),
  language: z
    .string()
    .trim()
    .min(2, 'Bahasa tidak valid.')
    .max(10, 'Bahasa tidak valid.')
    .optional(),
});

const taxRulesBodySchema = z.object({
  rules: z
    .array(
      z.object({
        orderType: z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY'], {
          message: 'Tipe pesanan tidak valid.',
        }),
        serviceChargePct: z
          .number()
          .finite('Persentase service charge tidak valid.')
          .min(0, 'Persentase service charge tidak boleh negatif.')
          .max(100, 'Persentase service charge maksimal 100.'),
        taxPct: z
          .number()
          .finite('Persentase pajak PB1 tidak valid.')
          .min(0, 'Persentase pajak PB1 tidak boleh negatif.')
          .max(100, 'Persentase pajak PB1 maksimal 100.'),
        taxIncludesService: z.boolean(),
      }),
    )
    .min(1, 'Minimal satu aturan pajak harus diisi.'),
});

const deliveryChannelsBodySchema = z.object({
  channels: z
    .array(
      z.object({
        channelCode: z.enum(
          ['GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER'],
          { message: 'Kode channel pengiriman tidak valid.' },
        ),
        displayName: z
          .string()
          .trim()
          .max(60, 'Nama tampilan channel maksimal 60 karakter.')
          .optional(),
        isActive: z.boolean(),
        defaultMarkupPct: z
          .number()
          .finite('Persentase markup default tidak valid.')
          .min(0, 'Persentase markup default tidak boleh negatif.'),
        commissionPct: z
          .number()
          .finite('Persentase komisi platform tidak valid.')
          .min(0, 'Persentase komisi platform tidak boleh negatif.')
          .max(100, 'Persentase komisi platform maksimal 100.'),
      }),
    )
    .min(1, 'Minimal satu channel pengiriman harus diisi.'),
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

  router.patch('/outlet', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = updateOutletSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(
            parsed.error,
            'Data profil outlet tidak valid.',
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
            'Data aturan pajak tidak valid.',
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
            'Data channel pengiriman tidak valid.',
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
