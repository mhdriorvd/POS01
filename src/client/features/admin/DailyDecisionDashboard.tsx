import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowsClockwise,
  CheckCircle,
  Clock,
  Storefront,
  Table,
  Tray,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { StateView } from '../../components/ui/StateView';
import {
  ApiError,
  formatPct,
  formatQty,
  reportsApi,
  shiftsApi,
  type HourlyOrderBucketDto,
  type LowStockItemDto,
  type ShiftSummaryDto,
} from '../../lib/api';
import { formatDateTimeWib, formatRupiah } from '../../lib/format';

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

export function HourlyOrdersChart({
  title = 'Jam ramai pesanan hari ini (per jam)',
  buckets,
  emptyMessage = 'Belum ada pesanan per jam untuk ditampilkan hari ini.',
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
      ? `${title}. Total ${totalOrders} pesanan. Jam tersibuk ${peakBucket.label} dengan ${peakBucket.count} pesanan.`
      : `${title}. Belum ada pesanan.`;

  return (
    <figure className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <figcaption className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
          {title}
        </figcaption>
        {buckets.length > 0 ? (
          <Button
            variant="secondary"
            aria-expanded={showTable}
            aria-controls={tableId}
            onClick={() => setShowTable((prev) => !prev)}
          >
            <Table size={18} weight="regular" aria-hidden="true" />
            <span>{showTable ? 'Sembunyikan tabel' : 'Tampilkan tabel'}</span>
          </Button>
        ) : null}
      </div>

      {buckets.length === 0 ? (
        <p className="mt-4 text-[0.875rem] text-[var(--color-text-secondary)]">{emptyMessage}</p>
      ) : (
        <>
          <div className="mt-4 overflow-x-auto">
            <svg
              role="img"
              aria-label={svgSummaryLabel}
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="h-auto w-full min-w-[440px]"
            >
              <line
                x1={chartPaddingLeft}
                y1={baselineY}
                x2={chartWidth - chartPaddingRight}
                y2={baselineY}
                stroke="#78716C"
                strokeWidth="1.5"
              />
              <line
                x1={chartPaddingLeft}
                y1={chartPaddingTop}
                x2={chartPaddingLeft}
                y2={baselineY}
                stroke="#78716C"
                strokeWidth="1.5"
              />
              <text
                x={chartPaddingLeft - 8}
                y={chartPaddingTop + 5}
                textAnchor="end"
                fill="#57534E"
                fontSize="13"
              >
                {maxCount}
              </text>
              <text
                x={chartPaddingLeft - 8}
                y={baselineY + 4}
                textAnchor="end"
                fill="#57534E"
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
                      fill="#292524"
                    />
                    <text
                      x={centerX}
                      y={Math.max(16, y - 8)}
                      textAnchor="middle"
                      fill="#1C1917"
                      fontSize="13"
                      fontWeight="700"
                    >
                      {bucket.count}
                    </text>
                    <text
                      x={centerX}
                      y={baselineY + 24}
                      textAnchor="middle"
                      fill="#57534E"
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
            <table className="w-full min-w-[360px] border-collapse text-left text-[0.875rem]">
              <caption className="sr-only">Tabel data {title}</caption>
              <thead>
                <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                  <th scope="col" className="px-3 py-2.5">Jam</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Jumlah Pesanan</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Omzet</th>
                </tr>
              </thead>
              <tbody>
                {buckets.map((bucket) => (
                  <tr
                    key={`${bucket.hour}-${bucket.label}`}
                    className="border-b border-[var(--color-border-divider)] last:border-b-0"
                  >
                    <td className="px-3 py-2.5 font-medium text-[var(--color-text-primary)] tabular-nums">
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
        <span>Sesuai (Rp0)</span>
      </span>
    );
  }
  if (varianceRp < 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-destructive-text)] tabular-nums">
        <WarningCircle size={18} weight="fill" aria-hidden="true" />
        <span>Kurang {formatRupiah(Math.abs(varianceRp))}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-warning-text)] tabular-nums">
      <WarningCircle size={18} weight="fill" aria-hidden="true" />
      <span>Lebih {formatRupiah(varianceRp)}</span>
    </span>
  );
}

export function DailyDecisionDashboardView({
  summary,
  lowStockItems,
  latestShift,
}: DailyDecisionDashboardViewProps) {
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
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div>
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Ringkasan Harian
          </h1>
          <p className="mt-1 text-[0.875rem] text-[var(--color-text-secondary)]">
            Keuangan hari ini, bahan baku menipis, status shift kasir, dan jam ramai pesanan.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/reports"
            className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <span>Lihat laporan lengkap</span>
            <ArrowRight size={18} weight="regular" aria-hidden="true" />
          </Link>
          <Link
            to="/pos"
            className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-accent-pay)] px-4 text-[0.875rem] font-bold text-[var(--color-on-accent-pay)] hover:bg-[var(--color-accent-pay-pressed)]"
          >
            <Storefront size={18} weight="regular" aria-hidden="true" />
            <span>Buka layar kasir</span>
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Blok 1: Keuangan Hari Ini */}
        <section
          aria-labelledby="heading-daily-finance"
          className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-5 lg:col-span-7"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="heading-daily-finance"
              className="text-[1.125rem] font-bold text-[var(--color-text-primary)]"
            >
              Keuangan Hari Ini
            </h2>
            {hasTransactions ? (
              <p className="text-[0.875rem] font-medium text-[var(--color-text-secondary)] tabular-nums">
                {summary.orderCount} pesanan lunas
                {(summary.refundCount ?? 0) > 0
                  ? ` (${summary.refundCount} refund)`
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
              <p className="text-[0.9375rem] font-semibold text-[var(--color-text-primary)]">
                Belum ada transaksi hari ini.
              </p>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Buka shift di layar kasir untuk mulai mencatat penjualan, komisi ojol, dan laba kotor.
              </p>
              <Link
                to="/pos"
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <span>Buka kasir</span>
                <ArrowRight size={18} weight="regular" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <dl className="mt-4 space-y-2.5 text-[0.9375rem]">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Omzet Kotor</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.grossSalesRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Diskon</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {summary.discountRp > 0 ? formatRupiah(-summary.discountRp) : 'Rp0'}
                </dd>
              </div>
              {refundedSubtotalDeduction > 0 ? (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[var(--color-text-secondary)]">
                    Pengembalian Dana (subtotal)
                  </dt>
                  <dd className="font-semibold text-[var(--color-destructive-text)] tabular-nums">
                    {formatRupiah(-refundedSubtotalDeduction)}
                  </dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Estimasi Komisi Ojol</dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {summary.ojolCommissionRp > 0
                    ? formatRupiah(-summary.ojolCommissionRp)
                    : 'Rp0'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2.5">
                <dt className="font-bold text-[var(--color-text-primary)]">Omzet Bersih</dt>
                <dd className="font-bold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.netSalesRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Biaya Layanan</dt>
                <dd className="font-medium text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.serviceChargeRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">Pajak PB1</dt>
                <dd className="font-medium text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.taxRp)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--color-text-secondary)]">
                  Total HPP (snapshot transaksi)
                </dt>
                <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.totalCogsRp)}
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-4 border-t border-dashed border-[var(--color-border-control)] pt-3">
                <dt>
                  <span className="block text-[1rem] font-extrabold text-[var(--color-text-primary)]">
                    Laba Kotor
                  </span>
                  <span className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)] tabular-nums">
                    Margin kotor {formatPct(summary.grossMarginPct)}
                  </span>
                </dt>
                <dd className="text-[1.375rem] font-extrabold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(summary.grossProfitRp)}
                </dd>
              </div>
              {showRefundCashNote ? (
                <div className="flex items-center justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2.5 text-[0.8125rem]">
                  <dt className="text-[var(--color-text-secondary)]">
                    Total kas refund (termasuk layanan &amp; PB1)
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
          className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5 lg:col-span-5"
        >
          <h2
            id="heading-daily-shift"
            className="text-[1.125rem] font-bold text-[var(--color-text-primary)]"
          >
            Status Shift Kasir
          </h2>

          {!latestShift ? (
            <div className="mt-4 space-y-3">
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Belum ada shift kasir tercatat. Buka shift di layar kasir sebelum menerima pembayaran tunai.
              </p>
              <Link
                to="/admin/reports"
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <span>Riwayat shift</span>
              </Link>
            </div>
          ) : latestShift.status === 'OPEN' ? (
            <div className="mt-4 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-status-online-bg)] px-3 py-1.5 text-[0.8125rem] font-bold text-[var(--color-status-online-text)]">
                <Clock size={16} weight="fill" aria-hidden="true" />
                <span>Shift Aktif</span>
              </div>
              <dl className="space-y-2.5 text-[0.875rem]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Dibuka oleh</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)]">
                    {latestShift.openedByName ?? 'Kasir'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Waktu buka</dt>
                  <dd className="font-medium text-[var(--color-text-primary)] tabular-nums">
                    {formatDateTimeWib(latestShift.openedAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Modal awal</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.openingCashRp)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-[var(--color-border-divider)] pt-2.5">
                  <dt className="font-bold text-[var(--color-text-primary)]">
                    Ekspektasi kas laci
                  </dt>
                  <dd className="text-[1.0625rem] font-extrabold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.expectedCashRp)}
                  </dd>
                </div>
              </dl>
              <Link
                to="/admin/reports"
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <span>Lihat riwayat shift</span>
              </Link>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-3 py-1.5 text-[0.8125rem] font-bold text-[var(--color-text-primary)]">
                <CheckCircle size={16} weight="fill" aria-hidden="true" />
                <span>Shift Terakhir Ditutup</span>
              </div>
              <dl className="space-y-2.5 text-[0.875rem]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Ditutup oleh</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)]">
                    {latestShift.closedByName ?? latestShift.openedByName ?? 'Kasir'}
                  </dd>
                </div>
                {latestShift.closedAt ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-[var(--color-text-secondary)]">Waktu tutup</dt>
                    <dd className="font-medium text-[var(--color-text-primary)] tabular-nums">
                      {formatDateTimeWib(latestShift.closedAt)}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Ekspektasi kas</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.expectedCashRp)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-secondary)]">Kas fisik</dt>
                  <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatRupiah(latestShift.actualCashRp ?? 0)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-[var(--color-border-divider)] pt-2.5">
                  <dt className="font-bold text-[var(--color-text-primary)]">Selisih</dt>
                  <dd>{renderShiftVariance(latestShift.varianceRp ?? 0)}</dd>
                </div>
                {latestShift.notes ? (
                  <div className="pt-1">
                    <dt className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                      Catatan penutup
                    </dt>
                    <dd className="mt-0.5 text-[0.875rem] text-[var(--color-text-primary)]">
                      {latestShift.notes}
                    </dd>
                  </div>
                ) : null}
              </dl>
              <Link
                to="/admin/reports"
                className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <span>Lihat riwayat shift</span>
              </Link>
            </div>
          )}
        </section>
      </div>

      {/* Blok 2: Bahan Menipis Perlu Dibeli Hari Ini */}
      <section
        aria-labelledby="heading-low-stock"
        className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="heading-low-stock"
              className="text-[1.125rem] font-bold text-[var(--color-text-primary)]"
            >
              Bahan Menipis Perlu Dibeli Hari Ini
            </h2>
            <p className="mt-0.5 text-[0.875rem] text-[var(--color-text-secondary)]">
              Daftar bahan baku dan sub-resep dengan stok di bawah atau sama dengan batas minimum.
            </p>
          </div>
          {lowStockItems.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--color-warning-bg)] px-3 py-1.5 text-[0.8125rem] font-bold text-[var(--color-warning-text)] tabular-nums">
              <WarningCircle size={16} weight="fill" aria-hidden="true" />
              <span>{lowStockItems.length} bahan menipis</span>
            </span>
          ) : null}
        </div>

        {lowStockItems.length === 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4">
            <div className="flex items-center gap-2.5 text-[0.875rem] text-[var(--color-text-primary)]">
              <CheckCircle
                size={20}
                weight="fill"
                aria-hidden="true"
                className="shrink-0 text-[var(--color-accent-pay)]"
              />
              <span>
                Semua stok bahan baku berada di atas batas minimum. Tidak ada belanja mendesak hari ini.
              </span>
            </div>
            <Link
              to="/admin/inventory"
              className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              Kelola stok
            </Link>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left text-[0.875rem]">
              <thead>
                <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                  <th scope="col" className="px-3 py-2.5">Bahan</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Kekurangan</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Stok Saat Ini / Min</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Aksi</th>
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
                      <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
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
                        className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        Stok Masuk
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
        title="Jam ramai pesanan hari ini (per jam)"
        buckets={summary.hourlyOrderCounts}
      />
    </div>
  );
}

export function DailyDecisionDashboard() {
  const [summary, setSummary] = useState<DailyDecisionDashboardSummary | null>(null);
  const [lowStockItems, setLowStockItems] = useState<LowStockItemDto[]>([]);
  const [latestShift, setLatestShift] = useState<ShiftSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reqSeqRef = useRef(0);

  useEffect(() => {
    document.title = 'Ringkasan Harian | POS01';
  }, []);

  const loadDashboard = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const [summaryRes, inventoryRes, shiftRes] = await Promise.all([
        reportsApi.getSummary(),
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
      setSummary(summaryRes);
      setLowStockItems(inventoryRes.lowStockItems);
      setLatestShift(resolvedShift);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(
        getErrorMessage(err, 'Terjadi gangguan saat memuat data ringkasan harian.'),
      );
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  if (loading) {
    return (
      <div className="space-y-6">
        <header className="border-b border-[var(--color-border-divider)] pb-4">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Ringkasan Harian
          </h1>
        </header>
        <StateView status="loading" title="Memuat ringkasan harian..." />
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="space-y-6">
        <header className="border-b border-[var(--color-border-divider)] pb-4">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Ringkasan Harian
          </h1>
        </header>
        <StateView
          status="error"
          title="Ringkasan harian gagal dimuat."
          description={error || 'Data ringkasan belum tersedia.'}
          actionLabel="Coba lagi"
          onAction={() => void loadDashboard()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button variant="secondary" onClick={() => void loadDashboard()}>
          <ArrowsClockwise size={18} weight="regular" aria-hidden="true" />
          <span>Muat ulang</span>
        </Button>
      </div>
      <DailyDecisionDashboardView
        summary={summary}
        lowStockItems={lowStockItems}
        latestShift={latestShift}
      />
    </div>
  );
}
