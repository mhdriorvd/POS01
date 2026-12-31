import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { MIN_STAND_COUNT, standLabel } from '../../../shared/stands';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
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
  const inputRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState('');

  // Every opening starts with an empty field.
  useEffect(() => {
    if (open) {
      setTyped('');
      setTypedError('');
    }
  }, [open]);

  // Typing the number is faster than scrolling when the outlet has many stands.
  const handleTypedSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const raw = typed.trim();
    const stand = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
    if (!Number.isInteger(stand)) {
      setTypedError(`Type a number from ${MIN_STAND_COUNT} to ${standCount}.`);
      return;
    }
    if (stand < MIN_STAND_COUNT || stand > standCount) {
      setTypedError(
        `Stand ${stand} doesn't exist. This outlet has stands ${MIN_STAND_COUNT} to ${standCount}.`,
      );
      return;
    }
    onSelect(stand);
  };

  return (
    <Modal
      open={open}
      title="Choose stand number"
      onClose={onClose}
      maxWidthClass="max-w-lg"
      initialFocusRef={inputRef}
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
      <form onSubmit={handleTypedSubmit} noValidate className="mb-4 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <LabeledInput
            ref={inputRef}
            id="stand-number-input"
            label="Stand number"
            srOnlyLabel
            inputMode="numeric"
            enterKeyHint="done"
            autoComplete="off"
            placeholder={`Type a number, ${MIN_STAND_COUNT} to ${standCount}`}
            value={typed}
            error={typedError || undefined}
            onChange={(event) => {
              setTyped(event.target.value);
              if (typedError) setTypedError('');
            }}
          />
        </div>
        <Button type="submit" variant="secondary" className="min-h-[48px] shrink-0">
          Use
        </Button>
      </form>
      {/* 5 x 5: numbers run left to right (1-5, then 6-10 on the next row) and five rows
          show at once: 5 x 56px tiles + 4 x 8px gaps = 312px, plus the 2px padding top and
          bottom (border-box, so it counts inside max-height) = 316px. More stands scroll down. */}
      <div className="grid max-h-[316px] grid-cols-5 gap-2 overflow-y-auto p-0.5">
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
