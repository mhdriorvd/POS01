import { useMemo } from 'react';
import { standLabel } from '../../../shared/stands';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

export interface StandPickerModalProps {
  open: boolean;
  /** How many numbers the outlet has: the tiles run from 1 to this. */
  standCount: number;
  selectedStand: number | null;
  /** Stands still on an order in the kitchen or ready. Marked, but the cashier can still pick them. */
  busyStands: ReadonlySet<number>;
  onSelect: (stand: number | null) => void;
  onClose: () => void;
}

const TILE_BASE =
  'pressable flex min-h-[56px] min-w-[56px] flex-col items-center justify-center rounded-[var(--radius-md)] px-1 py-1.5 text-center tabular-nums';

function tileTone(isSelected: boolean, isBusy: boolean): string {
  if (isSelected) return 'bg-[var(--color-accent)] text-[var(--color-on-accent)]';
  if (isBusy) {
    return 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] hover:brightness-95';
  }
  return 'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';
}

export function StandPickerModal({
  open,
  standCount,
  selectedStand,
  busyStands,
  onSelect,
  onClose,
}: StandPickerModalProps) {
  const stands = useMemo(
    () => Array.from({ length: standCount }, (_, index) => index + 1),
    [standCount],
  );

  return (
    <Modal
      open={open}
      title="Choose stand number"
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          {selectedStand !== null ? (
            <Button variant="secondary" onClick={() => onSelect(null)}>
              Clear stand
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {/* Five rows, numbers run down each column (1-5, then 6-10 in the next one), the
          way the stands sit in their rack. Many stands scroll sideways. */}
      <div className="grid grid-flow-col grid-rows-5 auto-cols-[minmax(72px,96px)] gap-2 overflow-x-auto p-0.5 pb-1.5">
        {stands.map((stand) => {
          const isSelected = selectedStand === stand;
          const isBusy = busyStands.has(stand);
          return (
            <button
              key={stand}
              type="button"
              aria-pressed={isSelected}
              aria-label={isBusy ? `${standLabel(stand)}, still on an open order` : standLabel(stand)}
              onClick={() => onSelect(stand)}
              className={`${TILE_BASE} ${tileTone(isSelected, isBusy)}`}
            >
              <span className="text-lead font-bold">{stand}</span>
              {isBusy ? (
                <span className="text-caption font-semibold leading-tight">Open order</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
