import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash, Warning, WarningCircle } from '@phosphor-icons/react';
import type { OrderType } from '../../../shared/types';
import { ApiError, ordersApi, type OrderRecordDto } from '../../lib/api';
import { countLabel, formatDateTimeWib, formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';

const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  DINE_IN: 'Dine in',
  TAKEAWAY: 'Takeaway',
  DELIVERY: 'Delivery',
};

export interface DraftsModalProps {
  open: boolean;
  isOnline: boolean;
  onClose: () => void;
  onResumeDraft: (draft: OrderRecordDto) => void;
  onDraftDeleted?: (draftId: string) => void;
  /** How many drafts the server holds, each time the list loads or a draft is deleted. */
  onDraftsCounted?: (count: number) => void;
  fetchDrafts?: () => Promise<{ drafts: OrderRecordDto[] }>;
  deleteDraft?: (draftId: string) => Promise<{ ok: boolean; id: string }>;
}

export function DraftsModal({
  open,
  isOnline,
  onClose,
  onResumeDraft,
  onDraftDeleted,
  onDraftsCounted,
  fetchDrafts,
  deleteDraft,
}: DraftsModalProps) {
  const [drafts, setDrafts] = useState<OrderRecordDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const onDraftsCountedRef = useRef(onDraftsCounted);
  onDraftsCountedRef.current = onDraftsCounted;

  const loadDrafts = useCallback(async () => {
    if (!isOnline) {
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = fetchDrafts ? await fetchDrafts() : await ordersApi.listDrafts();
      setDrafts(response.drafts);
      onDraftsCountedRef.current?.(response.drafts.length);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't load drafts from the server.",
      );
    } finally {
      setLoading(false);
    }
  }, [fetchDrafts, isOnline]);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteId(null);
      return;
    }
    if (isOnline) {
      void loadDrafts();
    } else {
      setLoading(false);
      setError('');
    }
  }, [open, isOnline, loadDrafts]);

  const handleConfirmDelete = async (draftId: string) => {
    if (!isOnline || deletingId) return;
    setDeletingId(draftId);
    setError('');
    try {
      if (deleteDraft) {
        await deleteDraft(draftId);
      } else {
        await ordersApi.deleteDraft(draftId);
      }
      const remaining = drafts.filter((item) => item.id !== draftId);
      setDrafts(remaining);
      onDraftsCountedRef.current?.(remaining.length);
      setConfirmDeleteId(null);
      onDraftDeleted?.(draftId);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't delete the draft from the server.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Modal
      open={open}
      title="Saved drafts"
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button
            variant="secondary"
            disabled={!isOnline || loading}
            onClick={() => void loadDrafts()}
          >
            Reload
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Close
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
              Saved drafts need an internet connection. Reload when the network is back.
            </span>
          </div>
        ) : loading ? (
          <StateView status="loading" title="Loading saved drafts..." />
        ) : error && drafts.length === 0 ? (
          <StateView
            status="error"
            title="Couldn't load saved drafts."
            description={error}
            actionLabel="Try again"
            onAction={() => void loadDrafts()}
          />
        ) : drafts.length === 0 ? (
          <StateView
            status="empty"
            title="No saved drafts yet."
            description="Press Save in the cart to hold an order before payment."
          />
        ) : (
          <ul className="space-y-3">
            {drafts.map((draft) => {
              const topItems = draft.items.filter((i) => i.comboParentItemId === null);
              const totalQty = topItems.reduce((sum, i) => sum + i.qty, 0);
              const previewText = topItems
                .slice(0, 3)
                .map((i) => `${i.qty}x ${i.productName}`)
                .join(', ');
              const isConfirming = confirmDeleteId === draft.id;
              const isDeleting = deletingId === draft.id;

              return (
                <li
                  key={draft.id}
                  className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code text-[1rem] font-bold text-[var(--color-text-primary)]">
                          {draft.orderNumber}
                        </span>
                        <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                          {ORDER_TYPE_LABELS[draft.orderType]}
                        </span>
                      </div>
                      <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                        {formatDateTimeWib(draft.updatedAt)}
                        {draft.customerName ? ` | ${draft.customerName}` : ''}
                        {draft.deliveryChannel ? ` | ${draft.deliveryChannel}` : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[1.0625rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
                        {formatRupiah(draft.totalRp)}
                      </p>
                      <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                        {countLabel(totalQty, 'item')}
                      </p>
                    </div>
                  </div>

                  {previewText ? (
                    <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                      {previewText}
                      {topItems.length > 3 ? ` +${topItems.length - 3} more` : ''}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {isConfirming ? (
                      <>
                        <span className="mr-auto text-[0.875rem] font-medium text-[var(--color-destructive-text)]">
                          Delete this draft permanently?
                        </span>
                        <Button
                          variant="secondary"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="danger"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete(draft.id)}
                        >
                          <Trash size={18} weight="regular" aria-hidden="true" />
                          <span>{isDeleting ? 'Deleting...' : 'Yes, delete'}</span>
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="danger"
                          disabled={!isOnline || Boolean(deletingId)}
                          onClick={() => setConfirmDeleteId(draft.id)}
                        >
                          <Trash size={18} weight="regular" aria-hidden="true" />
                          <span>Delete draft</span>
                        </Button>
                        <Button
                          variant="primary"
                          disabled={!isOnline || Boolean(deletingId)}
                          onClick={() => onResumeDraft(draft)}
                        >
                          Continue
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {error && drafts.length > 0 ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
