import { create } from 'zustand'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { cn } from '../../lib/cn'

export type ToastKind = 'info' | 'success' | 'warning' | 'error'

export type ToastItem = { id: number; kind: ToastKind; message: string }

type ToastState = {
  toasts: ToastItem[]
  push(kind: ToastKind, message: string): void
  dismiss(id: number): void
}

let nextId = 1

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push(kind, message) {
    const id = nextId++
    set({ toasts: [...get().toasts.slice(-3), { id, kind, message }] })
    setTimeout(() => get().dismiss(id), kind === 'error' ? 7000 : 4000)
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  }
}))

export function toast(kind: ToastKind, message: string): void {
  useToastStore.getState().push(kind, message)
}

const STYLES: Record<ToastKind, string> = {
  info: 'border-[var(--wb-border)] bg-[var(--wb-surface)]',
  success: 'border-[var(--wb-success)] bg-[var(--wb-success-soft)]',
  warning: 'border-[var(--wb-warning)] bg-[var(--wb-warning-soft)]',
  error: 'border-[var(--wb-danger)] bg-[var(--wb-danger-soft)]'
}

const ICONS: Record<ToastKind, React.JSX.Element> = {
  info: <Info className="h-4 w-4 shrink-0 text-[var(--wb-primary)]" aria-hidden="true" />,
  success: (
    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--wb-success)]" aria-hidden="true" />
  ),
  warning: (
    <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--wb-warning)]" aria-hidden="true" />
  ),
  error: <XCircle className="h-4 w-4 shrink-0 text-[var(--wb-danger)]" aria-hidden="true" />
}

export function Toaster(): React.JSX.Element {
  const toasts = useToastStore((s) => s.toasts)
  const dismiss = useToastStore((s) => s.dismiss)
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-[min(380px,90vw)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' || t.kind === 'warning' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[13px] leading-snug text-[var(--wb-text)] shadow-[var(--wb-shadow)]',
            STYLES[t.kind]
          )}
        >
          {ICONS[t.kind]}
          <span className="min-w-0 flex-1 break-words">{t.message}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => dismiss(t.id)}
            className="-mr-1 -mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--wb-text-muted)] hover:bg-black/10"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}
