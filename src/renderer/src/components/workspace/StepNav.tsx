import { Check } from 'lucide-react'
import type { ProjectState } from '@shared/contracts'
import { cn } from '../../lib/cn'
import { isStepDone, type WorkspaceStep } from '../../lib/workspace-steps'

const STEPS: Array<{ id: WorkspaceStep; title: string; hint: string }> = [
  { id: 1, title: '生成提示词', hint: '3 份互不相同的提示词' },
  { id: 2, title: '生成并选图', hint: '并发出图 · 切图 · 选 3 张' },
  { id: 3, title: 'GIF 合并', hint: '模板合成 · 3 帧循环 GIF' },
  { id: 4, title: '历史记录', hint: '保存 · 另存 · 删除' }
]

/** 操作页步骤导航：四步可点击切换，显示完成状态（✓）与当前步骤。 */
export function StepNav({
  state,
  step,
  onSelect
}: {
  state: ProjectState
  step: WorkspaceStep
  onSelect: (step: WorkspaceStep) => void
}): React.JSX.Element {
  const uploadMode = state.mode === 'upload'
  const steps = uploadMode
    ? STEPS.filter((s) => s.id !== 1).map((s) =>
        s.id === 2 ? { ...s, title: '上传并选图', hint: '每组拖入 3–4 张 · 选 3 张' } : s
      )
    : STEPS
  return (
    <nav aria-label="工作步骤" data-testid="step-nav">
      <ol className="flex items-stretch gap-1.5">
        {steps.map((s, displayIndex) => {
          const active = s.id === step
          const done = isStepDone(s.id, state)
          const hint =
            s.id === 4 ? `已保存 ${state.gifHistory.length} 条` : done ? '已完成' : s.hint
          return (
            <li key={s.id} className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => onSelect(s.id)}
                aria-current={active ? 'step' : undefined}
                data-testid={`step-nav-${s.id}`}
                data-done={done ? 'true' : 'false'}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wb-primary)]',
                  active
                    ? 'border-[var(--wb-primary)] bg-[var(--wb-primary-soft)]'
                    : 'border-transparent hover:border-[var(--wb-border)] hover:bg-[var(--wb-surface)]'
                )}
              >
                <span
                  className={cn(
                    'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                    active
                      ? 'bg-[var(--wb-primary)] text-[var(--wb-primary-contrast)]'
                      : done
                        ? 'bg-[var(--wb-success-soft)] text-[var(--wb-success)]'
                        : 'bg-[var(--wb-surface-3)] text-[var(--wb-text-muted)]'
                  )}
                >
                  {done && !active ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    displayIndex + 1
                  )}
                </span>
                <span className="min-w-0">
                  <span
                    className={cn(
                      'block truncate text-xs font-semibold',
                      active ? 'text-[var(--wb-text)]' : 'text-[var(--wb-text-muted)]'
                    )}
                  >
                    {s.title}
                  </span>
                  <span
                    className={cn(
                      'block truncate text-[11px]',
                      done && !active ? 'text-[var(--wb-success)]' : 'text-[var(--wb-text-faint)]'
                    )}
                  >
                    {hint}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
