import { useState } from 'react'
import { History, Maximize2, Trash2 } from 'lucide-react'
import type { GifHistoryEntry, ProjectState } from '@shared/contracts'
import type { ActionResult } from '../../hooks/use-workspace-controller'
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { Button, IconButton } from '../ui/Button'
import { SectionHeading } from '../ui/Field'
import { ConfirmDialog } from '../ui/Modal'
import { toast } from '../ui/Toast'
import { GifZoomDialog } from './GifZoomDialog'

export type HistoryPanelProps = {
  state: ProjectState
  /** 删除一条历史记录（只删除记录，不删除 GIF 文件） */
  onDeleteHistory: (id: string) => ActionResult
}

function formatSavedAt(iso: string): string {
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

function entryTitle(entry: GifHistoryEntry): string {
  return entry.label || entry.file.name
}

function entryMeta(entry: GifHistoryEntry): string {
  return `${entry.width}×${entry.height} · ${entry.frameDurationMs / 1000} 秒/帧${entry.savedAt ? ` · ${formatSavedAt(entry.savedAt)}` : ''}`
}

function suggestedGifName(entry: GifHistoryEntry): string {
  const label = entry.label.trim().replace(/\.[^.]+$/, '')
  return label ? `${label}.gif` : entry.file.name
}

/**
 * 第 4 步「历史记录」：只用卡片展示每次合成完成并自动保存的 GIF，点击卡片可放大预览。
 * 每张卡片可另存为或删除记录（删除记录不会删除 exports 目录里的 GIF 文件）。
 */
export function HistoryPanel({ state, onDeleteHistory }: HistoryPanelProps): React.JSX.Element {
  const [pendingDelete, setPendingDelete] = useState<GifHistoryEntry | null>(null)
  const [zoomEntry, setZoomEntry] = useState<GifHistoryEntry | null>(null)

  const confirmDelete = (): void => {
    const entry = pendingDelete
    setPendingDelete(null)
    if (!entry) return
    const res = onDeleteHistory(entry.id)
    if (res.error) {
      toast('warning', res.error)
      return
    }
    toast('success', '已删除历史记录')
  }

  const saveEntryAs = async (entry: GifHistoryEntry): Promise<void> => {
    try {
      const res = await getBridge().files.saveAs(state.id, entry.file.path, suggestedGifName(entry))
      if (res.saved && res.path) toast('success', `已另存为：${res.path}`)
    } catch (err) {
      toast('error', `另存为失败：${ipcErrorMessage(err)}`)
    }
  }

  return (
    <section aria-label="历史记录" data-testid="history-panel">
      <SectionHeading
        step="4"
        title="历史记录"
        description="每次合成 GIF 都会自动保存为一张卡片，最新在前；点击卡片可放大预览，可另存为或删除记录（删除记录不会删除模板文件夹里的 GIF 文件）。"
      />

      {state.gifHistory.length === 0 ? (
        <div
          className="wb-card flex flex-col items-center justify-center gap-2 px-6 py-14 text-center"
          data-testid="gif-history-empty"
        >
          <History className="h-8 w-8 text-[var(--wb-text-faint)]" aria-hidden="true" />
          <p className="text-sm font-medium">还没有历史记录</p>
          <p className="max-w-sm text-xs text-[var(--wb-text-muted)]">
            在第 3 步「GIF 合并」点击「合成 GIF」后，每次生成好的 GIF 会自动保存到这里。
          </p>
        </div>
      ) : (
        <ul
          className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4"
          aria-label="已保存的 GIF 历史"
          data-testid="gif-history"
        >
          {state.gifHistory.map((entry) => (
            <li
              key={entry.id}
              className="wb-card flex flex-col overflow-hidden"
              data-testid="gif-history-item"
            >
              <button
                type="button"
                onClick={() => setZoomEntry(entry)}
                aria-label={`放大预览 ${entryTitle(entry)}`}
                title="点击放大"
                data-testid="gif-history-zoom"
                className="group relative flex aspect-[4/5] w-full cursor-zoom-in items-center justify-center overflow-hidden bg-[var(--wb-surface-2)] p-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--wb-primary)]"
              >
                <img
                  src={`${mediaUrl(state.id, entry.file.path)}?v=${encodeURIComponent(entry.file.id)}`}
                  alt={entryTitle(entry)}
                  className="max-h-full max-w-full rounded object-contain shadow-[var(--wb-shadow-sm)]"
                  loading="lazy"
                  data-testid="gif-history-thumb"
                />
                <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100">
                  <Maximize2 className="h-3 w-3" aria-hidden="true" />
                  点击放大
                </span>
              </button>
              <div className="flex flex-col gap-2 border-t border-[var(--wb-border)] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium" data-testid="gif-history-label">
                    {entryTitle(entry)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--wb-text-muted)]">
                    {entryMeta(entry)}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void saveEntryAs(entry)}
                    data-testid="gif-history-saveas"
                  >
                    另存为…
                  </Button>
                  <IconButton
                    label={`删除历史记录 ${entryTitle(entry)}`}
                    onClick={() => setPendingDelete(entry)}
                    data-testid="gif-history-delete"
                    className="hover:bg-[var(--wb-danger-soft)] hover:text-[var(--wb-danger)]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {zoomEntry && (
        <GifZoomDialog
          open
          onOpenChange={(open) => {
            if (!open) setZoomEntry(null)
          }}
          src={`${mediaUrl(state.id, zoomEntry.file.path)}?v=${encodeURIComponent(zoomEntry.file.id)}`}
          title={entryTitle(zoomEntry)}
          meta={entryMeta(zoomEntry)}
          footer={
            <>
              <Button size="sm" variant="secondary" onClick={() => void saveEntryAs(zoomEntry)}>
                另存为…
              </Button>
              <Button size="sm" variant="primary" onClick={() => setZoomEntry(null)}>
                关闭
              </Button>
            </>
          }
        />
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="删除历史记录"
        message={
          <>
            确定删除「<strong>{pendingDelete ? entryTitle(pendingDelete) : ''}</strong>
            」这张卡片吗？只删除记录，对应的 GIF 文件仍保留在模板文件夹的 exports 目录中。
          </>
        }
        confirmLabel="删除记录"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  )
}
