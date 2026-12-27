import { useState } from 'react'
import { AlertTriangle, ArrowLeft, Check, Images, Loader2, Pencil, Settings } from 'lucide-react'
import { useProjectStore } from '../stores/project-store'
import { Button } from './ui/Button'

export function TopBar({ onOpenSettings }: { onOpenSettings: () => void }): React.JSX.Element {
  const project = useProjectStore((s) => s.currentProject)
  const saveStatus = useProjectStore((s) => s.saveStatus)
  const saveError = useProjectStore((s) => s.saveError)
  const renameProject = useProjectStore((s) => s.renameProject)
  const closeProject = useProjectStore((s) => s.closeProject)
  const retrySave = useProjectStore((s) => s.retrySave)

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const startEdit = (): void => {
    setDraft(project?.name ?? '')
    setEditing(true)
  }
  const commit = (): void => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed && trimmed !== project?.name) void renameProject(trimmed)
  }

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-[var(--wb-border)] bg-[var(--wb-surface)] px-4">
      <Button
        size="sm"
        variant="ghost"
        icon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
        onClick={() => void closeProject()}
        data-testid="back-button"
      >
        返回上一级
      </Button>
      <span className="mx-1 h-5 w-px bg-[var(--wb-border)]" aria-hidden="true" />
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--wb-primary)] text-[var(--wb-primary-contrast)]">
          <Images className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="shrink-0 text-sm font-semibold tracking-tight">图片工作台</span>
        <span className="text-[var(--wb-border-strong)]" aria-hidden="true">
          /
        </span>
        {editing ? (
          <input
            aria-label="模板名称"
            className="wb-input h-7 w-56 py-0 text-sm"
            value={draft}
            maxLength={120}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              if (e.key === 'Escape') setEditing(false)
            }}
          />
        ) : (
          <button
            type="button"
            onClick={startEdit}
            title="点击重命名模板"
            className="group inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-sm font-medium hover:bg-[var(--wb-surface-2)]"
          >
            <span className="truncate">{project?.name ?? '未命名模板'}</span>
            <Pencil
              className="h-3 w-3 shrink-0 text-[var(--wb-text-faint)] group-hover:text-[var(--wb-text-muted)]"
              aria-hidden="true"
            />
          </button>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-1.5 text-xs text-[var(--wb-text-muted)]"
          title={saveError}
        >
          {saveStatus === 'saved' && (
            <>
              <Check className="h-3.5 w-3.5 text-[var(--wb-success)]" aria-hidden="true" />
              已保存
            </>
          )}
          {saveStatus === 'saving' && (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              保存中…
            </>
          )}
          {saveStatus === 'error' && (
            <>
              <AlertTriangle className="h-3.5 w-3.5 text-[var(--wb-danger)]" aria-hidden="true" />
              <span className="text-[var(--wb-danger)]">保存失败</span>
              <Button size="sm" variant="secondary" onClick={() => void retrySave()}>
                重试
              </Button>
            </>
          )}
        </div>
        <span className="mx-1 h-5 w-px bg-[var(--wb-border)]" aria-hidden="true" />
        <Button
          size="sm"
          variant="ghost"
          icon={<Settings className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={onOpenSettings}
        >
          设置
        </Button>
      </div>
    </header>
  )
}
