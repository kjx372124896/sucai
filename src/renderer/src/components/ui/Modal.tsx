import type { ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '../../lib/cn'

export type ModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  size?: 'md' | 'lg' | 'xl'
  /** 关闭按钮/遮罩点击/ESC 是否允许关闭（拖拽编辑时可关闭） */
  dismissible?: boolean
}

const SIZES: Record<NonNullable<ModalProps['size']>, string> = {
  md: 'w-[min(92vw,560px)]',
  lg: 'w-[min(94vw,780px)]',
  xl: 'w-[min(96vw,1040px)]'
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true
}: ModalProps): React.JSX.Element {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <DialogPrimitive.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-text)] shadow-[var(--wb-shadow)] focus:outline-none',
            SIZES[size]
          )}
          onEscapeKeyDown={(e) => {
            if (!dismissible) e.preventDefault()
          }}
          onPointerDownOutside={(e) => {
            if (!dismissible) e.preventDefault()
          }}
          onInteractOutside={(e) => {
            if (!dismissible) e.preventDefault()
          }}
        >
          <header className="flex items-start justify-between gap-4 border-b border-[var(--wb-border)] px-5 py-3.5">
            <div className="min-w-0">
              <DialogPrimitive.Title className="text-base font-semibold tracking-tight">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-0.5 text-xs text-[var(--wb-text-muted)]">
                  {description}
                </DialogPrimitive.Description>
              ) : (
                <DialogPrimitive.Description className="sr-only">
                  {title}
                </DialogPrimitive.Description>
              )}
            </div>
            {dismissible && (
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  aria-label="关闭"
                  className="-mr-1 -mt-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--wb-text-muted)] hover:bg-[var(--wb-surface-2)] hover:text-[var(--wb-text)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </DialogPrimitive.Close>
            )}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && (
            <footer className="flex items-center justify-end gap-2 border-t border-[var(--wb-border)] px-5 py-3">
              {footer}
            </footer>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export type ConfirmDialogProps = {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  busy = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps): React.JSX.Element {
  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) onCancel()
      }}
      title={title}
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="inline-flex h-9 items-center rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface)] px-3.5 text-sm font-medium hover:bg-[var(--wb-surface-2)] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={cn(
              'inline-flex h-9 items-center rounded-lg px-3.5 text-sm font-medium text-white disabled:opacity-50',
              danger
                ? 'bg-[var(--wb-danger)] hover:brightness-110'
                : 'bg-[var(--wb-primary)] hover:bg-[var(--wb-primary-hover)]'
            )}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-sm leading-relaxed text-[var(--wb-text)]">{message}</div>
    </Modal>
  )
}
