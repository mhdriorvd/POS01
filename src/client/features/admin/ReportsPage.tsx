import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link } from 'react-router-dom';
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
import { formatDateTimeWib, formatRupiah } from '../../lib/format';
import { HourlyOrdersChart } from './DailyDecisionDashboard';
import type { OrderType, PaymentMethod } from '../../../shared/types';

type ReportTab = 'financial' | 'products' | 'inventory' | 'shifts';

const TABS: { id: ReportTab; label: string }[] = [
  { id: 'financial', label: 'Keuangan & Pembayaran' },
  { id: 'products', label: 'Performa Menu & Paket' },
  { id: 'inventory', label: 'Inventory, Waste & Sub-Resep' },
  { id: 'shifts', label: 'Riwayat Shift Kasir' },
];

const PAYMENT_METHOD_ORDER: { key: PaymentMethod; label: string }[] = [
  { key: 'CASH', label: 'Tunai' },
  { key: 'QRIS_POS', label: 'QRIS Kasir' },
  { key: 'QRIS_TABLE', label: 'QRIS Meja' },
  { key: 'CARD', label: 'Kartu Debit/Kredit' },
  { key: 'TRANSFER', label: 'Transfer' },
  { key: 'GOFOOD_SETTLEMENT', label: 'Settlement GoFood' },
  { key: 'GRABFOOD_SETTLEMENT', label: 'Settlement GrabFood' },
  { key: 'SHOPEEFOOD_SETTLEMENT', label: 'Settlement ShopeeFood' },
];

const ORDER_TYPE_ORDER: { key: OrderType; label: string }[] = [
  { key: 'DINE_IN', label: 'Makan di Tempat' },
  { key: 'TAKEAWAY', label: 'Bungkus' },
  { key: 'DELIVERY', label: 'Antar' },
];

const SOURCE_ORDER: { key: 'POS' | 'QR'; label: string }[] = [
  { key: 'POS', label: 'Kasir POS' },
  { key: 'QR', label: 'QR Meja' },
];

const CSV_EXPORTS: { type: ReportExportType; label: string }[] = [
  { type: 'orders', label: 'Unduh CSV Transaksi' },
  { type: 'products', label: 'Unduh CSV Menu' },
  { type: 'inventory', label: 'Unduh CSV Stok' },
  { type: 'waste', label: 'Unduh CSV Waste' },
  { type: 'shifts', label: 'Unduh CSV Shift' },
];

const PRODUCT_TYPE_LABELS: Record<string, string> = {
  REGULAR: 'Reguler',
  COMBO: 'Paket',
  ADDON: 'Tambahan',
  CUSTOM: 'Custom',
};

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function getTodayWibDateSlug(nowMs = Date.now()): string {
  const shifted = new Date(nowMs + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDateSlug(dateSlug: string, deltaDays: number): string {
  const [y, m, d] = dateSlug.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function renderVarianceBadge(varianceRp: number) {
  if (varianceRp === 0) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-status-online-text)] tabular-nums">
        <CheckCircle size={16} weight="fill" aria-hidden="true" />
        <span>Sesuai (Rp0)</span>
      </span>
    );
  }
  if (varianceRp < 0) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-destructive-text)] tabular-nums">
        <WarningCircle size={16} weight="fill" aria-hidden="true" />
        <span>Kurang {formatRupiah(Math.abs(varianceRp))}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-warning-text)] tabular-nums">
      <WarningCircle size={16} weight="fill" aria-hidden="true" />
      <span>Lebih {formatRupiah(varianceRp)}</span>
    </span>
  );
}

function ActiveShiftCard({ shift }: { shift: ShiftSummaryDto }) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--color-status-online-bg)] px-3 py-1 text-[0.8125rem] font-bold text-[var(--color-status-online-text)]">
          <Clock size={16} weight="fill" aria-hidden="true" />
          <span>Shift Aktif Saat Ini</span>
        </span>
        <span className="text-[0.875rem] text-[var(--color-text-secondary)] tabular-nums">
          Dibuka {formatDateTimeWib(shift.openedAt)}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-3 text-[0.875rem] sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-[var(--color-text-secondary)]">Pembuka</dt>
          <dd className="font-semibold text-[var(--color-text-primary)]">
            {shift.openedByName ?? 'Kasir'}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-text-secondary)]">Modal Awal</dt>
          <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(shift.openingCashRp)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-text-secondary)]">Penjualan Tunai</dt>
          <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(shift.cashSalesRp)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--color-text-secondary)]">Ekspektasi Kas Laci</dt>
          <dd className="font-extrabold text-[var(--color-text-primary)] tabular-nums">
            {formatRupiah(shift.expectedCashRp)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function ReportsPage() {
  const todaySlug = getTodayWibDateSlug();
  const [activeTab, setActiveTab] = useState<ReportTab>('financial');
  const tabRefs = useRef<Partial<Record<ReportTab, HTMLButtonElement | null>>>({});

  const [draftFrom, setDraftFrom] = useState(todaySlug);
  const [draftTo, setDraftTo] = useState(todaySlug);
  const [activeRange, setActiveRange] = useState<{ from: string; to: string }>({
    from: todaySlug,
    to: todaySlug,
  });
  const [activePreset, setActivePreset] = useState<'today' | '7d' | '30d' | 'custom'>('today');
  const [filterError, setFilterError] = useState('');

  const [summary, setSummary] = useState<FinancialSummaryDto | null>(null);
  const [products, setProducts] = useState<ProductPerformanceReportDto | null>(null);
  const [inventory, setInventory] = useState<InventoryReportDto | null>(null);
  const [shifts, setShifts] = useState<ShiftReportDto | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [csvDownloading, setCsvDownloading] = useState<ReportExportType | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    document.title = 'Laporan | POS01';
  }, []);

  const loadReports = useCallback(async (range: { from: string; to: string }) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const [summaryRes, productsRes, inventoryRes, shiftsRes] = await Promise.all([
        reportsApi.getSummary(range),
        reportsApi.getProducts(range),
        reportsApi.getInventory(range),
        reportsApi.getShifts(range),
      ]);
      if (seq !== reqSeqRef.current) return;
      setSummary(summaryRes);
      setProducts(productsRes);
      setInventory(inventoryRes);
      setShifts(shiftsRes);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(getErrorMessage(err, 'Laporan gagal dihitung karena gangguan server.'));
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
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  }

  function applyQuickRange(preset: 'today' | '7d' | '30d') {
    const end = getTodayWibDateSlug();
    const start =
      preset === 'today' ? end : preset === '7d' ? shiftDateSlug(end, -6) : shiftDateSlug(end, -29);
    setFilterError('');
    setDraftFrom(start);
    setDraftTo(end);
    setActivePreset(preset);
    setActiveRange({ from: start, to: end });
  }

  function handleApplyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    if (!draftFrom || !draftTo) {
      setFilterError('Isi tanggal awal dan tanggal akhir sebelum menerapkan filter.');
      return;
    }
    if (draftFrom > draftTo) {
      setFilterError('Tanggal awal tidak boleh lebih besar dari tanggal akhir.');
      return;
    }
    setFilterError('');
    setActivePreset('custom');
    setActiveRange({ from: draftFrom, to: draftTo });
  }

  async function handleDownloadCsv(type: ReportExportType) {
    setBanner(null);
    setCsvDownloading(type);
    try {
      const { filename } = await reportsApi.downloadCsv(type, activeRange);
      setBanner({ kind: 'success', text: `File CSV berhasil diunduh: ${filename}` });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, 'Gagal mengunduh file CSV. Silakan coba lagi.'),
      });
    } finally {
      setCsvDownloading(null);
    }
  }

  const hasFinancialActivity =
    summary !== null &&
    (summary.orderCount > 0 || summary.refundCount > 0 || summary.refundsRp > 0);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div>
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Ringkasan Laporan
          </h1>
          <p className="mt-1 text-[0.875rem] text-[var(--color-text-secondary)]">
            Laporan omzet bersih, komisi ojol, HPP snapshot, performa menu, stok, dan riwayat shift kasir.
          </p>
        </div>
        <Button variant="secondary" onClick={() => void loadReports(activeRange)}>
          <ArrowsClockwise size={18} weight="regular" aria-hidden="true" />
          <span>Muat ulang</span>
        </Button>
      </header>

      {/* Filter Tanggal */}
      <section
        aria-label="Filter rentang tanggal laporan"
        className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4"
      >
        <form onSubmit={handleApplyFilter} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
            <LabeledInput
              id="report-from"
              type="date"
              label="Dari tanggal"
              value={draftFrom}
              onChange={(e) => setDraftFrom(e.target.value)}
            />
            <LabeledInput
              id="report-to"
              type="date"
              label="Sampai tanggal"
              value={draftTo}
              onChange={(e) => setDraftTo(e.target.value)}
            />
            <Button type="submit" variant="primary" className="lg:self-end">
              Terapkan
            </Button>
          </div>

          <div
            role="group"
            aria-label="Pilihan cepat rentang tanggal"
            className="flex flex-wrap gap-2"
          >
            {(
              [
                { key: 'today', label: 'Hari ini' },
                { key: '7d', label: '7 hari terakhir' },
                { key: '30d', label: '30 hari terakhir' },
              ] as const
            ).map((preset) => {
              const pressed = activePreset === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => applyQuickRange(preset.key)}
                  className={[
                    'pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] px-4 py-2 text-[0.875rem] leading-tight whitespace-nowrap transition-colors',
                    pressed
                      ? 'bg-[var(--color-nav-active)] font-bold text-[var(--color-on-nav-active)]'
                      : 'border border-[var(--color-border-control)] bg-[var(--color-surface)] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]',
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
              className="inline-flex items-center gap-1.5 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="shrink-0" />
              <span>{filterError}</span>
            </p>
          ) : null}
        </form>
      </section>

      {/* Ekspor CSV */}
      <section
        aria-label="Ekspor laporan CSV"
        className="flex flex-wrap items-center gap-2"
      >
        {CSV_EXPORTS.map((item) => {
          const busy = csvDownloading === item.type;
          return (
            <Button
              key={item.type}
              variant="secondary"
              disabled={csvDownloading !== null}
              onClick={() => void handleDownloadCsv(item.type)}
            >
              <DownloadSimple size={18} weight="regular" aria-hidden="true" />
              <span>{busy ? 'Mengunduh...' : item.label}</span>
            </Button>
          );
        })}
      </section>

      {banner ? (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={[
            'flex items-center gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-[0.875rem] font-medium',
            banner.kind === 'error'
              ? 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
              : 'border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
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

      {/* Tab Navigasi */}
      <div
        role="tablist"
        aria-label="Kategori laporan"
        className="flex flex-wrap gap-2 border-b border-[var(--color-border-divider)] pb-3"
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
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={[
                'pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] px-4 text-[0.875rem] transition-colors',
                selected
                  ? 'bg-[var(--color-nav-active)] font-bold text-[var(--color-on-nav-active)]'
                  : 'border border-[var(--color-border-control)] bg-[var(--color-surface)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]',
              ].join(' ')}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Panel Isi */}
      <div
        id={`report-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`report-tab-${activeTab}`}
        tabIndex={0}
      >
        {loading ? (
          <StateView status="loading" title="Menghitung laporan omzet dan HPP..." />
        ) : error ? (
          <StateView
            status="error"
            title="Laporan gagal dihitung karena gangguan server."
            description={error}
            actionLabel="Muat ulang laporan"
            onAction={() => void loadReports(activeRange)}
          />
        ) : activeTab === 'financial' && summary ? (
          !hasFinancialActivity ? (
            <StateView
              status="empty"
              title="Belum ada transaksi pada rentang tanggal ini. Ubah filter tanggal atau buka shift di kasir."
              description={`Rentang aktif: ${activeRange.from} sampai ${activeRange.to}.`}
            />
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Laba Rugi */}
                <section
                  aria-labelledby="heading-report-pnl"
                  className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-5 lg:col-span-6"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2
                      id="heading-report-pnl"
                      className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]"
                    >
                      Ringkasan Laba Rugi
                    </h2>
                    <span className="text-[0.875rem] text-[var(--color-text-secondary)] tabular-nums">
                      {summary.orderCount} pesanan lunas
                      {summary.refundCount > 0 ? ` (${summary.refundCount} refund)` : ''}
                    </span>
                  </div>
                  <dl className="mt-4 space-y-2.5 text-[0.9375rem]">
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Omzet Kotor</dt>
                      <dd className="font-semibold tabular-nums">
                        {formatRupiah(summary.grossSalesRp)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Diskon</dt>
                      <dd className="font-semibold tabular-nums">
                        {summary.discountRp > 0 ? formatRupiah(-summary.discountRp) : 'Rp0'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">
                        Pengembalian Dana (subtotal)
                      </dt>
                      <dd className="font-semibold text-[var(--color-destructive-text)] tabular-nums">
                        {summary.refundedNetSubtotalRp > 0
                          ? formatRupiah(-summary.refundedNetSubtotalRp)
                          : 'Rp0'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Estimasi Komisi Ojol</dt>
                      <dd className="font-semibold tabular-nums">
                        {summary.ojolCommissionRp > 0
                          ? formatRupiah(-summary.ojolCommissionRp)
                          : 'Rp0'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2.5">
                      <dt className="font-bold text-[var(--color-text-primary)]">Omzet Bersih</dt>
                      <dd className="font-bold text-[var(--color-text-primary)] tabular-nums">
                        {formatRupiah(summary.netSalesRp)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Biaya Layanan</dt>
                      <dd className="font-medium tabular-nums">
                        {formatRupiah(summary.serviceChargeRp)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Pajak PB1</dt>
                      <dd className="font-medium tabular-nums">{formatRupiah(summary.taxRp)}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">
                        Total HPP (snapshot transaksi)
                      </dt>
                      <dd className="font-semibold tabular-nums">
                        {formatRupiah(summary.totalCogsRp)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-4 border-t border-dashed border-[var(--color-border-control)] pt-3">
                      <dt>
                        <span className="block text-[1rem] font-extrabold text-[var(--color-text-primary)]">
                          Laba Kotor
                        </span>
                        <span className="text-[0.8125rem] text-[var(--color-text-secondary)] tabular-nums">
                          Margin kotor {formatPct(summary.grossMarginPct)}
                        </span>
                      </dt>
                      <dd className="text-[1.375rem] font-extrabold text-[var(--color-text-primary)] tabular-nums">
                        {formatRupiah(summary.grossProfitRp)}
                      </dd>
                    </div>
                    {summary.refundsRp > 0 &&
                    summary.refundsRp !== summary.refundedNetSubtotalRp ? (
                      <div className="flex justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2.5 text-[0.8125rem]">
                        <dt className="text-[var(--color-text-secondary)]">
                          Total kas refund (termasuk layanan &amp; PB1)
                        </dt>
                        <dd className="font-semibold text-[var(--color-destructive-text)] tabular-nums">
                          {formatRupiah(summary.refundsRp)}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                </section>

                {/* Metode Pembayaran */}
                <section
                  aria-labelledby="heading-report-payments"
                  className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5 lg:col-span-6"
                >
                  <h2
                    id="heading-report-payments"
                    className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]"
                  >
                    Rincian 8 Metode Pembayaran
                  </h2>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[320px] border-collapse text-left text-[0.875rem]">
                      <thead>
                        <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                          <th scope="col" className="px-3 py-2">Metode Pembayaran</th>
                          <th scope="col" className="px-3 py-2 text-right">Nominal Bersih</th>
                        </tr>
                      </thead>
                      <tbody>
                        {PAYMENT_METHOD_ORDER.map((pm) => (
                          <tr
                            key={pm.key}
                            className="border-b border-[var(--color-border-divider)] last:border-b-0"
                          >
                            <td className="px-3 py-2.5 font-medium text-[var(--color-text-primary)]">
                              {pm.label}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-[var(--color-text-primary)] tabular-nums">
                              {formatRupiah(summary.byPaymentMethod[pm.key] ?? 0)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              {/* Per Tipe Pesanan & Sumber */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section
                  aria-labelledby="heading-report-order-type"
                  className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5"
                >
                  <h2
                    id="heading-report-order-type"
                    className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]"
                  >
                    Penjualan per Tipe Pesanan
                  </h2>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[340px] border-collapse text-left text-[0.875rem]">
                      <thead>
                        <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                          <th scope="col" className="px-3 py-2">Tipe</th>
                          <th scope="col" className="px-3 py-2 text-right">Pesanan</th>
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
                              <td className="px-3 py-2.5 font-medium">{item.label}</td>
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

                <section
                  aria-labelledby="heading-report-source"
                  className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5"
                >
                  <h2
                    id="heading-report-source"
                    className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]"
                  >
                    Penjualan per Sumber Pesanan
                  </h2>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[340px] border-collapse text-left text-[0.875rem]">
                      <thead>
                        <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                          <th scope="col" className="px-3 py-2">Sumber</th>
                          <th scope="col" className="px-3 py-2 text-right">Pesanan</th>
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
                              <td className="px-3 py-2.5 font-medium">{item.label}</td>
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
              </div>

              <HourlyOrdersChart
                title="Jam ramai pesanan pada rentang tanggal ini (per jam)"
                buckets={summary.hourlyOrderCounts}
                emptyMessage="Belum ada sebaran pesanan per jam pada rentang tanggal ini."
              />
            </div>
          )
        ) : activeTab === 'products' && products ? (
          products.items.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada penjualan menu pada rentang tanggal ini."
              description="Ubah rentang tanggal atau lakukan transaksi di layar kasir."
            />
          ) : (
            <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
              <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                Performa Menu & Paket
              </h2>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-[0.875rem]">
                  <thead>
                    <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                      <th scope="col" className="px-3 py-2.5">Menu / Paket</th>
                      <th scope="col" className="px-3 py-2.5">Tipe</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Qty Terjual</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Penjualan</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Total HPP</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Laba Kotor</th>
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
            <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                    Total Nilai Persediaan Saat Ini
                  </h2>
                  <p className="mt-0.5 text-[0.875rem] text-[var(--color-text-secondary)]">
                    Dihitung dari stok berjalan dikali harga rata-rata tertimbang (WAC).
                  </p>
                </div>
                <p className="text-[1.5rem] font-extrabold text-[var(--color-text-primary)] tabular-nums">
                  {formatRupiah(inventory.totalInventoryValuationRp)}
                </p>
              </div>
            </section>

            {/* Bahan Menipis */}
            <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
              <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                Bahan Menipis
              </h2>
              {inventory.lowStockItems.length === 0 ? (
                <p className="mt-3 text-[0.875rem] text-[var(--color-text-secondary)]">
                  Semua bahan baku berada di atas batas minimum.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[540px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">Bahan</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Kekurangan</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Stok / Min</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Aksi</th>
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
                            <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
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

            {/* Valuasi Bahan */}
            <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
              <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                Valuasi Stok Bahan Baku & Sub-Resep
              </h2>
              {inventory.ingredientsValuation.length === 0 ? (
                <p className="mt-3 text-[0.875rem] text-[var(--color-text-secondary)]">
                  Belum ada data bahan baku aktif.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">SKU</th>
                        <th scope="col" className="px-3 py-2.5">Bahan</th>
                        <th scope="col" className="px-3 py-2.5">Jenis</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Stok</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Batas Min</th>
                        <th scope="col" className="px-3 py-2.5 text-right">WAC</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Nilai Stok</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventory.ingredientsValuation.map((item) => (
                        <tr
                          key={item.id}
                          className="border-b border-[var(--color-border-divider)] last:border-b-0"
                        >
                          <td className="px-3 py-2.5 font-mono-code text-[0.8125rem]">
                            {item.sku}
                          </td>
                          <td className="px-3 py-2.5 font-semibold">{item.name}</td>
                          <td className="px-3 py-2.5 text-[var(--color-text-secondary)]">
                            {item.ingredientType === 'SUB_RECIPE' ? 'Sub-Resep' : 'Bahan Baku'}
                          </td>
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

            {/* Produksi Batch Sub-Resep */}
            <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
              <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                Produksi Batch Sub-Resep
              </h2>
              {inventory.batchProductions.length === 0 ? (
                <p className="mt-3 text-[0.875rem] text-[var(--color-text-secondary)]">
                  Belum ada catatan produksi batch pada rentang tanggal ini.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">Sub-Resep</th>
                        <th scope="col" className="px-3 py-2.5">Waktu</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Pengali</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Hasil Aktual / Teoritis</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Biaya Total</th>
                        <th scope="col" className="px-3 py-2.5">Petugas</th>
                        <th scope="col" className="px-3 py-2.5">Catatan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inventory.batchProductions.map((batch) => (
                        <tr
                          key={batch.id}
                          className="border-b border-[var(--color-border-divider)] last:border-b-0"
                        >
                          <td className="px-3 py-2.5 font-semibold">{batch.subRecipeName}</td>
                          <td className="px-3 py-2.5 tabular-nums">
                            {formatDateTimeWib(batch.createdAt)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(batch.batchMultiplier)}x
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {formatQty(batch.actualYield)} / {formatQty(batch.theoreticalYield)}{' '}
                            {batch.baseUnit}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                            {formatRupiah(batch.totalCostRp)}
                          </td>
                          <td className="px-3 py-2.5">{batch.userName ?? '-'}</td>
                          <td className="px-3 py-2.5 text-[var(--color-text-secondary)]">
                            {batch.notes || '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Catatan Waste */}
            <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                  Catatan Waste
                </h2>
                <span className="text-[0.875rem] font-semibold text-[var(--color-text-secondary)] tabular-nums">
                  {inventory.wasteSummary.totalEvents} kejadian, total{' '}
                  {formatRupiah(inventory.wasteSummary.totalCostRp)}
                </span>
              </div>
              {inventory.wasteSummary.items.length === 0 ? (
                <p className="mt-3 text-[0.875rem] text-[var(--color-text-secondary)]">
                  Belum ada catatan waste pada rentang tanggal ini.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">Bahan</th>
                        <th scope="col" className="px-3 py-2.5">Waktu</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Jumlah</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Nilai Kerugian</th>
                        <th scope="col" className="px-3 py-2.5">Petugas</th>
                        <th scope="col" className="px-3 py-2.5">Catatan</th>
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
            <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                  Catatan Stok Opname
                </h2>
                <span className="text-[0.875rem] font-semibold text-[var(--color-text-secondary)] tabular-nums">
                  {inventory.opnameSummary.totalEvents} penyesuaian
                </span>
              </div>
              {inventory.opnameSummary.items.length === 0 ? (
                <p className="mt-3 text-[0.875rem] text-[var(--color-text-secondary)]">
                  Belum ada catatan stok opname pada rentang tanggal ini.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        <th scope="col" className="px-3 py-2.5">Bahan</th>
                        <th scope="col" className="px-3 py-2.5">Waktu</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Sistem</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Aktual</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Selisih</th>
                        <th scope="col" className="px-3 py-2.5">Petugas</th>
                        <th scope="col" className="px-3 py-2.5">Alasan</th>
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
              title="Belum ada shift kasir pada rentang tanggal ini."
              description="Ubah filter tanggal atau buka shift di layar kasir."
            />
          ) : (
            <div className="space-y-5">
              {shifts.activeShift ? <ActiveShiftCard shift={shifts.activeShift} /> : null}
              <section className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-5">
                <h2 className="text-[1.0625rem] font-bold text-[var(--color-text-primary)]">
                  Riwayat Shift Kasir
                </h2>
                {shifts.shifts.length === 0 ? (
                  <p className="mt-3 text-[0.875rem] text-[var(--color-text-secondary)]">
                    Belum ada shift yang ditutup pada rentang tanggal ini.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[960px] border-collapse text-left text-[0.875rem]">
                      <thead>
                        <tr className="border-b border-[var(--color-border-divider)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                          <th scope="col" className="px-3 py-2.5">Status</th>
                          <th scope="col" className="px-3 py-2.5">Pembuka</th>
                          <th scope="col" className="px-3 py-2.5">Penutup</th>
                          <th scope="col" className="px-3 py-2.5">Waktu Buka / Tutup</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Modal Awal</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Tunai</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Masuk / Keluar</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Refund</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Ekspektasi</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Kas Fisik</th>
                          <th scope="col" className="px-3 py-2.5 text-right">Selisih</th>
                          <th scope="col" className="px-3 py-2.5">Catatan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shifts.shifts.map((shift) => (
                          <tr
                            key={shift.id}
                            className="border-b border-[var(--color-border-divider)] last:border-b-0"
                          >
                            <td className="px-3 py-3 font-semibold">
                              {shift.status === 'OPEN' ? 'Aktif' : 'Ditutup'}
                            </td>
                            <td className="px-3 py-3">{shift.openedByName ?? '-'}</td>
                            <td className="px-3 py-3">{shift.closedByName ?? '-'}</td>
                            <td className="px-3 py-3 tabular-nums">
                              <p>{formatDateTimeWib(shift.openedAt)}</p>
                              {shift.closedAt ? (
                                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                                  s.d. {formatDateTimeWib(shift.closedAt)}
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
                              +{formatRupiah(shift.cashInRp)} / -{formatRupiah(shift.cashOutRp)}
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
