import { useState, type FormEvent } from 'react'
import { ArrowLeft, FolderOpen, Images, Plus, Settings, Trash2 } from 'lucide-react'
import type { ProjectSummary } from '@shared/ipc-contract'
import { mediaUrl } from '../lib/media'
import { useProjectStore } from '../stores/project-store'
import { Button, IconButton } from './ui/Button'
import { InlineError } from './ui/Field'
import { ConfirmDialog } from './ui/Modal'

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export function ProjectHome({ onOpenSettings }: { onOpenSettings: () => void }): React.JSX.Element {
  const projects = useProjectStore((s) => s.projects)
  const busy = useProjectStore((s) => s.busy)
  const error = useProjectStore((s) => s.error)
  const createProject = useProjectStore((s) => s.createProject)
  const openProject = useProjectStore((s) => s.openProject)
  const deleteProject = useProjectStore((s) => s.deleteProject)
  const showLauncher = useProjectStore((s) => s.showLauncher)

  const [name, setName] = useState('')
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null)

  const handleCreate = (e: FormEvent): void => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || busy) return
    void createProject(trimmed).then(() => setName(''))
  }

  const confirmDelete = (): void => {
    if (!pendingDelete) return
    const id = pendingDelete.id
    setPendingDelete(null)
    void deleteProject(id)
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--wb-bg)]">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--wb-border)] bg-[var(--wb-surface)] px-6">
        <div className="flex items-center gap-2.5">
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
            onClick={() => showLauncher()}
            data-testid="back-to-launcher"
          >
            返回上一级
          </Button>
          <span className="mx-1 h-5 w-px bg-[var(--wb-border)]" aria-hidden="true" />
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--wb-primary)] text-[var(--wb-primary-contrast)]">
            <Images className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="text-[15px] font-semibold leading-tight tracking-tight">
              图片工作台 · 动图模板
            </div>
            <div className="text-[11px] leading-tight text-[var(--wb-text-muted)]">
              一个模板可反复用于不同商品：选模板或新建模板
            </div>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={<Settings className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={onOpenSettings}
        >
          供应商设置
        </Button>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-8 py-8">
          <form
            onSubmit={handleCreate}
            className="wb-card flex flex-wrap items-end gap-3 p-4"
            aria-label="新建模板"
          >
            <div className="min-w-[220px] flex-1">
              <label
                htmlFor="new-template-name"
                className="mb-1 block text-xs font-medium text-[var(--wb-text-muted)]"
              >
                新建模板
              </label>
              <input
                id="new-template-name"
                className="wb-input"
                placeholder="输入模板名称，例如：春季家居服三格版式"
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={!name.trim()}
              loading={busy}
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
            >
              新建模板
            </Button>
          </form>
          <div className="mt-2 min-h-4">
            <InlineError message={error} />
          </div>

          <div className="mt-6 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-[var(--wb-text)]">我的模板</h2>
            <span className="text-xs text-[var(--wb-text-muted)]">共 {projects.length} 个</span>
          </div>

          {projects.length === 0 ? (
            <div className="wb-card mt-3 flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
              <FolderOpen className="h-8 w-8 text-[var(--wb-text-faint)]" aria-hidden="true" />
              <p className="text-sm font-medium">还没有模板</p>
              <p className="max-w-sm text-xs text-[var(--wb-text-muted)]">
                在上方输入名称新建模板。模板会保存 3 张模板图与蒙版，可反复用于不同商品的 GIF
                合成，重启应用后可以继续。
              </p>
            </div>
          ) : (
            <ul
              className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
              aria-label="模板列表"
            >
              {projects.map((p) => (
                <li
                  key={p.id}
                  className="wb-card group flex flex-col overflow-hidden"
                  data-testid="template-card"
                >
                  <button
                    type="button"
                    onClick={() => void openProject(p.id)}
                    disabled={busy}
                    className="block aspect-[16/9] w-full overflow-hidden bg-[var(--wb-surface-2)] text-left focus-visible:outline-offset-[-2px]"
                    aria-label={`打开模板 ${p.name}`}
                  >
                    {p.coverPath ? (
                      <img
                        src={`${mediaUrl(p.id, p.coverPath)}?t=${encodeURIComponent(p.updatedAt)}`}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none'
                        }}
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-[var(--wb-text-faint)]">
                        <Images className="h-7 w-7" aria-hidden="true" />
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-2 border-t border-[var(--wb-border)] px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => void openProject(p.id)}
                      disabled={busy}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-sm font-medium text-[var(--wb-text)]">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-[var(--wb-text-muted)]">
                        更新于 {formatTime(p.updatedAt)}
                      </div>
                    </button>
                    <IconButton
                      label={`删除模板 ${p.name}`}
                      onClick={() => setPendingDelete(p)}
                      className="hover:bg-[var(--wb-danger-soft)] hover:text-[var(--wb-danger)]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </IconButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="删除模板"
        message={
          <>
            确定删除模板「<strong>{pendingDelete?.name}</strong>
            」吗？模板内的素材、历史记录、导出文件与 GIF 都会被删除，且无法恢复。
          </>
        }
        confirmLabel="删除模板"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  )
}
