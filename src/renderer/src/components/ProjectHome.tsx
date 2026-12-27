import { useState, type FormEvent } from 'react'
import { ArrowLeft, FolderOpen, Images, Play, Plus, Settings, Trash2 } from 'lucide-react'
import type { ProjectSummary } from '@shared/ipc-contract'
import { mediaUrl } from '../lib/media'
import { useProjectStore } from '../stores/project-store'
import { Button, IconButton } from './ui/Button'
import { InlineError } from './ui/Field'
import { ConfirmDialog } from './ui/Modal'

/** 还没有成品 GIF 的模板用竖版比例占位（与默认 750×1190 成品 GIF 一致）。 */
const DEFAULT_COVER_ASPECT = 750 / 1190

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

/**
 * 模板卡片：封面展示该模板最后一次生成的成品 GIF（竖版比例贴合 GIF 尺寸），随 GIF 自动播放。
 * 还没有生成过 GIF 或动图加载失败时显示竖版占位。
 */
function TemplateCard({
  project,
  busy,
  onOpen,
  onDelete
}: {
  project: ProjectSummary
  busy: boolean
  onOpen: () => void
  onDelete: () => void
}): React.JSX.Element {
  const cover = project.gifCover
  const [failed, setFailed] = useState(false)
  const showGif = Boolean(cover) && !failed
  const aspectRatio =
    cover && cover.width > 0 && cover.height > 0
      ? `${cover.width} / ${cover.height}`
      : String(DEFAULT_COVER_ASPECT)

  return (
    <li className="wb-card group flex flex-col overflow-hidden" data-testid="template-card">
      <button
        type="button"
        onClick={onOpen}
        disabled={busy}
        style={{ aspectRatio }}
        className="relative block w-full overflow-hidden bg-[var(--wb-surface-2)] text-left focus-visible:outline-offset-[-2px]"
        aria-label={`打开模板 ${project.name}`}
      >
        {showGif && cover ? (
          <>
            <img
              src={`${mediaUrl(project.id, cover.path)}?v=${encodeURIComponent(cover.version)}`}
              alt={`${project.name} 最新成品动图`}
              loading="lazy"
              decoding="async"
              data-testid="template-card-gif"
              className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
              onError={() => setFailed(true)}
            />
            <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-white backdrop-blur-sm">
              <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
              GIF
            </span>
          </>
        ) : (
          <span className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center text-[var(--wb-text-faint)]">
            <Images className="h-8 w-8" aria-hidden="true" />
            <span className="text-[11px] leading-relaxed">
              {cover && failed ? '动图加载失败' : '生成 GIF 后在此显示成品动图'}
            </span>
          </span>
        )}
      </button>
      <div className="flex items-center gap-2 border-t border-[var(--wb-border)] px-3 py-2.5">
        <button type="button" onClick={onOpen} disabled={busy} className="min-w-0 flex-1 text-left">
          <div className="truncate text-sm font-medium text-[var(--wb-text)]">{project.name}</div>
          <div className="text-[11px] text-[var(--wb-text-muted)]">
            更新于 {formatTime(project.updatedAt)}
          </div>
        </button>
        <IconButton
          label={`删除模板 ${project.name}`}
          onClick={onDelete}
          className="hover:bg-[var(--wb-danger-soft)] hover:text-[var(--wb-danger)]"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </div>
    </li>
  )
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
              一个模板可反复用于不同商品，卡片封面为该模板最近一次生成的成品动图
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
              className="mt-4 grid grid-cols-2 items-start gap-4 sm:grid-cols-3 lg:grid-cols-4"
              aria-label="模板列表"
            >
              {projects.map((p) => (
                <TemplateCard
                  key={p.id}
                  project={p}
                  busy={busy}
                  onOpen={() => void openProject(p.id)}
                  onDelete={() => setPendingDelete(p)}
                />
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
