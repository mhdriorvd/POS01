import { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  ClockCounterClockwise,
  Trash,
  Warning,
  WarningCircle,
} from '@phosphor-icons/react';
import { countLabel, formatDateTimeWib, formatRupiah } from '../../lib/format';
import {
  getPendingOfflineOrders,
  removeOfflineOrder,
  type OfflineOrderQueueItem,
} from '../../lib/offlineDb';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import { PAYMENT_METHOD_LABELS } from './CheckoutModal';

export interface OfflineQueueModalProps {
  open: boolean;
  isOnline: boolean;
  syncing?: boolean;
  refreshToken?: number;
  onClose: () => void;
  onSyncNow: () => void | Promise<void>;
  onQueueChanged?: () => void | Promise<void>;
}

function summarizeOfflinePayments(item: OfflineOrderQueueItem): {
  totalRp: number;
  paymentLabel: string;
} {
  if (item.payments.length === 0) {
    return { totalRp: 0, paymentLabel: 'Rp0 (coupon)' };
  }
  const totalRp = item.payments.reduce((sum, payment) => sum + payment.amountRp, 0);
  const paymentLabel = item.payments
    .map((payment) => PAYMENT_METHOD_LABELS[payment.method] ?? payment.method)
    .join(' + ');
  return { totalRp, paymentLabel };
}

export function OfflineQueueModal({
  open,
  isOnline,
  syncing = false,
  refreshToken = 0,
  onClose,
  onSyncNow,
  onQueueChanged,
}: OfflineQueueModalProps) {
  const [items, setItems] = useState<OfflineOrderQueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const pending = await getPendingOfflineOrders();
      setItems(pending);
    } catch {
      setLoadError("Couldn't read the offline order queue from local storage.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirmRemoveId(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    getPendingOfflineOrders()
      .then((pending) => {
        if (!cancelled) {
          setItems(pending);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError("Couldn't read the offline order queue from local storage.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, refreshToken, syncing]);

  const handleConfirmRemove = async (offlineClientId: string) => {
    setRemovingId(offlineClientId);
    setLoadError('');
    try {
      await removeOfflineOrder(offlineClientId);
      setConfirmRemoveId(null);
      await loadQueue();
      await onQueueChanged?.();
    } catch {
      setLoadError("Couldn't remove the order from local storage.");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <Modal
      open={open}
      title="Offline queue"
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" disabled={removingId !== null} onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            disabled={!isOnline || syncing || items.length === 0 || removingId !== null}
            onClick={() => void onSyncNow()}
          >
            <ArrowsClockwise size={18} weight="bold" aria-hidden="true" />
            <span>{syncing ? 'Syncing...' : 'Try syncing'}</span>
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!isOnline ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Still offline. You can sync once the device is back online.
            </span>
          </div>
        ) : null}

        {loading && items.length === 0 ? (
          <StateView status="loading" title="Loading the offline queue..." />
        ) : loadError ? (
          <StateView
            status="error"
            title="Couldn't load the offline queue."
            description={loadError}
            actionLabel="Reload"
            onAction={() => void loadQueue()}
          />
        ) : items.length === 0 ? (
          <StateView
            status="empty"
            title="The offline queue is empty."
            description="Every offline transaction has synced to the server."
          />
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const hasFailed = item.retryCount > 0 || Boolean(item.lastError);
              const totalQty = item.items.reduce((sum, line) => sum + line.qty, 0);
              const { totalRp, paymentLabel } = summarizeOfflinePayments(item);
              const isConfirming = confirmRemoveId === item.offlineClientId;
              const isRemoving = removingId === item.offlineClientId;

              return (
                <li
                  key={item.offlineClientId}
                  className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code text-[1rem] font-bold text-[var(--color-text-primary)]">
                          {item.localOrderNumber}
                        </span>
                        {hasFailed ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--color-destructive-bg)] px-2.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-destructive-text)]">
                            <WarningCircle size={14} weight="fill" aria-hidden="true" />
                            <span className="tabular-nums">Failed ({item.retryCount}x)</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--color-warning-bg)] px-2.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-warning-text)]">
                            <ClockCounterClockwise size={14} weight="regular" aria-hidden="true" />
                            <span>Waiting to sync</span>
                          </span>
                        )}
                      </div>
                      <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                        {formatDateTimeWib(item.createdAt)} | {countLabel(totalQty, 'item')} | {paymentLabel}
                      </p>
                    </div>
                    <p className="text-[1.0625rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(totalRp)}
                    </p>
                  </div>

                  {item.lastError ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
                    >
                      <WarningCircle
                        size={16}
                        weight="fill"
                        aria-hidden="true"
                        className="mt-0.5 shrink-0"
                      />
                      <span>{item.lastError}</span>
                    </div>
                  ) : null}

                  {hasFailed ? (
                    isConfirming ? (
                      <div className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--color-destructive)] bg-[var(--color-surface)] p-3">
                        <p className="text-[0.875rem] font-medium text-[var(--color-destructive-text)]">
                          Delete {item.localOrderNumber}? Its local transaction data will be permanently removed from this device.
                        </p>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            variant="secondary"
                            disabled={isRemoving}
                            onClick={() => setConfirmRemoveId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            variant="danger"
                            disabled={isRemoving}
                            onClick={() => void handleConfirmRemove(item.offlineClientId)}
                          >
                            <Trash size={18} weight="regular" aria-hidden="true" />
                            <span>{isRemoving ? 'Deleting...' : 'Yes, remove from queue'}</span>
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex justify-end">
                        <Button
                          variant="danger"
                          disabled={syncing || removingId !== null}
                          onClick={() => setConfirmRemoveId(item.offlineClientId)}
                        >
                          <Trash size={18} weight="regular" aria-hidden="true" />
                          <span>Remove failed order</span>
                        </Button>
                      </div>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
