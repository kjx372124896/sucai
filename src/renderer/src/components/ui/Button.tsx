import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '../../lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost'
export type ButtonSize = 'sm' | 'md'

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border-transparent bg-[var(--wb-primary)] text-[var(--wb-primary-contrast)] hover:bg-[var(--wb-primary-hover)]',
  secondary:
    'border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-text)] hover:bg-[var(--wb-surface-2)]',
  ghost: 'border-transparent bg-transparent text-[var(--wb-text)] hover:bg-[var(--wb-surface-2)]',
  danger: 'border-transparent bg-[var(--wb-danger)] text-white hover:brightness-110',
  'danger-ghost':
    'border-transparent bg-transparent text-[var(--wb-danger)] hover:bg-[var(--wb-danger-soft)]'
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-7 gap-1 rounded-md px-2.5 text-xs',
  md: 'h-9 gap-1.5 rounded-lg px-3.5 text-sm'
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  icon?: ReactNode
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps): React.JSX.Element {
  return (
    <button
      type={type}
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className
      )}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  )
}

export function IconButton({
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cn(
        'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--wb-text-muted)] transition-colors hover:bg-[var(--wb-surface-2)] hover:text-[var(--wb-text)] disabled:cursor-not-allowed disabled:opacity-40',
        className
      )}
    >
      {children}
    </button>
  )
}
