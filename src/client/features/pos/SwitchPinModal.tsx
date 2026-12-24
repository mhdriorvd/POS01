import { useEffect, useState } from 'react';
import { Warning, WarningCircle } from '@phosphor-icons/react';
import {
  ApiError,
  authApi,
  type AuthTokenDto,
  type PublicUserDto,
} from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Numpad } from '../../components/ui/Numpad';
import { countLabel } from '../../lib/format';

export interface SwitchPinModalProps {
  open: boolean;
  activeCashierName: string;
  isOnline: boolean;
  onClose: () => void;
  onSwitched: (user: PublicUserDto) => void;
  onSubmitPin?: (pin: string) => Promise<AuthTokenDto>;
}

export function SwitchPinModal({
  open,
  activeCashierName,
  isOnline,
  onClose,
  onSwitched,
  onSubmitPin,
}: SwitchPinModalProps) {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setPin('');
    setError('');
    setSubmitting(false);
  }, [open]);

  const handleSubmit = async () => {
    if (!isOnline || submitting) return;
    if (!/^\d{4,8}$/.test(pin)) {
      setError('The PIN must be 4 to 8 digits.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const response = onSubmitPin ? await onSubmitPin(pin) : await authApi.switchPin(pin);
      setPin('');
      onSwitched(response.user);
      onClose();
    } catch (err) {
      setPin('');
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't switch cashier. Check the PIN and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Switch cashier"
      onClose={onClose}
      maxWidthClass="max-w-sm"
      footer={
        <Button variant="secondary" disabled={submitting} onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
          Current cashier:{' '}
          <span className="font-semibold text-[var(--color-text-primary)]">
            {activeCashierName}
          </span>
        </p>

        {!isOnline ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>Switching cashier by PIN needs an internet connection.</span>
          </div>
        ) : null}

        <div
          aria-label="Cashier PIN"
          aria-live="polite"
          className="flex min-h-[56px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] px-4"
        >
          {pin.length > 0 ? (
            <span className="flex items-center gap-2.5" aria-label={`${countLabel(pin.length, 'digit')} entered`}>
              {Array.from({ length: pin.length }).map((_, index) => (
                <span
                  key={index}
                  aria-hidden="true"
                  className="h-3.5 w-3.5 rounded-full bg-[var(--color-text-primary)]"
                />
              ))}
            </span>
          ) : (
            <span className="text-[0.875rem] text-[var(--color-text-secondary)]">
              Enter a 4 to 8 digit PIN
            </span>
          )}
        </div>

        <Numpad
          value={pin}
          onChange={(nextValue) => {
            setError('');
            setPin(nextValue.replace(/[^\d]/g, '').slice(0, 8));
          }}
          onSubmit={() => void handleSubmit()}
          submitLabel={submitting ? 'Verifying...' : 'Switch cashier'}
          maxLength={8}
          disabled={!isOnline || submitting}
        />

        {error ? (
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
