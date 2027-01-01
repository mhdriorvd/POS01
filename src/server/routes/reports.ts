import { Hono, type Context } from 'hono';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  buildReportCsv,
  getFinancialSummary,
  getInventoryReport,
  getProductPerformance,
  getShiftReport,
  getVoidRefundReport,
  ReportError,
  type ReportDateRangeInput,
  type ReportExportType,
} from '../services/reportService';

const VALID_EXPORT_TYPES: ReadonlySet<ReportExportType> = new Set<ReportExportType>([
  'orders',
  'products',
  'inventory',
  'waste',
  'shifts',
]);

function extractDateRangeQuery(c: Context<AppEnv>): ReportDateRangeInput {
  const from = c.req.query('from');
  const to = c.req.query('to');
  const range: ReportDateRangeInput = {};
  if (from !== undefined) {
    range.fromIso = from;
  }
  if (to !== undefined) {
    range.toIso = to;
  }
  return range;
}

function handleReportError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof ReportError) {
    return c.json({ error: err.userMessage, code: err.code }, err.status);
  }
  throw err;
}

export function createReportRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/summary', requireAuth(['OWNER']), (c) => {
    try {
      const db = c.get('db');
      const user = c.get('user');
      const summary = getFinancialSummary(
        db,
        user.outletId,
        extractDateRangeQuery(c),
      );
      return c.json(summary, 200);
    } catch (err) {
      return handleReportError(c, err);
    }
  });

  router.get('/products', requireAuth(['OWNER']), (c) => {
    try {
      const db = c.get('db');
      const user = c.get('user');
      const report = getProductPerformance(
        db,
        user.outletId,
        extractDateRangeQuery(c),
      );
      return c.json(report, 200);
    } catch (err) {
      return handleReportError(c, err);
    }
  });

  router.get('/inventory', requireAuth(['OWNER']), (c) => {
    try {
      const db = c.get('db');
      const user = c.get('user');
      const report = getInventoryReport(
        db,
        user.outletId,
        extractDateRangeQuery(c),
      );
      return c.json(report, 200);
    } catch (err) {
      return handleReportError(c, err);
    }
  });

  router.get('/shifts', requireAuth(['OWNER']), (c) => {
    try {
      const db = c.get('db');
      const user = c.get('user');
      const report = getShiftReport(
        db,
        user.outletId,
        extractDateRangeQuery(c),
      );
      return c.json(report, 200);
    } catch (err) {
      return handleReportError(c, err);
    }
  });

  router.get('/refunds', requireAuth(['OWNER']), (c) => {
    try {
      const db = c.get('db');
      const user = c.get('user');
      const report = getVoidRefundReport(db, user.outletId, extractDateRangeQuery(c));
      return c.json(report, 200);
    } catch (err) {
      return handleReportError(c, err);
    }
  });

  router.get('/export.csv', requireAuth(['OWNER']), (c) => {
    const rawType = c.req.query('type') ?? 'orders';
    if (!VALID_EXPORT_TYPES.has(rawType as ReportExportType)) {
      return c.json(
        {
          error:
            'Invalid CSV export type. Use: orders, products, inventory, waste, or shifts.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const db = c.get('db');
      const user = c.get('user');
      const { filename, csv } = buildReportCsv(
        db,
        user.outletId,
        rawType as ReportExportType,
        extractDateRangeQuery(c),
      );

      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      return handleReportError(c, err);
    }
  });

  return router;
}
