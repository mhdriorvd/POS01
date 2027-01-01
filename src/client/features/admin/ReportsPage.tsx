import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowsClockwise,
  CheckCircle,
  Clock,
  DownloadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { StateView } from '../../components/ui/StateView';
import {
  ApiError,
  formatPct,
  formatQty,
  formatWacPerUnit,
  reportsApi,
  type FinancialSummaryDto,
  type InventoryReportDto,
  type ProductPerformanceReportDto,
  type ReportExportType,
  type ShiftReportDto,
  type ShiftSummaryDto,
} from '../../lib/api';
import { countLabel, formatDateTimeWib, formatRupiah } from '../../lib/format';
import { DailySalesTrend } from './DailySalesTrend';
import { HourlyOrdersChart } from './DailyDecisionDashboard';
import { ProfitLossList } from './ProfitLossList';
import { SalesHeadline } from './SalesHeadline';
import type { OrderType, PaymentMethod } from '../../../shared/types';
import { pageTitle } from '../../../shared/brand';
import {
  formatDateRange,
  getTodayWibDateSlug,
  isDateSlug,
  monthRange,
  previousRange,
  shiftDateSlug,
} from './reportDates';

type ReportTab = 'financial' | 'products' | 'inventory' | 'shifts';
type DateRange = { from: string; to: string };
type PresetKey = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'last-month';

const TABS: { id: ReportTab; label: string }[] = [
  { id: 'financial', label: 'Finance & payments' },
  { id: 'products', label: 'Menu & combo performance' },
  { id: 'inventory', label: 'Inventory & waste' },
  { id: 'shifts', label: 'Cashier shift history' },
];

const PAYMENT_METHOD_ORDER: { key: PaymentMethod; label: string }[] = [
  { key: 'CASH', label: 'Cash' },
  { key: 'QRIS_POS', label: 'Cashier QRIS' },
  { key: 'QRIS_TABLE', label: 'Table QRIS' },
  { key: 'CARD', label: 'Debit/credit card' },
  { key: 'TRANSFER', label: 'Bank transfer' },
  { key: 'GOFOOD_SETTLEMENT', label: 'GoFood settlement' },
  { key: 'GRABFOOD_SETTLEMENT', label: 'GrabFood settlement' },
  { key: 'SHOPEEFOOD_SETTLEMENT', label: 'ShopeeFood settlement' },
];

const ORDER_TYPE_ORDER: { key: OrderType; label: string }[] = [
  { key: 'DINE_IN', label: 'Dine in' },
  { key: 'TAKEAWAY', label: 'Takeaway' },
  { key: 'DELIVERY', label: 'Delivery' },
];

const SOURCE_ORDER: { key: 'POS' | 'QR'; label: string }[] = [
  { key: 'POS', label: 'POS cashier' },
  { key: 'QR', label: 'Table QR' },
];

const CSV_EXPORT_LABELS: Record<ReportExportType, string> = {
  orders: 'Download transactions CSV',
  products: 'Download menu CSV',
  inventory: 'Download stock CSV',
  waste: 'Download waste CSV',
  shifts: 'Download shifts CSV',
};

/** The downloads that belong to each tab, in the order they are offered. */
const TAB_EXPORTS: Record<ReportTab, ReportExportType[]> = {
  financial: ['orders'],
  products: ['products'],
  inventory: ['inventory', 'waste'],
  shifts: ['shifts'],
};

const PRODUCT_TYPE_LABELS: Record<string, string> = {
  REGULAR: 'Regular',
  COMBO: 'Combo',
  ADDON: 'Add-on',
  CUSTOM: 'Custom',
};

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
];

function presetRange(preset: PresetKey, today: string): DateRange {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const yesterday = shiftDateSlug(today, -1);
      return { from: yesterday, to: yesterday };
    }
    case '7d':
      return { from: shiftDateSlug(today, -6), to: today };
    case '30d':
      return { from: shiftDateSlug(today, -29), to: today };
    case 'month':
      return { from: monthRange(today, 0).from, to: today };
    case 'last-month':
      return monthRange(today, -1);
  }
}

function parseTab(value: string | null): ReportTab {
  return TABS.find((tab) => tab.id === value)?.id ?? 'financial';
}

/** A usable `?from=&to=` pair, or the single day `today` when either end is unusable. */
function parseRange(from: string | null, to: string | null, today: string): DateRange {
  if (isDateSlug(from) && isDateSlug(to) && from <= to) return { from, to };
  return { from: today, to: today };
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function renderVarianceBadge(varianceRp: number) {
  if (varianceRp === 0) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-status-online-text)] tabular-nums">
        <CheckCircle size={16} weight="fill" aria-hidden="true" />
        <span>Matches (Rp0)</span>
      </span>
    );
  }
  if (varianceRp < 0) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-destructive-text)] tabular-nums">
        <WarningCircle size={16} weight="fill" aria-hidden="true" />
        <span>Short {formatRupiah(Math.abs(varianceRp))}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-warning-text)] tabular-nums">
      <WarningCircle size={16} weight="fill" aria-hidden="true" />
      <span>Over {formatRupiah(varianceRp)}</span>
    </span>
  );
}

/** Cash put in and taken out of the drawer; a side with nothing moved is left out, a dash if both are. */
function formatCashMovement(cashInRp: number, cashOutRp: number): string {
  const parts: string[] = [];
  if (cashInRp > 0) parts.push(`+${formatRupiah(cashInRp)}`);
  if (cashOutRp > 0) parts.push(`-${formatRupiah(cashOutRp)}`);
  return parts.length > 0 ? parts.join(' / ') : '-';
}

/** `part` as a percentage of `whole`, to one decimal; a dash when there is nothing to share. */
function formatShare(part: number, whole: number): string {
  if (!(whole > 0)) return '-';
  return formatPct(Math.round((part / whole) * 1000) / 10);
}

function PaymentMethodTable({ summary }: { summary: FinancialSummaryDto }) {
  // Shares are of the money that came in, so a method with a net refund does not shrink the others
  const positiveTotalRp = PAYMENT_METHOD_ORDER.reduce(
    (sum, pm) => sum + Math.max(0, summary.byPaymentMethod[pm.key] ?? 0),
    0,
  );

  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[420px] border-collapse text-left text-body">
        <thead>
          <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
            <th scope="col" className="px-3 py-2">Payment method</th>
            <th scope="col" className="px-3 py-2 text-right">Payments</th>
            <th scope="col" className="px-3 py-2 text-right">Share</th>
            <th scope="col" className="px-3 py-2 text-right">Net amount</th>
          </tr>
        </thead>
        <tbody>
          {PAYMENT_METHOD_ORDER.map((pm) => {
            const amountRp = summary.byPaymentMethod[pm.key] ?? 0;
            const paymentCount = summary.paymentMethodCounts[pm.key] ?? 0;
            return (
              <tr
                key={pm.key}
                className={[
                  'border-b border-[var(--color-border-divider)] last:border-b-0',
                  paymentCount === 0
                    ? 'text-[var(--color-text-secondary)]'
                    : 'text-[var(--color-text-primary)]',
                ].join(' ')}
              >
                <td className="px-3 py-2.5 font-semibold">{pm.label}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{paymentCount}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {/* No share for a method with nothing paid in, or only refunds */}
                  {amountRp > 0 ? formatShare(amountRp, positiveTotalRp) : '-'}
                </td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                  {formatRupiah(amountRp)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OrderTypeTable({ summary }: { summary: FinancialSummaryDto }) {
  const totalOrders = ORDER_TYPE_ORDER.reduce(
    (sum, item) => sum + summary.byOrderType[item.key].orderCount,
    0,
  );

  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[420px] border-collapse text-left text-body">
        <thead>
          <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
            <th scope="col" className="px-3 py-2">Type</th>
            <th scope="col" className="px-3 py-2 text-right">Orders</th>
            <th scope="col" className="px-3 py-2 text-right">Share</th>
            <th scope="col" className="px-3 py-2 text-right">Subtotal</th>
            <th scope="col" className="px-3 py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {ORDER_TYPE_ORDER.map((item) => {
            const entry = summary.byOrderType[item.key];
            return (
              <tr
                key={item.key}
                className="border-b border-[var(--color-border-divider)] last:border-b-0"
              >
                <td className="px-3 py-2.5 font-semibold">{item.label}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{entry.orderCount}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {formatShare(entry.orderCount, totalOrders)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {formatRupiah(entry.subtotalRp)}
                </td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                  {formatRupiah(entry.totalRp)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CsvDownloads({
  types,
  downloading,
  onDownload,
}: {
  types: ReportExportType[];
  downloading: ReportExportType | null;
  onDownload: (type: ReportExportType) => void;
}) {
  return (
    <div className="mb-4 flex flex-wrap justify-end gap-2">
      {types.map((type) => (
        <Button
          key={type}
          variant="secondary"
          disabled={downloading !== null}
          onClick={() => onDownload(type)}
        >
          <DownloadSimple size={18} weight="regular" aria-hidden="true" />
          <span>{downloading === type ? 'Downloading...' : CSV_EXPORT_LABELS[type]}</span>
        </Button>
      ))}
    </div>
  );
}

function ActiveShiftCard({ shift }: { shift: ShiftSummaryDto }) {
  return (
    <div className="rounded-[var(--radius-lg)] bg-[var(--color-surface-receipt)] p-4 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--color-status-online-bg)] px-3 py-1 text-meta font-bold text-[var(--color-status-online-text)]">
          <Clock size={16} weight="fill" aria-hidden="true" />
          <span>Current open shift</span>
        </span>
        <span className="text-body text-[var(--color-text-secondary)] tabular-nums">
          Opened {formatDateTimeWib(shift.openedAt)}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-3 text-body sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-[var(--color-text-secondary)]">Opened by</dt>
          <dd className="font-semibold text-[var(--color-text-primary)]">
            {shift.openedByName ?? 'Cashier'}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-text-secondary)]">Opening cash</dt>
          <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(shift.openingCashRp)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-text-secondary)]">Cash sales</dt>
          <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(shift.cashSalesRp)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-text-secondary)]">Expected cash in drawer</dt>
          <dd className="font-extrabold text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(shift.expectedCashRp)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function ReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const todaySlug = getTodayWibDateSlug();
  // The URL is the source of truth for the tab and the applied range, so a link such as
  // ?tab=shifts&from=...&to=... opens exactly that view and a reload keeps it.
  const activeTab = parseTab(searchParams.get('tab'));
  const { from: rangeFrom, to: rangeTo } = parseRange(
    searchParams.get('from'),
    searchParams.get('to'),
    todaySlug,
  );
  const activeRange = useMemo<DateRange>(
    () => ({ from: rangeFrom, to: rangeTo }),
    [rangeFrom, rangeTo],
  );
  const tabRefs = useRef<Partial<Record<ReportTab, HTMLButtonElement | null>>>({});

  const [draftFrom, setDraftFrom] = useState(rangeFrom);
  const [draftTo, setDraftTo] = useState(rangeTo);
  const [filterError, setFilterError] = useState('');

  // When the applied range changes from outside (the URL, not this form), the date fields
  // follow it. Adjusting state while rendering avoids a frame with stale dates.
  const [syncedRangeKey, setSyncedRangeKey] = useState(`${rangeFrom}|${rangeTo}`);
  if (syncedRangeKey !== `${rangeFrom}|${rangeTo}`) {
    setSyncedRangeKey(`${rangeFrom}|${rangeTo}`);
    setDraftFrom(rangeFrom);
    setDraftTo(rangeTo);
    setFilterError('');
  }

  const [summary, setSummary] = useState<FinancialSummaryDto | null>(null);
  // The days just before the range, to compare with. Null when they could not be loaded.
  const [previousSummary, setPreviousSummary] = useState<FinancialSummaryDto | null>(null);
  const [products, setProducts] = useState<ProductPerformanceReportDto | null>(null);
  const [inventory, setInventory] = useState<InventoryReportDto | null>(null);
  const [shifts, setShifts] = useState<ShiftReportDto | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [csvDownloading, setCsvDownloading] = useState<ReportExportType | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    document.title = pageTitle('Reports');
  }, []);

  const loadReports = useCallback(async (range: DateRange) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const [summaryRes, productsRes, inventoryRes, shiftsRes, previousRes] = await Promise.all([
        reportsApi.getSummary(range),
        reportsApi.getProducts(range),
        reportsApi.getInventory(range),
        reportsApi.getShifts(range),
        // A comparison is a bonus: when it fails the report still opens, just without it
        reportsApi.getSummary(previousRange(range.from, range.to)).catch(() => null),
      ]);
      if (seq !== reqSeqRef.current) return;
      setSummary(summaryRes);
      setPreviousSummary(previousRes);
      setProducts(productsRes);
      setInventory(inventoryRes);
      setShifts(shiftsRes);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(getErrorMessage(err, "Couldn't calculate the report because of a server problem."));
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadReports(activeRange);
  }, [activeRange, loadReports]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    selectTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  }

  function writeUrl(tab: ReportTab, range: DateRange) {
    setSearchParams({ tab, from: range.from, to: range.to }, { replace: true });
  }

  function selectTab(tab: ReportTab) {
    // A download notice belongs to the tab it came from
    setBanner(null);
    writeUrl(tab, activeRange);
  }

  function applyQuickRange(preset: PresetKey) {
    const range = presetRange(preset, getTodayWibDateSlug());
    setBanner(null);
    setFilterError('');
    setDraftFrom(range.from);
    setDraftTo(range.to);
    writeUrl(activeTab, range);
  }

  function handleApplyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    if (!isDateSlug(draftFrom) || !isDateSlug(draftTo)) {
      setFilterError('Enter a start date and an end date before applying the filter.');
      return;
    }
    if (draftFrom > draftTo) {
      setFilterError("The start date can't be later than the end date.");
      return;
    }
    setFilterError('');
    writeUrl(activeTab, { from: draftFrom, to: draftTo });
  }

  async function handleDownloadCsv(type: ReportExportType) {
    setBanner(null);
    setCsvDownloading(type);
    try {
      const { filename } = await reportsApi.downloadCsv(type, activeRange);
      setBanner({ kind: 'success', text: `CSV downloaded: ${filename}` });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, "Couldn't download the CSV file. Try again."),
      });
    } finally {
      setCsvDownloading(null);
    }
  }

  const hasUnappliedDates = draftFrom !== activeRange.from || draftTo !== activeRange.to;

  // Only said when the days before the range were loaded, so it never names a comparison that is
  // not on screen
  const previous = previousRange(activeRange.from, activeRange.to);
  const comparedWith = previousSummary
    ? `, compared with ${formatDateRange(previous.from, previous.to)}`
    : '';

  const hasFinancialActivity =
    summary !== null &&
    (summary.orderCount > 0 || summary.refundCount > 0 || summary.refundsRp > 0);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div>
          <h1 className="text-heading font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Reports
          </h1>
        </div>
        <Button variant="secondary" onClick={() => void loadReports(activeRange)}>
          <ArrowsClockwise size={18} weight="regular" aria-hidden="true" />
          <span>Reload</span>
        </Button>
      </header>

      {/* Filter Tanggal */}
      <section
        aria-label="Report date range filter"
        className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)]"
      >
        <form onSubmit={handleApplyFilter} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
            <LabeledInput
              id="report-from"
              type="date"
              label="From date"
              value={draftFrom}
              onChange={(e) => setDraftFrom(e.target.value)}
            />
            <LabeledInput
              id="report-to"
              type="date"
              label="To date"
              value={draftTo}
              onChange={(e) => setDraftTo(e.target.value)}
            />
            <Button type="submit" variant="primary" className="lg:self-end">
              Apply
            </Button>
          </div>

          <div
            role="group"
            aria-label="Quick date ranges"
            className="flex flex-wrap gap-2"
          >
            {PRESETS.map((preset) => {
              // A preset is pressed only while the applied range is exactly its range
              const presetDates = presetRange(preset.key, todaySlug);
              const pressed =
                presetDates.from === activeRange.from && presetDates.to === activeRange.to;
              return (
                <button
                  key={preset.key}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => applyQuickRange(preset.key)}
                  className={[
                    'pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] px-4 py-2 text-body leading-tight whitespace-nowrap transition-colors',
                    pressed
                      ? 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                      : 'bg-[var(--color-surface-subtle)] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                  ].join(' ')}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {filterError ? (
            <p
              role="alert"
              className="inline-flex items-center gap-1.5 text-body font-semibold text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="shrink-0" />
              <span>{filterError}</span>
            </p>
          ) : hasUnappliedDates ? (
            <p className="text-body text-[var(--color-text-secondary)]">
              Press Apply to show these dates.
            </p>
          ) : null}
        </form>

        <p
          aria-live="polite"
          className="mt-3 text-body font-semibold text-[var(--color-text-primary)] tabular-nums"
        >
          {`Showing ${formatDateRange(activeRange.from, activeRange.to)}${comparedWith}`}
        </p>
      </section>

      {/* Tab Navigasi */}
      <div className="border-b border-[var(--color-border-divider)]">
        {/* One row that scrolls sideways when it does not fit, so the underline always sits on the
            divider line. -mb-px lays the 3px underline over that line instead of above it; it is
            on this row and not on the tabs, because a scrolling box would clip the tabs' overhang. */}
        <div
          role="tablist"
          aria-label="Report category"
          className="-mb-px flex flex-nowrap gap-x-2 overflow-x-auto"
        >
          {TABS.map((tab, index) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`report-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`report-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={[
                  // The focus ring is drawn inside the tab, where the scrolling row cannot clip it
                  'pressable inline-flex min-h-[48px] shrink-0 items-center justify-center border-b-[3px] px-4 text-body whitespace-nowrap transition-colors focus-visible:outline-offset-[-3px]',
                  selected
                    ? 'border-[var(--color-ink)] font-bold text-[var(--color-text-primary)]'
                    : 'border-transparent font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]',
                ].join(' ')}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {banner ? (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={[
            'flex items-center gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-body font-semibold',
            banner.kind === 'error'
              ? 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
              : 'border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
          ].join(' ')}
        >
          {banner.kind === 'error' ? (
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="shrink-0" />
          ) : (
            <CheckCircle size={18} weight="fill" aria-hidden="true" className="shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      ) : null}

      {/* Panel Isi */}
      <div
        id={`report-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`report-tab-${activeTab}`}
        tabIndex={0}
      >
        {!loading && !error ? (
          <CsvDownloads
            types={TAB_EXPORTS[activeTab]}
            downloading={csvDownloading}
            onDownload={(type) => void handleDownloadCsv(type)}
          />
        ) : null}
        {loading ? (
          <StateView status="loading" title="Calculating sales and cost of goods..." />
        ) : error ? (
          <StateView
            status="error"
            title="Couldn't calculate the report because of a server problem."
            description={error}
            actionLabel="Reload report"
            onAction={() => void loadReports(activeRange)}
          />
        ) : activeTab === 'financial' && summary ? (
          !hasFinancialActivity ? (
            <StateView
              status="empty"
              title="No transactions in this date range. Change the date filter or open a shift at the cashier."
              description={`Current range: ${formatDateRange(activeRange.from, activeRange.to)}.`}
            />
          ) : (
            <div className="space-y-6">
              <SalesHeadline
                current={{ netSalesRp: summary.netSalesRp, orderCount: summary.orderCount }}
                previous={
                  previousSummary
                    ? {
                        figures: {
                          netSalesRp: previousSummary.netSalesRp,
                          orderCount: previousSummary.orderCount,
                        },
                        label: 'previous period',
                        emptyText: 'No sales in the previous period',
                        previousCaption: 'Previous period',
                      }
                    : null
                }
              />

              {/* Side by side only where the payment table (4 columns) has room for every column */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                {/* Laba Rugi */}
                <section
                  aria-labelledby="heading-report-pnl"
                  className="rounded-[var(--radius-lg)] bg-[var(--color-surface-receipt)] p-5 shadow-[var(--shadow-card)] xl:col-span-5"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2
                      id="heading-report-pnl"
                      className="text-title font-bold text-[var(--color-text-primary)]"
                    >
                      Profit and loss summary
                    </h2>
                    <span className="text-body text-[var(--color-text-secondary)] tabular-nums">
                      {countLabel(summary.orderCount, 'paid order')}
                      {summary.refundCount > 0 ? ` (${countLabel(summary.refundCount, 'refund')})` : ''}
                    </span>
                  </div>
                  <ProfitLossList summary={summary} />
                </section>

                {/* Metode Pembayaran */}
                <section
                  aria-labelledby="heading-report-payments"
                  className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)] xl:col-span-7"
                >
                  <h2
                    id="heading-report-payments"
                    className="text-title font-bold text-[var(--color-text-primary)]"
                  >
                    Payment method breakdown
                  </h2>
                  <PaymentMethodTable summary={summary} />
                </section>
              </div>

              {/* Per Tipe Pesanan & Sumber: one full-width card each, so the Subtotal and Total
                  columns are never pushed out of a half-width card */}
              <section
                aria-labelledby="heading-report-order-type"
                className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
              >
                <h2
                  id="heading-report-order-type"
                  className="text-title font-bold text-[var(--color-text-primary)]"
                >
                  Sales by order type
                </h2>
                <OrderTypeTable summary={summary} />
              </section>

              <section
                aria-labelledby="heading-report-source"
                className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
              >
                <h2
                  id="heading-report-source"
                  className="text-title font-bold text-[var(--color-text-primary)]"
                >
                  Sales by order source
                </h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[340px] border-collapse text-left text-body">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2">Source</th>
                        <th scope="col" className="px-3 py-2 text-right">Orders</th>
                        <th scope="col" className="px-3 py-2 text-right">Subtotal</th>
                        <th scope="col" className="px-3 py-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {SOURCE_ORDER.map((item) => {
                        const entry = summary.bySource[item.key];
                        return (
                          <tr
                            key={item.key}
                            className="border-b border-[var(--color-border-divider)] last:border-b-0"
                          >
                            <td className="px-3 py-2.5 font-semibold">{item.label}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {entry.orderCount}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {formatRupiah(entry.subtotalRp)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                              {formatRupiah(entry.totalRp)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {summary.dailyBuckets.length >= 2 ? (
                <DailySalesTrend
                  buckets={summary.dailyBuckets}
                  from={activeRange.from}
                  to={activeRange.to}
                />
              ) : null}

              <HourlyOrdersChart
                title="Orders by hour in this date range"
                buckets={summary.hourlyOrderCounts}
                emptyMessage="No hourly orders in this date range yet."
              />
            </div>
          )
        ) : activeTab === 'products' && products ? (
          products.items.length === 0 ? (
            <StateView
              status="empty"
              title="No menu sales in this date range."
              description="Change the date range or ring up a sale on the cashier screen."
            />
          ) : (
            <section className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]">
              <h2 className="text-title font-bold text-[var(--color-text-primary)]">
                Menu & combo performance
              </h2>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-body">
                  <thead>
                    <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                      <th scope="col" className="px-3 py-2.5">Menu / combo</th>
                      <th scope="col" className="px-3 py-2.5">Type</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Qty sold</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Sales</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Cost of goods</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Gross profit</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Margin %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.items.map((item, idx) => (
                      <tr
                        key={`${item.productId ?? 'custom'}-${item.productName}-${idx}`}
                        className="border-b border-[var(--color-border-divider)] last:border-b-0"
                      >
                        <td className="px-3 py-3 font-semibold text-[var(--color-text-primary)]">
                          {item.productName}
                        </td>
                        <td className="px-3 py-3 text-[var(--color-text-secondary)]">
                          {PRODUCT_TYPE_LABELS[item.productType] ?? item.productType}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatQty(item.qtySold)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatRupiah(item.grossSalesRp)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatRupiah(item.totalCogsRp)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">
                          {formatRupiah(item.grossProfitRp)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">
                          {formatPct(item.marginPct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )
        ) : activeTab === 'inventory' && inventory ? (
          <div className="space-y-6">
            {/* Ringkasan Nilai Stok */}
            <section className="rounded-[var(--radius-lg)] bg-[var(--color-surface-receipt)] p-5 shadow-[var(--shadow-card)]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-title font-bold text-[var(--color-text-primary)]">
                    Current total inventory value
                  </h2>
                  <p className="mt-0.5 text-body text-[var(--color-text-secondary)]">
                    Current stock multiplied by the cost per unit.
                  </p>
                </div>
                <p className="text-heading font-extrabold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(inventory.totalInventoryValuationRp)}
                </p>
              </div>
            </section>

            {/* Bahan Menipis */}
            <section className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]">
              <h2 className="text-title font-bold text-[var(--color-text-primary)]">
                Low-stock ingredients
              </h2>
              {inventory.lowStockItems.length === 0 ? (
                <p className="mt-3 text-body text-[var(--color-text-secondary)]">
                  Every ingredient is above its minimum stock.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[540px] border-collapse text-left text-body">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">Ingredient</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Shortfall</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Stock / min</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventory.lowStockItems.map((item) => (
                        <tr
                          key={item.id}
                          className="border-b border-[var(--color-border-divider)] last:border-b-0"
                        >
                          <td className="px-3 py-2.5">
                            <p className="font-semibold">{item.name}</p>
                            <p className="font-mono-code text-meta text-[var(--color-text-secondary)]">
                              {item.sku}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-[var(--color-warning-text)] tabular-nums">
                            {formatQty(item.deficitQty)} {item.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(item.currentStock)} / {formatQty(item.minStock)} {item.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right">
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

            {/* Valuasi Bahan */}
            <section className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]">
              <h2 className="text-title font-bold text-[var(--color-text-primary)]">
                Ingredient stock value
              </h2>
              {inventory.ingredientsValuation.length === 0 ? (
                <p className="mt-3 text-body text-[var(--color-text-secondary)]">
                  No active ingredients yet.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse text-left text-body">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">SKU</th>
                        <th scope="col" className="px-3 py-2.5">Ingredient</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Stock</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Min level</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Cost per unit</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Stock value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventory.ingredientsValuation.map((item) => (
                        <tr
                          key={item.id}
                          className="border-b border-[var(--color-border-divider)] last:border-b-0"
                        >
                          <td className="px-3 py-2.5 font-mono-code text-meta">
                            {item.sku}
                          </td>
                          <td className="px-3 py-2.5 font-semibold">{item.name}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(item.currentStock)} {item.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(item.minStock)} {item.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatWacPerUnit(item.wacCostMicros, item.baseUnit)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                            {formatRupiah(item.valuationRp)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Catatan Waste */}
            <section className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-title font-bold text-[var(--color-text-primary)]">
                  Waste log
                </h2>
                <span className="text-body font-semibold text-[var(--color-text-secondary)] tabular-nums">
                  {countLabel(inventory.wasteSummary.totalEvents, 'incident')}, total{' '}
                  {formatRupiah(inventory.wasteSummary.totalCostRp)}
                </span>
              </div>
              {inventory.wasteSummary.items.length === 0 ? (
                <p className="mt-3 text-body text-[var(--color-text-secondary)]">
                  No waste recorded in this date range.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-left text-body">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">Ingredient</th>
                        <th scope="col" className="px-3 py-2.5">Time</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Quantity</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Loss value</th>
                        <th scope="col" className="px-3 py-2.5">Staff</th>
                        <th scope="col" className="px-3 py-2.5">Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventory.wasteSummary.items.map((w) => (
                        <tr
                          key={w.id}
                          className="border-b border-[var(--color-border-divider)] last:border-b-0"
                        >
                          <td className="px-3 py-2.5 font-semibold">{w.ingredientName}</td>
                          <td className="px-3 py-2.5 tabular-nums">
                            {formatDateTimeWib(w.createdAt)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(w.qtyLost)} {w.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[var(--color-destructive-text)] tabular-nums">
                            {formatRupiah(w.totalCostRp)}
                          </td>
                          <td className="px-3 py-2.5">{w.userName ?? '-'}</td>
                          <td className="px-3 py-2.5 text-[var(--color-text-secondary)]">
                            {w.notes || '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Catatan Stok Opname */}
            <section className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-title font-bold text-[var(--color-text-primary)]">
                  Stock count log
                </h2>
                <span className="text-body font-semibold text-[var(--color-text-secondary)] tabular-nums">
                  {countLabel(inventory.opnameSummary.totalEvents, 'adjustment')}
                </span>
              </div>
              {inventory.opnameSummary.items.length === 0 ? (
                <p className="mt-3 text-body text-[var(--color-text-secondary)]">
                  No stock counts in this date range.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-left text-body">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">Ingredient</th>
                        <th scope="col" className="px-3 py-2.5">Time</th>
                        <th scope="col" className="px-3 py-2.5 text-right">System</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Actual</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Difference</th>
                        <th scope="col" className="px-3 py-2.5">Staff</th>
                        <th scope="col" className="px-3 py-2.5">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventory.opnameSummary.items.map((op) => (
                        <tr
                          key={op.id}
                          className="border-b border-[var(--color-border-divider)] last:border-b-0"
                        >
                          <td className="px-3 py-2.5 font-semibold">{op.ingredientName}</td>
                          <td className="px-3 py-2.5 tabular-nums">
                            {formatDateTimeWib(op.createdAt)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(op.systemQty)} {op.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(op.actualQty)} {op.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                            {op.diffQty > 0 ? `+${formatQty(op.diffQty)}` : formatQty(op.diffQty)}{' '}
                            {op.baseUnit}
                          </td>
                          <td className="px-3 py-2.5">{op.userName ?? '-'}</td>
                          <td className="px-3 py-2.5 text-[var(--color-text-secondary)]">
                            {op.reason || '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : activeTab === 'shifts' && shifts ? (
          !shifts.activeShift && shifts.shifts.length === 0 ? (
            <StateView
              status="empty"
              title="No cashier shifts in this date range."
              description="Change the date filter or open a shift on the cashier screen."
            />
          ) : (
            <div className="space-y-5">
              {shifts.activeShift ? <ActiveShiftCard shift={shifts.activeShift} /> : null}
              <section className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]">
                <h2 className="text-title font-bold text-[var(--color-text-primary)]">
                  Cashier shift history
                </h2>
                {shifts.shifts.length === 0 ? (
                  <p className="mt-3 text-body text-[var(--color-text-secondary)]">
                    No shifts were closed in this date range.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[960px] border-collapse text-left text-body">
                      <thead>
                        <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
                          <th scope="col" className="px-3 py-2.5">Status</th>
                          <th scope="col" className="px-3 py-2.5">Opened by</th>
                          <th scope="col" className="px-3 py-2.5">Closed by</th>
                          <th scope="col" className="px-3 py-2.5">Opened / closed</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Opening cash</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Cash</th>
                          <th scope="col" className="px-3 py-2.5 text-right">In / out</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Refund</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Expected</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Counted cash</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Difference</th>
                          <th scope="col" className="px-3 py-2.5">Note</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shifts.shifts.map((shift) => (
                          <tr
                            key={shift.id}
                            className="border-b border-[var(--color-border-divider)] last:border-b-0"
                          >
                            <td className="px-3 py-3 font-semibold">
                              {shift.status === 'OPEN' ? 'Open' : 'Closed'}
                            </td>
                            <td className="px-3 py-3">{shift.openedByName ?? '-'}</td>
                            <td className="px-3 py-3">{shift.closedByName ?? '-'}</td>
                            <td className="px-3 py-3 tabular-nums">
                              <p>{formatDateTimeWib(shift.openedAt)}</p>
                              {shift.closedAt ? (
                                <p className="text-meta text-[var(--color-text-secondary)]">
                                  to {formatDateTimeWib(shift.closedAt)}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums">
                              {formatRupiah(shift.openingCashRp)}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums">
                              {formatRupiah(shift.cashSalesRp)}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums">
                              {formatCashMovement(shift.cashInRp, shift.cashOutRp)}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums">
                              {formatRupiah(shift.cashRefundsRp)}
                            </td>
                            <td className="px-3 py-3 text-right font-semibold tabular-nums">
                              {formatRupiah(shift.expectedCashRp)}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums">
                              {shift.actualCashRp !== null
                                ? formatRupiah(shift.actualCashRp)
                                : '-'}
                            </td>
                            <td className="px-3 py-3 text-right">
                              {shift.varianceRp !== null
                                ? renderVarianceBadge(shift.varianceRp)
                                : '-'}
                            </td>
                            <td className="px-3 py-3 text-[var(--color-text-secondary)]">
                              {shift.notes || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )
        ) : null}
      </div>
    </div>
  );
}
