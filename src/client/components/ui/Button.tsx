import type { ButtonHTMLAttributes } from 'react';

/**
 * `pay` is the only terracotta button: reserved for the money moment (pay, confirm paid,
 * add to the bill). `primary` is ink for every other main action. No variant has a border:
 * the tiers are told apart by fill alone.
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
    'bg-[var(--color-ink)] text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)] active:bg-[var(--color-ink)]',
  pay:
    'bg-[var(--color-accent)] text-[var(--color-on-accent)] hover:bg-[var(--color-accent-pressed)] active:bg-[var(--color-accent-pressed)]',
  secondary:
    'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
  danger:
    'bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg-hover)]',
  ghost:
    'bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]',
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
