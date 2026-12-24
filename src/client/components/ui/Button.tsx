import type { ButtonHTMLAttributes } from 'react';

/**
 * `pay` is the only green button: reserved for the money moment (pay, confirm paid,
 * add to the bill). Every other main action uses the espresso `primary`.
 */
export type ButtonVariant = 'primary' | 'pay' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--color-nav-active)] text-[var(--color-on-nav-active)] border border-transparent hover:bg-[#44403C] active:bg-[var(--color-text-primary)]',
  pay:
    'bg-[var(--color-accent-pay)] text-[var(--color-on-accent-pay)] border border-transparent hover:bg-[var(--color-accent-pay-pressed)] active:bg-[var(--color-accent-pay-pressed)]',
  secondary:
    'bg-[var(--color-surface)] text-[var(--color-text-primary)] border border-[var(--color-border-control)] hover:bg-[var(--color-surface-subtle)]',
  danger:
    'bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] border border-[var(--color-destructive)] hover:bg-[#FEE2E2]',
  ghost:
    'bg-transparent text-[var(--color-text-primary)] border border-transparent hover:bg-[var(--color-surface-subtle)]',
};

const sizeClasses: Record<ButtonSize, string> = {
  md: 'min-h-[48px] px-4 py-2 text-[0.875rem] font-semibold',
  lg: 'min-h-[56px] px-5 py-3 text-[1.125rem] font-bold',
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
    'disabled:opacity-60 disabled:cursor-not-allowed',
    sizeClasses[size],
    variantClasses[variant],
    widthClass,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return <button type={type} className={merged} {...rest} />;
}
