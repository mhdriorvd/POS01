import {
  useCallback,
  useEffect,
  useId,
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
  Table,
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
import { groupCategories, type CategoryGroup } from './categoryGroups';
import { CHART_SERIES_COLORS } from './chartColors';
import { DailySalesTrend } from './DailySalesTrend';
import { HourlyOrdersChart } from './DailyDecisionDashboard';
import { ChangeText, DonutChart, type DonutSlice } from './DonutChart';
import { PairedBarChart, type PairedBarRow } from './PairedBarChart';
import { ProfitLossList } from './ProfitLossList';
import { formatShare } from './reportChange';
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

function PaymentMethodTable({ summary }: { summary: FinancialSummaryDto }) {
  // Shares are of the money that came in, so a method with a net refund does not shrink the others
  const positiveTotalRp = PAYMENT_METHOD_ORDER.reduce(
    (sum, pm) => sum + Math.max(0, summary.byPaymentMethod[pm.key] ?? 0),
    0,
  );

  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[420px] border-collapse text-left text-body">
        <caption className="sr-only">Data table Payment methods</caption>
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
        <caption className="sr-only">Data table Sales by order type</caption>
        <thead>
          <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
            <th scope="col" className="px-3 py-2">Type</th>
            <th scope="col" className="px-3 py-2 text-right">Orders</th>
            <th scope="col" className="px-3 py-2 text-right">Share of orders</th>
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

const CARD_CLASS =
  'rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]';
const CARD_TITLE_CLASS = 'text-title font-bold text-[var(--color-text-primary)]';
const CATEGORY_NOTE =
  'Item sales before discounts, service charge and PB1 tax. Refunds are not subtracted.';

interface ComparisonProps {
  summary: FinancialSummaryDto;
  /** The days before the range. `null` when they could not be loaded, and then nothing is compared. */
  previousSummary: FinancialSummaryDto | null;
}

interface PeriodLabelProps {
  /** What the current bars stand for, e.g. `This period (22 Des 2026 to 28 Des 2026)`. */
  currentLabel: string;
  previousLabel: string;
}

/** The "Show table" button of a chart card. The table it reveals is the element with `controlsId`. */
function TableToggle({
  expanded,
  controlsId,
  onToggle,
}: {
  expanded: boolean;
  controlsId: string;
  onToggle: () => void;
}) {
  return (
    <Button
      variant="secondary"
      aria-expanded={expanded}
      aria-controls={controlsId}
      onClick={onToggle}
    >
      <Table size={18} weight="regular" aria-hidden="true" />
      <span>{expanded ? 'Hide table' : 'Show table'}</span>
    </Button>
  );
}

function OrderTypeCard({ summary, previousSummary }: ComparisonProps) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const slices: DonutSlice[] = ORDER_TYPE_ORDER.map((item, index) => ({
    key: item.key,
    label: item.label,
    valueRp: summary.byOrderType[item.key].totalRp,
    previousRp: previousSummary ? previousSummary.byOrderType[item.key].totalRp : undefined,
    color: CHART_SERIES_COLORS[index],
  }));

  return (
    <section aria-labelledby="heading-report-order-type" className={CARD_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="heading-report-order-type" className={CARD_TITLE_CLASS}>
          Sales by order type
        </h2>
        <TableToggle
          expanded={showTable}
          controlsId={tableId}
          onToggle={() => setShowTable((prev) => !prev)}
        />
      </div>
      <div className="mt-4">
        <DonutChart
          ariaTitle="Sales by order type"
          centerLabel="Total paid"
          slices={slices}
          showPrevious={previousSummary !== null}
        />
      </div>
      {/* Closed, the table stays in the page for screen readers */}
      <div id={tableId} className={showTable ? undefined : 'sr-only'}>
        <OrderTypeTable summary={summary} />
      </div>
    </section>
  );
}

/** The chart's own groups as a table, so the previous amounts are readable without a tooltip. */
function CategoryTable({
  groups,
  comparing,
}: {
  groups: CategoryGroup[];
  /** Adds the previous period and the change; left out when the previous period is unavailable. */
  comparing: boolean;
}) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[420px] border-collapse text-left text-body">
        <caption className="sr-only">Data table Sales by menu category</caption>
        <thead>
          <tr className="border-b border-[var(--color-border-divider)] text-meta font-semibold text-[var(--color-text-secondary)]">
            <th scope="col" className="px-3 py-2">Category</th>
            <th scope="col" className="px-3 py-2 text-right">This period</th>
            {comparing ? (
              <>
                <th scope="col" className="px-3 py-2 text-right">Previous period</th>
                <th scope="col" className="px-3 py-2 text-right">Change</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr
              key={group.key}
              className="border-b border-[var(--color-border-divider)] last:border-b-0"
            >
              <td className="px-3 py-2.5 font-semibold">{group.label}</td>
              <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                {formatRupiah(group.currentRp)}
              </td>
              {comparing ? (
                <>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatRupiah(group.previousRp ?? 0)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    <ChangeText current={group.currentRp} previous={group.previousRp ?? 0} />
                  </td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CategoryCard({
  summary,
  previousSummary,
  currentLabel,
  previousLabel,
}: ComparisonProps & PeriodLabelProps) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const groups = groupCategories(
    summary.salesByCategory,
    previousSummary ? previousSummary.salesByCategory : null,
  );
  const slices: DonutSlice[] = groups.map((group) => ({
    key: group.key,
    label: group.label,
    valueRp: group.currentRp,
    previousRp: group.previousRp ?? undefined,
    color: group.color,
  }));
  const rows: PairedBarRow[] = groups.map((group) => ({
    key: group.key,
    label: group.label,
    currentRp: group.currentRp,
    previousRp: group.previousRp,
  }));
  const barsTitle = previousSummary ? 'Category sales, this vs previous period' : 'Category sales';

  return (
    <section aria-labelledby="heading-report-category" className={CARD_CLASS}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="heading-report-category" className={CARD_TITLE_CLASS}>
            Sales by menu category
          </h2>
          <p className="mt-0.5 text-body text-[var(--color-text-secondary)]">{CATEGORY_NOTE}</p>
        </div>
        {/* With no category sold there is no chart, and so nothing to show as a table */}
        {groups.length > 0 ? (
          <TableToggle
            expanded={showTable}
            controlsId={tableId}
            onToggle={() => setShowTable((prev) => !prev)}
          />
        ) : null}
      </div>
      {groups.length === 0 ? (
        <div className="mt-4">
          <DonutChart
            ariaTitle="Sales by menu category"
            centerLabel="Item sales"
            slices={[]}
            showPrevious={false}
          />
        </div>
      ) : (
        // One column until 2xl. The donut's 4-column legend needs about 27rem and the bars 520px,
        // which together do not fit a 1280px screen with the sidebar open.
        <div className="mt-4 grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,27rem)_minmax(0,1fr)] 2xl:items-start">
          <DonutChart
            ariaTitle="Sales by menu category"
            centerLabel="Item sales"
            slices={slices}
            showPrevious={previousSummary !== null}
          />
          <div className="min-w-0">
            <h3 className="text-lead font-bold text-[var(--color-text-primary)]">{barsTitle}</h3>
            <div className="mt-3">
              <PairedBarChart
                ariaTitle={barsTitle}
                rows={rows}
                currentLabel={currentLabel}
                previousLabel={previousLabel}
              />
            </div>
          </div>
        </div>
      )}
      {/* Closed, the table stays in the page for screen readers */}
      {groups.length > 0 ? (
        <div id={tableId} className={showTable ? undefined : 'sr-only'}>
          <CategoryTable groups={groups} comparing={previousSummary !== null} />
        </div>
      ) : null}
    </section>
  );
}

function PaymentMethodsCard({
  summary,
  previousSummary,
  currentLabel,
  previousLabel,
  className,
}: ComparisonProps & PeriodLabelProps & { className?: string }) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  // Largest first. A method with nothing in either period has no row; the table below keeps all 8.
  const rows: PairedBarRow[] = PAYMENT_METHOD_ORDER.map((method) => ({
    key: method.key,
    label: method.label,
    currentRp: summary.byPaymentMethod[method.key] ?? 0,
    previousRp: previousSummary ? (previousSummary.byPaymentMethod[method.key] ?? 0) : null,
  }))
    .filter((row) => row.currentRp !== 0 || (row.previousRp ?? 0) !== 0)
    .sort((a, b) => b.currentRp - a.currentRp);

  return (
    <section
      aria-labelledby="heading-report-payments"
      className={[CARD_CLASS, className].filter(Boolean).join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="heading-report-payments" className={CARD_TITLE_CLASS}>
          Payment methods
        </h2>
        <TableToggle
          expanded={showTable}
          controlsId={tableId}
          onToggle={() => setShowTable((prev) => !prev)}
        />
      </div>
      <div className="mt-4">
        <PairedBarChart
          ariaTitle="Payment methods"
          rows={rows}
          currentLabel={currentLabel}
          previousLabel={previousLabel}
        />
      </div>
      {/* Closed, the table stays in the page for screen readers */}
      <div id={tableId} className={showTable ? undefined : 'sr-only'}>
        <PaymentMethodTable summary={summary} />
      </div>
    </section>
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

  // Only said on the finance tab, once its report is loaded and the days before the range came with
  // it, so it never names a comparison that is not on screen. While a new range loads, or after the
  // request failed, previousSummary still holds the old range's days.
  const previous = previousRange(activeRange.from, activeRange.to);
  const comparedWith =
    activeTab === 'financial' && !loading && !error && previousSummary
      ? `, compared with ${formatDateRange(previous.from, previous.to)}`
      : '';
  // What the two bars of a chart stand for. Without a previous period there are no previous bars,
  // and the legend says so instead of naming dates it has no figures for.
  const currentLabel = `This period (${formatDateRange(activeRange.from, activeRange.to)})`;
  const previousLabel = previousSummary
    ? `Previous period (${formatDateRange(previous.from, previous.to)})`
    : 'Previous period (not available)';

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

              {/* Side by side only where the payment chart (520px at least) has room: at xl the 7/12
                  column is about 505px wide inside its padding, so the cards stack until 2xl */}
              <div className="grid grid-cols-1 gap-6 2xl:grid-cols-12">
                {/* Laba Rugi */}
                <section
                  aria-labelledby="heading-report-pnl"
                  className="rounded-[var(--radius-lg)] bg-[var(--color-surface-receipt)] p-5 shadow-[var(--shadow-card)] 2xl:col-span-5"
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
                <PaymentMethodsCard
                  summary={summary}
                  previousSummary={previousSummary}
                  currentLabel={currentLabel}
                  previousLabel={previousLabel}
                  className="2xl:col-span-7"
                />
              </div>

              {/* Per Tipe Pesanan, Kategori & Sumber: one full-width card each, so no column is
                  pushed out of a half-width card */}
              <OrderTypeCard summary={summary} previousSummary={previousSummary} />

              <CategoryCard
                summary={summary}
                previousSummary={previousSummary}
                currentLabel={currentLabel}
                previousLabel={previousLabel}
              />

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
                  previous={
                    previousSummary
                      ? {
                          buckets: previousSummary.dailyBuckets,
                          from: previous.from,
                          to: previous.to,
                        }
                      : null
                  }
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
