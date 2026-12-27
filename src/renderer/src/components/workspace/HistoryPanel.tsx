import { useState } from 'react'
import {
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  Eraser,
  ExternalLink,
  History,
  RefreshCw,
  Trash2
} from 'lucide-react'
import { GIF_STALE_MESSAGE, type GifHistoryEntry, type ProjectState } from '@shared/contracts'
import type { ActionResult } from '../../hooks/use-workspace-controller'
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { Button, IconButton } from '../ui/Button'
import { Badge, Field, SectionHeading } from '../ui/Field'
import { ConfirmDialog, Modal } from '../ui/Modal'
import { toast } from '../ui/Toast'

export type HistoryPanelProps = {
  state: ProjectState
  gifBusy: boolean
  /** 提示词/出图/切图中：此时不能保存或清空 */
  roundBusy: boolean
  /** 把当前 GIF 记入本模板的历史记录（同一文件重复保存只更新名称） */
  onSaveGif: (label: string) => ActionResult
  /** 删除一条历史记录（只删除记录，不删除 GIF 文件） */
  onDeleteHistory: (id: string) => ActionResult
  /** 清空本轮商品数据，保留模板、蒙版与历史记录 */
  onClearRound: () => ActionResult
  /** 跳到第 3 步「GIF 合并」 */
  onGoToGif: () => void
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

function suggestedGifName(entry: GifHistoryEntry): string {
  const label = entry.label.trim().replace(/\.[^.]+$/, '')
  return label ? `${label}.gif` : entry.file.name
}

/** 第 4 步「历史记录」：保存当前生成的 GIF、查看/另存/删除历史记录、清空本轮换下一个商品。 */
export function HistoryPanel({
  state,
  gifBusy,
  roundBusy,
  onSaveGif,
  onDeleteHistory,
  onClearRound,
  onGoToGif
}: HistoryPanelProps): React.JSX.Element {
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<GifHistoryEntry | null>(null)

  const gif = state.gif
  const stale = Boolean(gif.file) && gif.stale
  const currentSaved = gif.file
    ? state.gifHistory.find((h) => h.file.id === gif.file!.id)
    : undefined
  const hasRoundContent =
    state.productRefs.length > 0 ||
    state.prompts.length > 0 ||
    gif.status !== 'idle' ||
    Boolean(gif.file) ||
    state.groups.some(
      (g) =>
        g.status !== 'idle' || Boolean(g.result) || Boolean(g.tiles?.length) || Boolean(g.error)
    )
  const clearBlocked = roundBusy || gifBusy || !hasRoundContent
  const saveBlocked = roundBusy || gifBusy

  const openSaveDialog = (): void => {
    setLabelDraft(currentSaved?.label ?? '')
    setSaveDialogOpen(true)
  }

  const confirmSave = (): void => {
    const res = onSaveGif(labelDraft)
    if (res.error) {
      toast('warning', res.error)
      return
    }
    setSaveDialogOpen(false)
    toast('success', currentSaved ? '已更新保存信息' : '已保存到模板的历史记录')
  }

  const confirmClear = (): void => {
    setClearConfirmOpen(false)
    const res = onClearRound()
    if (res.error) {
      toast('warning', res.error)
      return
    }
    toast('success', '已清空本轮，可继续用同一模板生成下一个商品')
  }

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

  const saveCurrentAs = async (): Promise<void> => {
    if (!gif.file) return
    try {
      const res = await getBridge().files.saveAs(state.id, gif.file.path, gif.file.name)
      if (res.saved && res.path) toast('success', `已另存为：${res.path}`)
    } catch (err) {
      toast('error', `另存为失败：${ipcErrorMessage(err)}`)
    }
  }

  const revealCurrent = async (): Promise<void> => {
    if (!gif.file) return
    try {
      await getBridge().files.revealInFolder(state.id, gif.file.path)
    } catch (err) {
      toast('error', `打开目录失败：${ipcErrorMessage(err)}`)
    }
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
        description="保存本轮生成的 GIF 并管理本模板下已保存的商品 GIF；历史记录在清空本轮后仍保留，删除记录不会删除模板文件夹里的 GIF 文件。"
      />

      <div className="wb-card p-4" data-testid="current-gif-card">
        <div className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
          <BookmarkPlus className="h-4 w-4 text-[var(--wb-primary)]" aria-hidden="true" />
          本轮 GIF
        </div>

        {gif.file ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <div className="w-full max-w-[240px] shrink-0 overflow-hidden rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)] p-2">
              <img
                src={`${mediaUrl(state.id, gif.file.path)}?v=${encodeURIComponent(gif.file.id)}`}
                alt="本轮 GIF 预览"
                className="mx-auto block max-h-52 w-auto max-w-full rounded"
                data-testid="current-gif-preview"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{gif.file.name}</span>
                {stale ? (
                  <Badge tone="warning" testId="gif-stale">
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    {GIF_STALE_MESSAGE}
                  </Badge>
                ) : (
                  gif.status === 'ready' && (
                    <Badge tone="success" testId="gif-ready-badge">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      已合成
                    </Badge>
                  )
                )}
                {currentSaved && (
                  <Badge tone="primary" testId="gif-saved-badge">
                    <BookmarkCheck className="h-3 w-3" aria-hidden="true" />
                    已保存到历史
                  </Badge>
                )}
              </div>
              <p
                className="mt-1 text-xs text-[var(--wb-text-muted)]"
                data-testid="current-gif-meta"
              >
                {gif.width ?? gif.file.width}×{gif.height ?? gif.file.height} ·{' '}
                {gif.frameDurationMs / 1000} 秒/帧 · 3 帧循环
              </p>
              {stale && (
                <p className="mt-1 text-[11px] text-[var(--wb-warning)]">
                  内容已在上次合成后发生变化，建议回到第 3 步重新合成后再保存。
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />}
                  disabled={saveBlocked}
                  onClick={openSaveDialog}
                  data-testid="save-gif-button"
                >
                  {currentSaved ? '更新保存信息' : '保存 GIF'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void saveCurrentAs()}
                  data-testid="current-gif-saveas-button"
                >
                  另存为…
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => void revealCurrent()}
                  data-testid="gif-reveal-button"
                >
                  打开所在目录
                </Button>
              </div>
              <p className="mt-2 text-[11px] text-[var(--wb-text-faint)]">
                「保存
                GIF」会把当前动图记入下方历史记录（可填写商品名称便于区分）；保存后即可「清空本轮」换下一个商品。
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-[var(--wb-border-strong)] px-4 py-5">
            <p className="text-xs text-[var(--wb-text-muted)]">
              还没有合成 GIF。完成第 3 步「GIF 合并」后会自动来到这里保存与查看历史。
            </p>
            <Button
              size="sm"
              variant="secondary"
              icon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onGoToGif}
              data-testid="go-to-gif-step"
            >
              前往第 3 步合成 GIF
            </Button>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--wb-border)] pt-3">
          <Button
            variant="secondary"
            icon={<Eraser className="h-3.5 w-3.5" aria-hidden="true" />}
            disabled={clearBlocked}
            onClick={() => setClearConfirmOpen(true)}
            data-testid="clear-round-button"
            title={
              roundBusy || gifBusy
                ? '任务进行中，完成或取消后才能清空本轮'
                : '清空本轮商品数据，保留模板、蒙版与历史记录'
            }
          >
            清空本轮，换下一个商品
          </Button>
          <span className="text-[11px] text-[var(--wb-text-faint)]">
            清空参考图、提示词、生成结果与当前 GIF
            记录；模板、蒙版与历史记录保留，本轮文件仍保留在模板文件夹。
          </span>
        </div>
      </div>

      <div className="wb-card mt-4 p-4" data-testid="gif-history">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold">
            <History className="h-4 w-4 text-[var(--wb-primary)]" aria-hidden="true" />
            历史记录
            <span className="font-normal text-[var(--wb-text-muted)]">
              （{state.gifHistory.length}）
            </span>
          </h4>
          <span className="text-[11px] text-[var(--wb-text-faint)]">
            已保存的商品 GIF 保留在模板里，最新在前；可再次另存为或删除记录
          </span>
        </div>

        {state.gifHistory.length === 0 ? (
          <p
            className="rounded-lg border border-dashed border-[var(--wb-border-strong)] px-4 py-6 text-center text-xs text-[var(--wb-text-muted)]"
            data-testid="gif-history-empty"
          >
            还没有历史记录。点击上方「保存 GIF」后，每个商品的 GIF 会按保存时间出现在这里。
          </p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="已保存的 GIF 历史">
            {state.gifHistory.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center gap-3 rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)]/60 p-2"
                data-testid="gif-history-item"
              >
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)]">
                  <img
                    src={`${mediaUrl(state.id, entry.file.path)}?v=${encodeURIComponent(entry.file.id)}`}
                    alt={entry.label || '历史 GIF'}
                    className="h-full w-full object-cover"
                    data-testid="gif-history-thumb"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium" data-testid="gif-history-label">
                    {entry.label || '未命名商品'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--wb-text-muted)]">
                    {entry.width}×{entry.height} · {entry.frameDurationMs / 1000} 秒/帧
                    {entry.savedAt ? ` · ${formatSavedAt(entry.savedAt)}` : ''}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void saveEntryAs(entry)}
                  data-testid="gif-history-saveas"
                >
                  另存为…
                </Button>
                <IconButton
                  label={`删除历史记录 ${entry.label || '未命名商品'}`}
                  onClick={() => setPendingDelete(entry)}
                  data-testid="gif-history-delete"
                  className="hover:bg-[var(--wb-danger-soft)] hover:text-[var(--wb-danger)]"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal
        open={saveDialogOpen}
        onOpenChange={setSaveDialogOpen}
        title={currentSaved ? '更新保存信息' : '保存 GIF'}
        description="保存后会把当前 GIF 记入本模板的「历史记录」，清空本轮后仍可回看与再次另存。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSaveDialogOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onClick={confirmSave} data-testid="confirm-save-gif-button">
              保存
            </Button>
          </>
        }
      >
        <Field
          label="商品名称（可选）"
          htmlFor="gif-history-label-input"
          hint="用于在历史记录里区分不同商品的 GIF，例如：白色 L 码 / 黑色款"
        >
          <input
            id="gif-history-label-input"
            className="wb-input"
            maxLength={80}
            value={labelDraft}
            placeholder="例如：白色 L 码"
            autoFocus
            onChange={(e) => setLabelDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirmSave()
            }}
            data-testid="gif-history-label-input"
          />
        </Field>
      </Modal>

      <ConfirmDialog
        open={clearConfirmOpen}
        title="清空本轮"
        message={
          <>
            将清空本轮的<strong>商品参考图、提示词、三组生成结果与 GIF 记录</strong>
            ，模板 1–3 的图片与蒙版、供应商设置和历史记录会保留。本轮文件仍保留在模板文件夹中。
          </>
        }
        confirmLabel="清空，换下一个商品"
        danger
        onConfirm={confirmClear}
        onCancel={() => setClearConfirmOpen(false)}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        title="删除历史记录"
        message={
          <>
            确定删除历史记录「<strong>{pendingDelete?.label || '未命名商品'}</strong>
            」吗？只删除这条记录，对应的 GIF 文件仍保留在模板文件夹的 exports 目录中。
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
