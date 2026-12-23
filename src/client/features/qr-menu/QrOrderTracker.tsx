import {
  ArrowCounterClockwise,
  CheckCircle,
  Clock,
  Coffee,
  CookingPot,
  HourglassSimple,
  Plus,
  Receipt,
  WarningCircle,
  WifiHigh,
  WifiSlash,
} from '@phosphor-icons/react';
import type { KdsStatus, OrderStatus } from '../../../shared/types';
import { Button } from '../../components/ui/Button';
import { formatRupiah } from '../../lib/format';

export interface QrOrderTrackerStation {
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
}

export interface QrOrderTrackerOrder {
  id: string;
  orderNumber: string;
  tableLabel: string | null;
  status: OrderStatus;
  totalRp: number;
  rejectionReason: string | null;
  expiresAt?: string | null;
  queueNumber?: string | null;
  stations: QrOrderTrackerStation[];
}

export interface QrOrderTrackerProps {
  order: QrOrderTrackerOrder;
  onOrderMore: () => void;
  onOpenReceipt: () => void;
  onReorder?: () => void;
  onBackToPayment?: () => void;
  connected?: boolean;
}

const STATION_LABEL: Record<'BAR' | 'KITCHEN', string> = {
  BAR: 'Bar Minuman',
  KITCHEN: 'Dapur Makanan',
};

const KDS_STATUS_LABEL: Record<KdsStatus, string> = {
  QUEUED: 'Antre',
  PREPARING: 'Sedang dibuat',
  READY: 'Siap',
};

const TRACKER_STEPS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'verify', label: 'Menunggu verifikasi bayar' },
  { key: 'paid', label: 'Pesanan diterima (Antre)' },
  { key: 'preparing', label: 'Sedang dibuat' },
  { key: 'ready', label: 'Siap diantar / Selesai' },
];

function getOrderStepIndex(status: OrderStatus): number {
  switch (status) {
    case 'AWAITING_PAYMENT':
    case 'AWAITING_VERIFICATION':
      return 0;
    case 'PAID':
      return 1;
    case 'IN_PROGRESS':
      return 2;
    case 'READY':
    case 'COMPLETED':
      return 3;
    default:
      return -1;
  }
}

function getOrderStatusBadge(status: OrderStatus): {
  label: string;
  className: string;
  kind: 'waiting' | 'active' | 'done' | 'cancelled';
} {
  switch (status) {
    case 'AWAITING_PAYMENT':
      return {
        label: 'Menunggu pembayaran',
        className:
          'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
        kind: 'waiting',
      };
    case 'AWAITING_VERIFICATION':
      return {
        label: 'Menunggu verifikasi bayar',
        className:
          'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
        kind: 'waiting',
      };
    case 'PAID':
      return {
        label: 'Pesanan diterima (Antre)',
        className:
          'border border-[var(--color-border-control)] bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)]',
        kind: 'active',
      };
    case 'IN_PROGRESS':
      return {
        label: 'Sedang dibuat',
        className:
          'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
        kind: 'active',
      };
    case 'READY':
      return {
        label: 'Siap diantar / Selesai',
        className:
          'border border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
        kind: 'done',
      };
    case 'COMPLETED':
      return {
        label: 'Pesanan selesai',
        className:
          'border border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
        kind: 'done',
      };
    case 'REFUNDED':
      return {
        label: 'Dana dikembalikan',
        className:
          'border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]',
        kind: 'cancelled',
      };
    case 'VOIDED':
    case 'CANCELLED':
    default:
      return {
        label: 'Pesanan dibatalkan',
        className:
          'border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]',
        kind: 'cancelled',
      };
  }
}

function getStationBadgeClasses(status: KdsStatus): string {
  if (status === 'READY') {
    return 'border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]';
  }
  if (status === 'PREPARING') {
    return 'border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]';
  }
  return 'border-[var(--color-border-control)] bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)]';
}

export function QrOrderTracker({
  order,
  onOrderMore,
  onOpenReceipt,
  onReorder,
  onBackToPayment,
  connected,
}: QrOrderTrackerProps) {
  const statusBadge = getOrderStatusBadge(order.status);
  const currentStep = getOrderStepIndex(order.status);
  const isCancelled =
    order.status === 'CANCELLED' ||
    order.status === 'VOIDED' ||
    order.status === 'REFUNDED';
  const showRejectionBanner = isCancelled || Boolean(order.rejectionReason);

  return (
    <section
      aria-label="Pelacak status pesanan"
      className="mx-auto w-full max-w-xl space-y-4"
    >
      <div className="rounded-[var(--radius-lg)] border border-[var(--color-border-control)] bg-[var(--color-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-dashed border-[var(--color-border-control)] pb-4">
          <div className="space-y-1">
            <p className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Nomor pesanan
            </p>
            <p className="font-mono-code text-[1.5rem] font-bold tracking-tight text-[var(--color-text-primary)] tabular-nums">
              {order.orderNumber}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-[0.875rem] text-[var(--color-text-secondary)]">
              {order.tableLabel ? (
                <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-control)] bg-[var(--color-surface-subtle)] px-2 py-0.5 font-semibold text-[var(--color-text-primary)]">
                  {order.tableLabel}
                </span>
              ) : null}
              {order.queueNumber ? (
                <span className="font-mono-code font-semibold text-[var(--color-text-primary)]">
                  Antrean {order.queueNumber}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            <span
              role="status"
              className={`inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] px-3 py-1.5 text-[0.8125rem] font-bold ${statusBadge.className}`}
            >
              {statusBadge.kind === 'done' ? (
                <CheckCircle size={16} weight="fill" aria-hidden="true" />
              ) : statusBadge.kind === 'cancelled' ? (
                <WarningCircle size={16} weight="fill" aria-hidden="true" />
              ) : (
                <Clock size={16} weight="fill" aria-hidden="true" />
              )}
              <span>{statusBadge.label}</span>
            </span>

            {connected !== undefined ? (
              <span
                className={`inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] px-2.5 py-1 text-[0.8125rem] font-semibold ${
                  connected
                    ? 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
                    : 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                }`}
              >
                {connected ? (
                  <WifiHigh size={14} weight="bold" aria-hidden="true" />
                ) : (
                  <WifiSlash size={14} weight="bold" aria-hidden="true" />
                )}
                <span>{connected ? 'Terhubung langsung' : 'Menyambungkan ulang'}</span>
              </span>
            ) : null}
          </div>
        </div>

        {showRejectionBanner ? (
          <div
            role="alert"
            className="mt-4 space-y-3 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-4 text-[var(--color-destructive-text)]"
          >
            <div className="flex items-start gap-2.5">
              <WarningCircle
                size={20}
                weight="fill"
                aria-hidden="true"
                className="mt-0.5 shrink-0"
              />
              <div className="space-y-1">
                <p className="text-[0.9375rem] font-bold">
                  Pesanan tidak dapat diproses
                </p>
                <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-primary)]">
                  {order.rejectionReason ??
                    'Pesanan dibatalkan atau waktu pembayaran sudah habis.'}
                </p>
              </div>
            </div>
            {!isCancelled ? (
              <Button
                variant="secondary"
                fullWidth
                onClick={onReorder ?? onOrderMore}
              >
                <ArrowCounterClockwise size={18} weight="bold" aria-hidden="true" />
                <span>Pesan ulang</span>
              </Button>
            ) : null}
          </div>
        ) : (
          <ol aria-label="Tahapan pesanan" className="mt-4 space-y-2.5">
            {TRACKER_STEPS.map((step, index) => {
              const isCompleted = currentStep > index;
              const isCurrent = currentStep === index;
              const stepTone = isCompleted
                ? 'border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
                : isCurrent
                  ? 'border-2 border-[var(--color-nav-active)] bg-[var(--color-surface-receipt)] text-[var(--color-text-primary)]'
                  : 'border-[var(--color-border-divider)] bg-[var(--color-surface)] text-[var(--color-text-secondary)]';

              return (
                <li
                  key={step.key}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`flex min-h-[44px] items-center gap-3 rounded-[var(--radius-md)] border px-3.5 py-2.5 text-[0.875rem] ${stepTone}`}
                >
                  {isCompleted ? (
                    <CheckCircle
                      size={20}
                      weight="fill"
                      aria-hidden="true"
                      className="shrink-0 text-[var(--color-accent-pay)]"
                    />
                  ) : isCurrent ? (
                    <HourglassSimple
                      size={20}
                      weight="fill"
                      aria-hidden="true"
                      className="shrink-0 text-[var(--color-text-primary)]"
                    />
                  ) : (
                    <Clock
                      size={20}
                      weight="regular"
                      aria-hidden="true"
                      className="shrink-0 text-[var(--color-text-secondary)]"
                    />
                  )}
                  <span className={isCurrent || isCompleted ? 'font-bold' : 'font-medium'}>
                    {step.label}
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        {order.stations.length > 0 ? (
          <div className="mt-5 space-y-2">
            <h2 className="text-[0.875rem] font-bold text-[var(--color-text-primary)]">
              Progres stasiun
            </h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {order.stations.map((st) => {
                const label = `${STATION_LABEL[st.station]}: ${KDS_STATUS_LABEL[st.status]}`;
                return (
                  <div
                    key={st.station}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-md)] border px-3.5 py-2 text-[0.875rem] font-bold ${getStationBadgeClasses(st.status)}`}
                  >
                    {st.station === 'BAR' ? (
                      <Coffee size={18} weight="fill" aria-hidden="true" />
                    ) : (
                      <CookingPot size={18} weight="fill" aria-hidden="true" />
                    )}
                    <span>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-between border-t border-dashed border-[var(--color-border-control)] pt-4">
          <span className="text-[0.875rem] font-semibold text-[var(--color-text-secondary)]">
            Total pesanan
          </span>
          <span className="text-[1.25rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
            {formatRupiah(order.totalRp)}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-2.5 pb-[max(20px,env(safe-area-inset-bottom))]">
        {isCancelled ? (
          <Button
            variant="primary"
            size="lg"
            fullWidth
            onClick={onReorder ?? onOrderMore}
          >
            <ArrowCounterClockwise size={20} weight="bold" aria-hidden="true" />
            <span>Pesan ulang</span>
          </Button>
        ) : (
          <>
            {order.status === 'AWAITING_PAYMENT' && onBackToPayment ? (
              <Button variant="primary" size="lg" fullWidth onClick={onBackToPayment}>
                <span>Lanjutkan pembayaran</span>
              </Button>
            ) : null}
            <Button
              variant={order.status === 'AWAITING_PAYMENT' && onBackToPayment ? 'secondary' : 'primary'}
              size="lg"
              fullWidth
              onClick={onOrderMore}
            >
              <Plus size={20} weight="bold" aria-hidden="true" />
              <span>Pesan tambahan</span>
            </Button>
          </>
        )}
        <Button variant="secondary" fullWidth onClick={onOpenReceipt}>
          <Receipt size={18} weight="regular" aria-hidden="true" />
          <span>
            {order.status === 'PAID' ||
            order.status === 'IN_PROGRESS' ||
            order.status === 'READY' ||
            order.status === 'COMPLETED'
              ? 'Lihat e-struk'
              : 'Lihat rincian pesanan'}
          </span>
        </Button>
      </div>
    </section>
  );
}
