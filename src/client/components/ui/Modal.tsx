import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { X } from '@phosphor-icons/react';

export interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
  /** Takes focus on open instead of the first focusable element (the close button). */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getAttribute('aria-hidden') !== 'true' && el.getAttribute('tabindex') !== '-1'
  );
}

export interface ModalDialogOptions {
  /** Takes focus on open; without it the first focusable element in the dialog does. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Puts focus back on what had it before the dialog opened, when that is still on the page. */
  restoreFocus?: boolean;
}

/** The first dialog sits where every dialog used to (Tailwind z-50); each one opened over it goes one higher. */
export const MODAL_BASE_Z_INDEX = 50;

/**
 * The dialogs open right now, oldest first, each with its layer (0 for the first). A dialog can open
 * over another one (the Delete menu? confirm over the Edit menu & recipe form), so only the last one
 * answers Escape and Tab, and the page stays locked until the last one closes, whichever order they
 * close in. A new dialog takes one more than the highest layer still open, not the number open, so it
 * stays above a dialog that was opened before another one closed.
 */
const openDialogs: { layer: number }[] = [];
let pageOverflowBeforeDialogs = '';

/**
 * The keyboard side of a modal dialog, shared by Modal and the cashier's options popup: focus moves
 * into the dialog on open, Tab and Shift+Tab stay inside it, Escape closes it, and the page behind
 * does not scroll while it is open. Returns the dialog's layer (0 when no other dialog is open), so
 * a dialog opened over another can be drawn above it: z-index is MODAL_BASE_Z_INDEX + layer.
 */
export function useModalDialog(
  open: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  { initialFocusRef, restoreFocus = true }: ModalDialogOptions = {},
): number {
  const [layer, setLayer] = useState(0);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open) {
      return;
    }

    const entry = {
      layer: openDialogs.reduce((highest, dialog) => Math.max(highest, dialog.layer + 1), 0),
    };
    if (openDialogs.length === 0) {
      pageOverflowBeforeDialogs = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openDialogs.push(entry);
    setLayer(entry.layer);

    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const dialogEl = dialogRef.current;
    const initialFocus = initialFocusRef?.current ?? null;
    if (initialFocus) {
      initialFocus.focus();
    } else if (dialogEl) {
      const focusables = getFocusableElements(dialogEl);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialogEl.focus();
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== entry) {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) {
        return;
      }

      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || active === dialogRef.current || !dialogRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      openDialogs.splice(openDialogs.indexOf(entry), 1);
      if (openDialogs.length === 0) {
        document.body.style.overflow = pageOverflowBeforeDialogs;
      }
      const opener = openerRef.current;
      openerRef.current = null;
      if (restoreFocus && opener && opener.isConnected) {
        opener.focus();
      }
    };
    // The refs and options are read once per opening; onClose is read through its ref.
  }, [open]);

  return layer;
}

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  maxWidthClass = 'max-w-lg',
  initialFocusRef,
}: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const layer = useModalDialog(open, dialogRef, onClose, { initialFocusRef });

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-4"
      style={{ zIndex: MODAL_BASE_Z_INDEX + layer }}
      role="presentation"
    >
      <div
        className="fixed inset-0 bg-[var(--color-overlay)]"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative z-10 w-full ${maxWidthClass} max-h-[calc(100vh-2rem)] flex flex-col rounded-[var(--radius-lg)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] shadow-[var(--shadow-modal)]`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border-divider)] px-6 py-4">
          <h2
            id={titleId}
            className="text-title font-bold leading-snug text-[var(--color-text-primary)]"
          >
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <X size={20} weight="regular" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 pb-[max(20px,env(safe-area-inset-bottom))]">
          {children}
        </div>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-border-divider)] px-6 py-4 pb-[max(20px,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
