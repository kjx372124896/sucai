import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

export function Field({
  label,
  htmlFor,
  hint,
  error,
  className,
  children
}: {
  label: string
  htmlFor?: string
  hint?: ReactNode
  error?: string
  className?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={htmlFor} className="text-xs font-medium text-[var(--wb-text-muted)]">
        {label}
      </label>
      {children}
      {hint && !error && (
        <p className="text-[11px] leading-snug text-[var(--wb-text-faint)]">{hint}</p>
      )}
      {error && (
        <p role="alert" className="text-[11px] leading-snug text-[var(--wb-danger)]">
          {error}
        </p>
      )}
    </div>
  )
}

export function Badge({
  tone = 'neutral',
  className,
  testId,
  children
}: {
  tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger'
  className?: string
  testId?: string
  children: ReactNode
}): React.JSX.Element {
  const TONES: Record<string, string> = {
    neutral: 'bg-[var(--wb-surface-2)] text-[var(--wb-text-muted)] border-[var(--wb-border)]',
    primary: 'bg-[var(--wb-primary-soft)] text-[var(--wb-primary)] border-transparent',
    success: 'bg-[var(--wb-success-soft)] text-[var(--wb-success)] border-transparent',
    warning: 'bg-[var(--wb-warning-soft)] text-[var(--wb-warning)] border-transparent',
    danger: 'bg-[var(--wb-danger-soft)] text-[var(--wb-danger)] border-transparent'
  }
  return (
    <span
      data-testid={testId}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap',
        TONES[tone],
        className
      )}
    >
      {children}
    </span>
  )
}

export function SectionHeading({
  step,
  title,
  description,
  actions
}: {
  step?: string
  title: string
  description?: string
  actions?: ReactNode
}): React.JSX.Element {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div className="flex items-center gap-2.5">
        {step && (
          <span
            aria-hidden="true"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--wb-text)] text-xs font-semibold text-[var(--wb-bg)]"
          >
            {step}
          </span>
        )}
        <div>
          <h2 className="text-[15px] font-semibold leading-tight tracking-tight text-[var(--wb-text)]">
            {title}
          </h2>
          {description && (
            <p className="mt-0.5 text-xs text-[var(--wb-text-muted)]">{description}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}

export function InlineError({ message }: { message?: string }): React.JSX.Element | null {
  if (!message) return null
  return (
    <p role="alert" className="text-xs leading-snug text-[var(--wb-danger)]">
      {message}
    </p>
  )
}
