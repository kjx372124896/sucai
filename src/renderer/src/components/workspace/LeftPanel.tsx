import type { WorkspaceMode } from '@shared/contracts'
import { cn } from '../../lib/cn'
import { useProjectStore } from '../../stores/project-store'
import { ProductRefsPanel } from './ProductRefsPanel'
import { TemplateSlots } from './TemplateSlots'

export type LeftPanelProps = {
  onOpenMaskEditor: (index: 0 | 1 | 2) => void
}

/** 左栏素材区：工作模式切换 + 商品参考图 + 3 个模板槽位。 */
export function LeftPanel({ onOpenMaskEditor }: LeftPanelProps): React.JSX.Element {
  const project = useProjectStore((s) => s.currentProject)
  const updateState = useProjectStore((s) => s.updateState)
  const mode: WorkspaceMode = project?.mode ?? 'ai'
  const busy = project
    ? project.promptRun.status === 'generating' ||
      project.groups.some((g) => g.status === 'generating' || g.status === 'splitting')
    : false

  const setMode = (next: WorkspaceMode): void => {
    if (!project || busy || next === mode) return
    updateState((p) => ({ ...p, mode: next }), { immediate: true })
  }

  return (
    <div className="flex flex-col gap-5 p-4" data-testid="left-panel">
      <section aria-label="工作模式" data-testid="mode-switch">
        <h2 className="mb-2 text-sm font-semibold">工作模式</h2>
        <div
          role="group"
          aria-label="选择工作模式"
          className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--wb-surface-3)] p-1"
        >
          {(
            [
              { id: 'ai', label: 'AI 模式' },
              { id: 'upload', label: '上传模式' }
            ] as const
          ).map((item) => {
            const active = mode === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-testid={`mode-${item.id}`}
                disabled={busy}
                onClick={() => setMode(item.id)}
                className={cn(
                  'rounded-md px-2 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                  active
                    ? 'bg-[var(--wb-surface)] text-[var(--wb-text)] shadow-sm'
                    : 'text-[var(--wb-text-muted)] hover:text-[var(--wb-text)]'
                )}
              >
                {item.label}
              </button>
            )
          })}
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-[var(--wb-text-muted)]">
          {mode === 'ai'
            ? '用文本/图片模型生成提示词与买家秀四宫格图片'
            : '跳过提示词与 AI 出图，在右侧为每一组手动拖入 3–4 张图片'}
        </p>
      </section>
      <ProductRefsPanel />
      <div className="h-px bg-[var(--wb-border)]" aria-hidden="true" />
      <TemplateSlots onOpenMaskEditor={onOpenMaskEditor} />
    </div>
  )
}
