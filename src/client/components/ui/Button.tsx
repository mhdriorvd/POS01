import type { ButtonHTMLAttributes } from 'react';

/**
 * `pay` is the brown accent button: reserved for the money moment (the cashier Bill's Pay, confirm
 * paid, add to the bill). `payConfirm` is the dark green Complete payment of the payment popup.
 * `primary` is ink for every other main action. No variant has a border: the tiers are told apart
 * by fill alone.
 */
export type ButtonVariant = 'primary' | 'pay' | 'payConfirm' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--color-ink)] text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)] active:bg-[var(--color-ink)]',
  pay:
    'bg-[var(--color-accent)] text-[var(--color-on-accent)] enabled:hover:bg-[var(--color-accent-pressed)] enabled:active:bg-[var(--color-accent-pressed)]',
  // Complete payment in the payment popup: dark green, set apart from the brown `pay` button of the cashier
  // Bill that opens it, with a soft top-to-bottom gradient and a thin gloss (owner's calls 2026-12-30; the
  // two colours swapped places 2027-01-01). Hover and press drop the gradient for the flat pressed green.
  payConfirm:
    'bg-[var(--color-pay-confirm)] bg-[image:var(--gradient-pay-confirm)] text-[var(--color-on-pay)] shadow-[var(--shadow-pay-gloss)] enabled:hover:bg-none enabled:hover:bg-[var(--color-pay-confirm-pressed)] enabled:active:bg-none enabled:active:bg-[var(--color-pay-confirm-pressed)]',
  secondary:
    'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
  danger:
    'bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg-hover)]',
  ghost:
    'bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]',
};

/**
 * Disabled looks. A faded accent button is hard to read, so a disabled pay button ("Add a menu
 * item first") drops to the soft fill with secondary text (6.23:1) instead; the other tiers fade.
 */
const disabledClasses: Record<ButtonVariant, string> = {
  primary: 'disabled:opacity-60',
  pay: 'disabled:bg-[var(--color-surface-subtle)] disabled:text-[var(--color-text-secondary)]',
  payConfirm:
    'disabled:bg-none disabled:bg-[var(--color-surface-subtle)] disabled:text-[var(--color-text-secondary)] disabled:shadow-none',
  secondary: 'disabled:opacity-60',
  danger: 'disabled:opacity-60',
  ghost: 'disabled:opacity-60',
};

const sizeClasses: Record<ButtonSize, string> = {
  md: 'min-h-[48px] px-4 py-2 text-body font-semibold',
  lg: 'min-h-[56px] px-5 py-3 text-title font-bold',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  fullWidth = false,
  type = 'button',
  className = '',
  ...rest
}: ButtonProps) {
  const widthClass = fullWidth ? 'w-full' : '';
  const merged = [
    'pressable inline-flex items-center justify-center gap-2 rounded-[var(--radius-md)] leading-tight',
    'disabled:cursor-not-allowed',
    sizeClasses[size],
    variantClasses[variant],
    disabledClasses[variant],
    widthClass,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return <button type={type} className={merged} {...rest} />;
}
