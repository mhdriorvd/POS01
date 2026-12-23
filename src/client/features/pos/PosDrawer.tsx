import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { X } from '@phosphor-icons/react';

export interface PosDrawerProps {
  open: boolean;
  side: 'left' | 'right';
  ariaLabel: string;
  closeAriaLabel: string;
  onClose: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  headerContent: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
  suspendFocusTrap?: boolean;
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
    (el) => el.getAttribute('aria-hidden') !== 'true' && el.getAttribute('tabindex') !== '-1',
  );
}

export function PosDrawer({
  open,
  side,
  ariaLabel,
  closeAriaLabel,
  onClose,
  triggerRef,
  headerContent,
  children,
  footer,
  widthClass = 'w-80 max-w-[85vw]',
  suspendFocusTrap = false,
}: PosDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const suspendFocusTrapRef = useRef(suspendFocusTrap);
  suspendFocusTrapRef.current = suspendFocusTrap;

  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const target =
          triggerRef?.current && triggerRef.current.isConnected
            ? triggerRef.current
            : openerRef.current && openerRef.current.isConnected
              ? openerRef.current
              : null;
        openerRef.current = null;
        target?.focus();
      }
      return;
    }

    wasOpenRef.current = true;
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (suspendFocusTrapRef.current) {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !panelRef.current) {
        return;
      }

      const focusables = getFocusableElements(panelRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || active === panelRef.current || !panelRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !panelRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, triggerRef]);

  if (!open) {
    return null;
  }

  const borderClass =
    side === 'left'
      ? 'border-r border-[var(--color-border-divider)]'
      : 'border-l border-[var(--color-border-divider)]';

  return (
    <div
      className={`fixed inset-0 z-50 flex ${side === 'right' ? 'justify-end' : ''}`}
      role="presentation"
    >
      <div
        aria-hidden="true"
        className="fixed inset-0 bg-[#1C1917]/50"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={`relative z-10 flex h-full ${widthClass} flex-col ${borderClass} bg-[var(--color-surface)] shadow-[var(--shadow-modal)]`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-divider)] px-4 py-3">
          {headerContent}
          <button
            ref={closeBtnRef}
            type="button"
            aria-label={closeAriaLabel}
            onClick={onClose}
            className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <X size={20} weight="regular" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
        {footer ? (
          <div className="border-t border-[var(--color-border-divider)] p-3 pb-[calc(20px+env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
