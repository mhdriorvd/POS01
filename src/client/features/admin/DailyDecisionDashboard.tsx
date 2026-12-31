import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  CheckCircle,
  Clock,
  Storefront,
  Table,
  Tray,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { StateView } from '../../components/ui/StateView';
import {
  ApiError,
  formatPct,
  formatQty,
  reportsApi,
  shiftsApi,
  type FinancialSummaryDto,
  type HourlyOrderBucketDto,
  type LowStockItemDto,
  type ShiftSummaryDto,
} from '../../lib/api';
import { countLabel, formatDateTimeWib, formatRupiah } from '../../lib/format';
import { pageTitle } from '../../../shared/brand';
import { formatDayLabel, getTodayWibDateSlug, isDateSlug, shiftDateSlug } from './reportDates';
import { SalesHeadline } from './SalesHeadline';

export interface DailyDecisionDashboardSummary {
  grossSalesRp: number;
  discountRp: number;
  ojolCommissionRp: number;
  netSalesRp: number;
  serviceChargeRp: number;
  taxRp: number;
  totalCogsRp: number;
  grossProfitRp: number;
  grossMarginPct: number;
  orderCount: number;
  hourlyOrderCounts: HourlyOrderBucketDto[];
  refundCount?: number;
  refundsRp?: number;
  refundedNetSubtotalRp?: number;
}

export interface DailyDecisionDashboardViewProps {
  summary: DailyDecisionDashboardSummary;
  lowStockItems: LowStockItemDto[];
  latestShift: ShiftSummaryDto | null;
  /** The WIB day the figures belong to (`YYYY-MM-DD`). Defaults to today. */
  date?: string;
}

export interface HourlyOrdersChartProps {
  title?: string;
  buckets: HourlyOrderBucketDto[];
  emptyMessage?: string;
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function pickLatestShift(
  activeShift: ShiftSummaryDto | null,
  shifts: ShiftSummaryDto[],
): ShiftSummaryDto | null {
  if (activeShift) {
    return activeShift;
  }
  if (shifts.length === 0) {
    return null;
  }
  return [...shifts].sort((a, b) => {
    const aMs = Date.parse(a.closedAt ?? a.openedAt) || 0;
    const bMs = Date.parse(b.closedAt ?? b.openedAt) || 0;
    return bMs - aMs;
  })[0];
}

// Below this many hours with orders, a sentence plus the table answers
// "when was it busy" better than one or two stretched bars.
const MIN_BUCKETS_FOR_CHART = 4;

export function HourlyOrdersChart({
  title = 'Orders by hour today',
  buckets,
  emptyMessage = 'No hourly orders to show yet today.',
}: HourlyOrdersChartProps) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();

  const maxCount = buckets.reduce((max, bucket) => Math.max(max, bucket.count), 0);
  const totalOrders = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const peakBucket =
    buckets.length > 0
      ? buckets.reduce((best, bucket) => (bucket.count > best.count ? bucket : best), buckets[0])
      : null;

  const slotWidth = 64;
  const chartPaddingLeft = 40;
  const chartPaddingRight = 24;
  const chartPaddingTop = 32;
  const chartPaddingBottom = 38;
  const plotHeight = 168;
  const chartWidth = Math.max(480, chartPaddingLeft + chartPaddingRight + buckets.length * slotWidth);
  const chartHeight = chartPaddingTop + plotHeight + chartPaddingBottom;
  const baselineY = chartPaddingTop + plotHeight;

  const svgSummaryLabel =
    peakBucket && maxCount > 0
      ? `${title}. ${countLabel(totalOrders, 'order')} in total. Busiest hour: ${peakBucket.label}, ${countLabel(peakBucket.count, 'order')}.`
      : `${title}. No orders yet.`;

  const showChart = buckets.length >= MIN_BUCKETS_FOR_CHART;
  const fewBucketsSummary =
    buckets.length === 1
      ? totalOrders === 1
        ? `1 order came in at ${buckets[0].label}.`
        : `All ${totalOrders} orders came in at ${buckets[0].label}.`
      : peakBucket
        ? `Orders came in across ${buckets.length} different hours. Busiest hour: ${peakBucket.label}, ${countLabel(peakBucket.count, 'order')}.`
        : '';

  const dataTable = (
    <table className="w-full min-w-[280px] border-collapse text-left text-body">
      <caption className="sr-only">Data table {title}</caption>
      <thead>
        <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
          <th scope="col" className="px-3 py-2.5">Hour</th>
          <th scope="col" className="px-3 py-2.5 text-right">Orders</th>
          <th scope="col" className="px-3 py-2.5 text-right">Total paid</th>
        </tr>
      </thead>
      <tbody>
        {buckets.map((bucket) => (
          <tr
            key={`${bucket.hour}-${bucket.label}`}
            className="border-b border-[var(--color-border-divider)] last:border-b-0"
          >
            <td className="px-3 py-2.5 font-semibold text-[var(--color-text-primary)] tabular-nums">
              {bucket.label}
            </td>
            <td className="px-3 py-2.5 text-right font-semibold text-[var(--color-text-primary)] tabular-nums">
              {bucket.count}
            </td>
            <td className="px-3 py-2.5 text-right text-[var(--color-text-primary)] tabular-nums">
              {formatRupiah(bucket.totalRp)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <figure className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <figcaption className="text-title font-bold text-[var(--color-text-primary)]">
          {title}
        </figcaption>
        {showChart ? (
          <Button
            variant="secondary"
            aria-expanded={showTable}
            aria-controls={tableId}
            onClick={() => setShowTable((prev) => !prev)}
          >
            <Table size={18} weight="regular" aria-hidden="true" />
            <span>{showTable ? 'Hide table' : 'Show table'}</span>
          </Button>
        ) : null}
      </div>

      {buckets.length === 0 ? (
        <p className="mt-4 text-body text-[var(--color-text-secondary)]">{emptyMessage}</p>
      ) : !showChart ? (
        <>
          <p className="mt-3 text-lead text-[var(--color-text-primary)]">{fewBucketsSummary}</p>
          <p className="mt-1 text-meta text-[var(--color-text-secondary)]">
            The hourly chart appears once orders are recorded in {MIN_BUCKETS_FOR_CHART} or more hours.
          </p>
          <div className="mt-3 overflow-x-auto">{dataTable}</div>
        </>
      ) : (
        <>
          <div className="mt-4 overflow-x-auto">
            {/* maxWidth = intrinsic width, so the 13px labels never scale up on a wide card */}
            <svg
              role="img"
              aria-label={svgSummaryLabel}
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="h-auto w-full min-w-[440px]"
              style={{ maxWidth: chartWidth }}
            >
              <line
                x1={chartPaddingLeft}
                y1={baselineY}
                x2={chartWidth - chartPaddingRight}
                y2={baselineY}
                className="stroke-[var(--color-border-input)]"
                strokeWidth="1.5"
              />
              <line
                x1={chartPaddingLeft}
                y1={chartPaddingTop}
                x2={chartPaddingLeft}
                y2={baselineY}
                className="stroke-[var(--color-border-input)]"
                strokeWidth="1.5"
              />
              <text
                x={chartPaddingLeft - 8}
                y={chartPaddingTop + 5}
                textAnchor="end"
                className="fill-[var(--color-text-secondary)]"
                fontSize="13"
              >
                {maxCount}
              </text>
              <text
                x={chartPaddingLeft - 8}
                y={baselineY + 4}
                textAnchor="end"
                className="fill-[var(--color-text-secondary)]"
                fontSize="13"
              >
                0
              </text>
              {buckets.map((bucket, idx) => {
                const barWidth = 34;
                const centerX = chartPaddingLeft + idx * slotWidth + slotWidth / 2;
                const barHeight =
                  maxCount > 0 ? Math.max(bucket.count > 0 ? 6 : 0, Math.round((bucket.count / maxCount) * plotHeight)) : 0;
                const x = centerX - barWidth / 2;
                const y = baselineY - barHeight;
                return (
                  <g key={`${bucket.hour}-${bucket.label}`}>
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={barHeight}
                      rx={4}
                      className="fill-[var(--color-ink)]"
                    />
                    <text
                      x={centerX}
                      y={Math.max(16, y - 8)}
                      textAnchor="middle"
                      className="fill-[var(--color-text-primary)]"
                      fontSize="13"
                      fontWeight="700"
                    >
                      {bucket.count}
                    </text>
                    <text
                      x={centerX}
                      y={baselineY + 24}
                      textAnchor="middle"
                      className="fill-[var(--color-text-secondary)]"
                      fontSize="13"
                    >
                      {bucket.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div id={tableId} className={showTable ? 'mt-4 overflow-x-auto' : 'sr-only'}>
            {dataTable}
          </div>
        </>
      )}
    </figure>
  );
}

function renderShiftVariance(varianceRp: number) {
  if (varianceRp === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-status-online-text)] tabular-nums">
        <CheckCircle size={18} weight="fill" aria-hidden="true" />
        <span>Matches (Rp0)</span>
      </span>
    );
  }
  if (varianceRp < 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-destructive-text)] tabular-nums">
        <WarningCircle size={18} weight="fill" aria-hidden="true" />
        <span>Short {formatRupiah(Math.abs(varianceRp))}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-warning-text)] tabular-nums">
      <WarningCircle size={18} weight="fill" aria-hidden="true" />
      <span>Over {formatRupiah(varianceRp)}</span>
    </span>
  );
}

export function DailyDecisionDashboardView({
  summary,
  lowStockItems,
  latestShift,
  date = getTodayWibDateSlug(),
}: DailyDecisionDashboardViewProps) {
  const isToday = date === getTodayWibDateSlug();
  const dayLabel = formatDayLabel(date);
  const hasOpenShift = latestShift?.status === 'OPEN';
  const shiftHistoryHref = `/admin/reports?tab=shifts&from=${date}&to=${date}`;
  const hasTransactions =
    summary.orderCount > 0 ||
    (summary.refundCount ?? 0) > 0 ||
    (summary.refundsRp ?? 0) > 0;
  const refundedSubtotalDeduction =
    summary.refundedNetSubtotalRp ?? summary.refundsRp ?? 0;
  const totalCashRefunds = summary.refundsRp ?? 0;
  const showRefundCashNote =
    totalCashRefunds > 0 && totalCashRefunds !== refundedSubtotalDeduction;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Blok 1: Keuangan Hari Ini */}
        <section
          aria-labelledby="heading-daily-finance"
          className="rounded-[var(--radius-lg)] bg-[var(--color-surface-receipt)] p-5 shadow-[var(--shadow-card)] lg:col-span-7"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="heading-daily-finance"
              className="text-title font-bold text-[var(--color-text-primary)]"
            >
              {isToday ? "Today's finances" : `Finances on ${dayLabel}`}
            </h2>
            {hasTransactions ? (
              <p className="text-body font-normal text-[var(--color-text-secondary)] tabular-nums">
                {countLabel(summary.orderCount, 'paid order')}
                {(summary.refundCount ?? 0) > 0
                  ? ` (${countLabel(summary.refundCount ?? 0, 'refund')})`
                  : ''}
              </p>
            ) : null}
          </div>

          {!hasTransactions ? (
            <div className="mt-4 flex flex-col items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
              <Tray
                size={28}
                weight="regular"
                aria-hidden="true"
                className="text-[var(--color-text-secondary)]"
              />
              <p className="text-lead font-semibold text-[var(--color-text-primary)]">
                {isToday ? 'No transactions yet today.' : `No transactions on ${dayLabel}.`}
              </p>
              <p className="text-body text-[var(--color-text-secondary)]">
                {!isToday
                  ? 'Pick another date or open the full report.'
                  : hasOpenShift
                    ? 'The shift is open. Sales show up here after the first payment.'
                    : 'Open a shift on the cashier screen to start recording sales, delivery app commissions, and gross profit.'}
              </p>
              <Link
                to={isToday ? '/pos' : `/admin/reports?from=${date}&to=${date}`}
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <span>{isToday ? 'Open cashier' : 'Open full report'}</span>
                <ArrowRight size={18} weight="regular" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <dl className="mt-4 space-y-2.5 text-lead">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Gross sales</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.grossSalesRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Discount</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {summary.discountRp > 0 ? formatRupiah(-summary.discountRp) : 'Rp0'}
                </dd>
              </div>
              {refundedSubtotalDeduction > 0 ? (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[var(--color-text-secondary)]">
                    Refunds (subtotal)
                  </dt>
                  <dd className="font-semibold text-[var(--color-destructive-text)] tabular-nums">
                    {formatRupiah(-refundedSubtotalDeduction)}
                  </dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Estimated delivery app commission</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {summary.ojolCommissionRp > 0
                    ? formatRupiah(-summary.ojolCommissionRp)
                    : 'Rp0'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2.5">
                <dt className="font-bold text-[var(--color-text-primary)]">Net sales</dt>
                <dd className="font-bold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.netSalesRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Service charge</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.serviceChargeRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">PB1 tax</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.taxRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">
                  Cost of goods (at time of sale)
                </dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.totalCogsRp)}
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-4 border-t border-dashed border-[var(--color-border-divider)] pt-3">
                <dt>
                  <span className="block text-lead font-extrabold text-[var(--color-text-primary)]">
                    Gross profit
                  </span>
                  <span className="text-meta font-normal text-[var(--color-text-secondary)] tabular-nums">
                    Gross margin {formatPct(summary.grossMarginPct)}
                  </span>
                </dt>
                <dd className="text-heading font-extrabold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.grossProfitRp)}
                </dd>
              </div>
              {showRefundCashNote ? (
                <div className="flex items-center justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2.5 text-meta">
                  <dt className="text-[var(--color-text-secondary)]">
                    Total cash refunded (incl. service &amp; PB1)
                  </dt>
                  <dd className="font-semibold text-[var(--color-destructive-text)] tabular-nums">
                    {formatRupiah(totalCashRefunds)}
                  </dd>
                </div>
              ) : null}
            </dl>
          )}
        </section>

        {/* Blok 3: Status Shift Kasir */}
        <section
          aria-labelledby="heading-daily-shift"
          className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)] lg:col-span-5"
        >
          <h2
            id="heading-daily-shift"
            className="text-title font-bold text-[var(--color-text-primary)]"
          >
            Cashier shift status
          </h2>

          {!latestShift ? (
            <div className="mt-4 space-y-3">
              <p className="text-body text-[var(--color-text-secondary)]">
                No cashier shifts recorded yet. Open a shift on the cashier screen before taking cash payments.
              </p>
              <Link
                to={shiftHistoryHref}
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <span>Shift history</span>
              </Link>
            </div>
          ) : latestShift.status === 'OPEN' ? (
            <div className="mt-4 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-status-online-bg)] px-3 py-1.5 text-meta font-bold text-[var(--color-status-online-text)]">
                <Clock size={16} weight="fill" aria-hidden="true" />
                <span>Open shift</span>
              </div>
              <dl className="space-y-2.5 text-body">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Opened by</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)]">
                    {latestShift.openedByName ?? 'Cashier'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Opened at</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatDateTimeWib(latestShift.openedAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Opening cash</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.openingCashRp)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-[var(--color-border-divider)] pt-2.5">
                  <dt className="font-bold text-[var(--color-text-primary)]">
                    Expected cash in drawer
                  </dt>
                  <dd className="text-title font-extrabold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.expectedCashRp)}
                  </dd>
                </div>
              </dl>
              <Link
                to={shiftHistoryHref}
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <span>See shift history</span>
              </Link>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-3 py-1.5 text-meta font-bold text-[var(--color-text-primary)]">
                <CheckCircle size={16} weight="fill" aria-hidden="true" />
                <span>Last closed shift</span>
              </div>
              <dl className="space-y-2.5 text-body">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Closed by</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)]">
                    {latestShift.closedByName ?? latestShift.openedByName ?? 'Cashier'}
                  </dd>
                </div>
                {latestShift.closedAt ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-[var(--color-text-secondary)]">Closed at</dt>
                    <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                      {formatDateTimeWib(latestShift.closedAt)}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Expected cash</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.expectedCashRp)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Counted cash</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.actualCashRp ?? 0)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-[var(--color-border-divider)] pt-2.5">
                  <dt className="font-bold text-[var(--color-text-primary)]">Difference</dt>
                  <dd>{renderShiftVariance(latestShift.varianceRp ?? 0)}</dd>
                </div>
                {latestShift.notes ? (
                  <div className="pt-1">
                    <dt className="text-meta font-semibold text-[var(--color-text-secondary)]">
                      Closing note
                    </dt>
                    <dd className="mt-0.5 text-body text-[var(--color-text-primary)]">
                      {latestShift.notes}
                    </dd>
                  </div>
                ) : null}
              </dl>
              <Link
                to={shiftHistoryHref}
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <span>See shift history</span>
              </Link>
            </div>
          )}
        </section>
      </div>

      {/* Blok 2: Bahan Menipis Perlu Dibeli Hari Ini */}
      <section
        aria-labelledby="heading-low-stock"
        className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="heading-low-stock"
              className="text-title font-bold text-[var(--color-text-primary)]"
            >
              {isToday ? 'Low-stock ingredients to buy today' : 'Low-stock ingredients right now'}
            </h2>
            <p className="mt-0.5 text-body text-[var(--color-text-secondary)]">
              Ingredients at or below their minimum stock.
            </p>
          </div>
          {lowStockItems.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--color-warning-bg)] px-3 py-1.5 text-meta font-bold text-[var(--color-warning-text)] tabular-nums">
              <WarningCircle size={16} weight="fill" aria-hidden="true" />
              <span>{countLabel(lowStockItems.length, 'low-stock item')}</span>
            </span>
          ) : null}
        </div>

        {lowStockItems.length === 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4">
            <div className="flex items-center gap-2.5 text-body text-[var(--color-text-primary)]">
              <CheckCircle
                size={20}
                weight="fill"
                aria-hidden="true"
                className="shrink-0 text-[var(--color-status-online-dot)]"
              />
              <span>
                Every ingredient is above its minimum stock. Nothing urgent to buy today.
              </span>
            </div>
            <Link
              to="/admin/inventory"
              className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
            >
              Manage stock
            </Link>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left text-body">
              <thead>
                <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                  <th scope="col" className="px-3 py-2.5">Ingredient</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Shortfall</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Current stock / min</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {lowStockItems.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b border-[var(--color-border-divider)] last:border-b-0"
                  >
                    <td className="px-3 py-3">
                      <p className="font-semibold text-[var(--color-text-primary)]">{item.name}</p>
                      <p className="font-mono-code text-meta text-[var(--color-text-secondary)]">
                        {item.sku}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-bold text-[var(--color-warning-text)] tabular-nums">
                      {formatQty(item.deficitQty)} {item.baseUnit}
                    </td>
                    <td className="px-3 py-3 text-right text-[var(--color-text-primary)] tabular-nums">
                      {formatQty(item.currentStock)} / {formatQty(item.minStock)} {item.baseUnit}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <Link
                        to={`/admin/inventory?tab=stock-in&ingredientId=${encodeURIComponent(item.id)}`}
                        className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-3.5 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
                      >
                        Stock in
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Blok 4: Grafik Jam Ramai */}
      <HourlyOrdersChart
        title={isToday ? 'Orders by hour today' : `Orders by hour on ${dayLabel}`}
        emptyMessage={
          isToday ? 'No hourly orders to show yet today.' : `No hourly orders on ${dayLabel}.`
        }
        buckets={summary.hourlyOrderCounts}
      />
    </div>
  );
}

const ICON_BUTTON_CLASS =
  'pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)] disabled:cursor-not-allowed disabled:opacity-60';

interface DailySummaryHeaderProps {
  date: string;
  today: string;
  onDateChange: (slug: string) => void;
  onReload: () => void;
}

// The title, the day picker and the actions. It sits above the loading, error and loaded states
// alike, so the controls never disappear while another day loads.
function DailySummaryHeader({ date, today, onDateChange, onReload }: DailySummaryHeaderProps) {
  const isToday = date === today;

  // The field keeps what is being typed; the day only changes once it is a complete, real date.
  const [draft, setDraft] = useState(date);
  const [syncedDate, setSyncedDate] = useState(date);
  if (syncedDate !== date) {
    setSyncedDate(date);
    setDraft(date);
  }

  function handleDraftChange(value: string) {
    setDraft(value);
    if (!isDateSlug(value)) return;
    if (value > today) {
      setDraft(today);
      if (date !== today) onDateChange(today);
      return;
    }
    if (value !== date) onDateChange(value);
  }

  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
      <div className="space-y-3">
        <h1 className="text-heading font-extrabold tracking-tight text-[var(--color-text-primary)]">
          Daily summary
        </h1>
        <div role="group" aria-label="Choose day" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-label="Previous day"
            className={ICON_BUTTON_CLASS}
            onClick={() => onDateChange(shiftDateSlug(date, -1))}
          >
            <CaretLeft size={20} weight="bold" aria-hidden="true" />
          </button>
          <div className="w-48">
            <LabeledInput
              id="daily-summary-date"
              type="date"
              label="Date"
              srOnlyLabel
              value={draft}
              max={today}
              onChange={(event) => handleDraftChange(event.target.value)}
              onBlur={() => {
                if (!isDateSlug(draft)) setDraft(date);
              }}
            />
          </div>
          <button
            type="button"
            aria-label="Next day"
            disabled={isToday}
            className={ICON_BUTTON_CLASS}
            onClick={() => onDateChange(shiftDateSlug(date, 1))}
          >
            <CaretRight size={20} weight="bold" aria-hidden="true" />
          </button>
          {!isToday ? (
            <Button variant="secondary" onClick={() => onDateChange(today)}>
              Today
            </Button>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={onReload}>
          <ArrowsClockwise size={18} weight="regular" aria-hidden="true" />
          <span>Reload</span>
        </Button>
        <Link
          to={`/admin/reports?from=${date}&to=${date}`}
          className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
        >
          <span>See full report</span>
          <ArrowRight size={18} weight="regular" aria-hidden="true" />
        </Link>
        <Link
          to="/pos"
          className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-ink)] px-4 text-body font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)] active:bg-[var(--color-ink)]"
        >
          <Storefront size={18} weight="regular" aria-hidden="true" />
          <span>Open cashier screen</span>
        </Link>
      </div>
    </header>
  );
}

interface DashboardData {
  /** The day this data was loaded for, so a new day never shows the old day's figures. */
  date: string;
  summary: FinancialSummaryDto;
  /** The day before; null when its request failed, so the page still opens without a comparison. */
  previous: FinancialSummaryDto | null;
  lowStockItems: LowStockItemDto[];
  latestShift: ShiftSummaryDto | null;
}

export function DailyDecisionDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = getTodayWibDateSlug();
  // ?date= picks the day. Anything unusable, or a day that has not happened yet, means today.
  const dateParam = searchParams.get('date');
  const date = isDateSlug(dateParam) && dateParam <= today ? dateParam : today;

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reqSeqRef = useRef(0);

  useEffect(() => {
    document.title = pageTitle('Daily summary');
  }, []);

  const goToDate = useCallback(
    (slug: string) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set('date', slug);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const loadDashboard = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    const previousDate = shiftDateSlug(date, -1);
    setLoading(true);
    setError('');
    try {
      const [summaryRes, previousRes, inventoryRes, shiftRes] = await Promise.all([
        reportsApi.getSummary({ from: date, to: date }),
        reportsApi.getSummary({ from: previousDate, to: previousDate }).catch(() => null),
        reportsApi.getInventory(),
        reportsApi.getShifts(),
      ]);

      let resolvedShift = pickLatestShift(shiftRes.activeShift, shiftRes.shifts);
      if (!resolvedShift) {
        try {
          const histRes = await shiftsApi.history(1);
          if (Array.isArray(histRes.shifts) && histRes.shifts.length > 0) {
            resolvedShift = histRes.shifts[0];
          }
        } catch {
          // Biarkan null bila riwayat shift belum tersedia
        }
      }

      if (seq !== reqSeqRef.current) return;
      setData({
        date,
        summary: summaryRes,
        previous: previousRes,
        lowStockItems: inventoryRes.lowStockItems,
        latestShift: resolvedShift,
      });
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      // Drop the previous day's data too, or a failed day change would keep showing the spinner
      setData(null);
      setError(
        getErrorMessage(err, 'Something went wrong while loading the daily summary.'),
      );
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [date]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Between picking another day and its request starting, the old day's data is not shown.
  const showLoading = loading || (data !== null && data.date !== date);

  let body: ReactNode;
  if (showLoading) {
    body = <StateView status="loading" title="Loading the daily summary..." />;
  } else if (error || !data) {
    body = (
      <StateView
        status="error"
        title="Couldn't load the daily summary."
        description={error || "Summary data isn't available yet."}
        actionLabel="Try again"
        onAction={() => void loadDashboard()}
      />
    );
  } else {
    body = (
      <>
        <SalesHeadline
          current={{ netSalesRp: data.summary.netSalesRp, orderCount: data.summary.orderCount }}
          previous={
            data.previous
              ? {
                  figures: {
                    netSalesRp: data.previous.netSalesRp,
                    orderCount: data.previous.orderCount,
                  },
                  label: formatDayLabel(shiftDateSlug(data.date, -1)),
                }
              : null
          }
        />
        <DailyDecisionDashboardView
          summary={data.summary}
          lowStockItems={data.lowStockItems}
          latestShift={data.latestShift}
          date={data.date}
        />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <DailySummaryHeader
        date={date}
        today={today}
        onDateChange={goToDate}
        onReload={() => void loadDashboard()}
      />
      {body}
    </div>
  );
}
