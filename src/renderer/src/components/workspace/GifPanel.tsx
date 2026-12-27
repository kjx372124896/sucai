import { useState } from 'react'
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  Eraser,
  ExternalLink,
  Film,
  History,
  Loader2,
  RefreshCw,
  Square
} from 'lucide-react'
import {
  GIF_STALE_MESSAGE,
  TEMPLATE_ASPECT_ERROR,
  canOpenCompositor,
  type GifFrameDurationMs,
  type GifHistoryEntry,
  type GifOutputLongEdge,
  type ProjectState
} from '@shared/contracts'
import { resolveGifCanvasSize } from '@shared/geometry'
import type { ActionResult } from '../../hooks/use-workspace-controller'
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { Button } from '../ui/Button'
import { Badge, Field } from '../ui/Field'
import { ConfirmDialog, Modal } from '../ui/Modal'
import { toast } from '../ui/Toast'

export type GifPanelProps = {
  state: ProjectState
  /** 3 张模板宽高比不一致时的错误文案 */
  aspectError?: string
  gifBusy: boolean
  gifProgress: number | null
  /** 提示词/出图/切图中：此时不能保存历史或清空本轮 */
  roundBusy: boolean
  onSetFrameDuration: (ms: GifFrameDurationMs) => void
  onSetOutputLongEdge: (px: GifOutputLongEdge) => void
  onEncode: () => void
  onCancel: () => void
  /** 把当前 GIF 记入本模板的历史记录（同一文件重复保存只更新名称） */
  onSaveGif: (label: string) => ActionResult
  /** 清空本轮商品数据，保留模板、蒙版与历史记录 */
  onClearRound: () => ActionResult
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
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

/** GIF 合成结果面板：合成按钮/进度、保存到历史、预览、过期提示、历史记录、清空本轮。 */
export function GifPanel({
  state,
  aspectError,
  gifBusy,
  gifProgress,
  roundBusy,
  onSetFrameDuration,
  onSetOutputLongEdge,
  onEncode,
  onCancel,
  onSaveGif,
  onClearRound
}: GifPanelProps): React.JSX.Element {
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)

  const check = canOpenCompositor(state)
  const blockReason = !check.ok ? check.reason : aspectError ? aspectError : undefined
  const gif = state.gif
  const stale = Boolean(gif.file) && gif.stale
  const pct = gifProgress === null ? 0 : Math.round(Math.min(1, Math.max(0, gifProgress)) * 100)
  const currentSaved = gif.file
    ? state.gifHistory.find((h) => h.file.id === gif.file!.id)
    : undefined
  const hasRoundContent =
    state.productRefs.length > 0 ||
    state.prompts.length > 0 ||
    state.gif.status !== 'idle' ||
    Boolean(state.gif.file) ||
    state.groups.some(
      (g) =>
        g.status !== 'idle' || Boolean(g.result) || Boolean(g.tiles?.length) || Boolean(g.error)
    )
  const clearBlocked = roundBusy || gifBusy || !hasRoundContent

  const reveal = async (): Promise<void> => {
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

  const saveAs = async (): Promise<void> => {
    if (!gif.file) return
    try {
      const res = await getBridge().files.saveAs(state.id, gif.file.path, gif.file.name)
      if (res.saved && res.path) toast('success', `已另存为：${res.path}`)
    } catch (err) {
      toast('error', `另存为失败：${ipcErrorMessage(err)}`)
    }
  }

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
    toast('success', currentSaved ? '已更新保存信息' : '已保存到本模板的历史记录')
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

  return (
    <div className="wb-card mt-4 p-4" data-testid="gif-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Film className="h-4 w-4 text-[var(--wb-primary)]" aria-hidden="true" />
          GIF 合成
        </div>
        <label htmlFor="gif-frame-duration" className="ml-2 text-xs text-[var(--wb-text-muted)]">
          帧间隔
        </label>
        <select
          id="gif-frame-duration"
          className="wb-input h-8 w-28 py-0 text-xs"
          value={gif.frameDurationMs}
          disabled={gifBusy}
          onChange={(e) => onSetFrameDuration(Number(e.target.value) as GifFrameDurationMs)}
          data-testid="gif-frame-duration"
        >
          <option value={1000}>1 秒/帧</option>
          <option value={2000}>2 秒/帧</option>
          <option value={3000}>3 秒/帧</option>
        </select>
        <label htmlFor="gif-output-long-edge" className="text-xs text-[var(--wb-text-muted)]">
          输出长边
        </label>
        <select
          id="gif-output-long-edge"
          className="wb-input h-8 w-28 py-0 text-xs"
          value={gif.outputLongEdge}
          disabled={gifBusy}
          onChange={(e) => onSetOutputLongEdge(Number(e.target.value) as GifOutputLongEdge)}
          data-testid="gif-output-long-edge"
        >
          <option value={1080}>1080 px</option>
          <option value={1440}>1440 px</option>
          <option value={1600}>1600 px</option>
        </select>

        <div className="ml-auto flex items-center gap-2">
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
            清空本轮
          </Button>
          {gifBusy ? (
            <Button
              variant="secondary"
              icon={<Square className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onCancel}
              data-testid="cancel-gif-button"
            >
              取消合成
            </Button>
          ) : (
            <Button
              variant="primary"
              icon={<Film className="h-4 w-4" aria-hidden="true" />}
              disabled={Boolean(blockReason)}
              onClick={onEncode}
              data-testid="encode-gif-button"
            >
              合成 GIF
            </Button>
          )}
        </div>
      </div>

      {blockReason && !gifBusy && (
        <p
          role="alert"
          className="mt-2 rounded-md bg-[var(--wb-warning-soft)] px-2.5 py-1.5 text-xs text-[var(--wb-warning)]"
          data-testid="gif-block-reason"
        >
          {blockReason}
        </p>
      )}

      {gifBusy && (
        <div className="mt-3" role="status" aria-live="polite">
          <div className="mb-1 flex items-center justify-between text-xs text-[var(--wb-text-muted)]">
            <span className="flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {pct >= 100 ? '正在保存 GIF 文件…' : '正在渲染合成帧并编码 GIF…'}
            </span>
            <span>{pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wb-surface-3)]">
            <div
              className="h-full rounded-full bg-[var(--wb-primary)] transition-[width] duration-200"
              style={{ width: `${Math.max(4, pct)}%` }}
              data-testid="gif-progress-bar"
            />
          </div>
        </div>
      )}

      {gif.status === 'failed' && gif.error && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--wb-danger)] bg-[var(--wb-danger-soft)] px-3 py-2 text-xs text-[var(--wb-danger)]"
          data-testid="gif-error"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>合成失败：{gif.error}</span>
        </div>
      )}

      {gif.file ? (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start">
          <div className="w-full max-w-[320px] shrink-0 overflow-hidden rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)] p-2">
            <img
              src={`${mediaUrl(state.id, gif.file.path)}?v=${encodeURIComponent(gif.file.id)}`}
              alt="GIF 预览"
              className="mx-auto block max-h-64 w-auto max-w-full rounded"
              data-testid="gif-preview"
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
            <p className="mt-1 text-xs text-[var(--wb-text-muted)]" data-testid="gif-meta">
              {gif.width ?? gif.file.width}×{gif.height ?? gif.file.height} ·{' '}
              {formatBytes(gif.bytes ?? gif.file.bytes)} · {gif.frameDurationMs / 1000} 秒/帧 · 3
              帧循环
            </p>
            {stale && (
              <p className="mt-1 text-[11px] text-[var(--wb-text-faint)]">
                下方预览为上一次合成的结果，点击「合成 GIF」可重新生成。
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                icon={<BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />}
                disabled={roundBusy || gifBusy}
                onClick={openSaveDialog}
                data-testid="save-gif-button"
              >
                {currentSaved ? '更新保存信息' : '保存 GIF'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void saveAs()}
                data-testid="gif-saveas-button"
              >
                另存为…
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => void reveal()}
                data-testid="gif-reveal-button"
              >
                打开所在目录
              </Button>
            </div>
            <p className="mt-2 text-[11px] text-[var(--wb-text-faint)]">
              「保存
              GIF」会把当前动图记入本模板的历史记录，便于换下一个商品后回看与再次另存；「另存为…」直接存到自选文件夹。
            </p>
          </div>
        </div>
      ) : (
        !gifBusy && (
          <p className="mt-3 text-xs text-[var(--wb-text-muted)]">
            点击「合成 GIF」后，会按模板 1→2→3 的顺序渲染 3 帧并编码为循环动图（256
            色、无透明通道），保存到项目 exports 目录。
          </p>
        )
      )}

      {state.gifHistory.length > 0 && (
        <div className="mt-4 border-t border-[var(--wb-border)] pt-3" data-testid="gif-history">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold">
              <History className="h-3.5 w-3.5 text-[var(--wb-text-muted)]" aria-hidden="true" />
              历史记录
              <span className="font-normal text-[var(--wb-text-muted)]">
                （{state.gifHistory.length}）
              </span>
            </h4>
            <span className="text-[11px] text-[var(--wb-text-faint)]">
              已保存的商品 GIF 保留在模板里，清空本轮后仍可回看与再次另存
            </span>
          </div>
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
              </li>
            ))}
          </ul>
        </div>
      )}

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
    </div>
  )
}

/** 计算 3 张模板的输出画布尺寸或宽高比错误。 */
export function computeAspectState(state: ProjectState): {
  aspectError?: string
  outputSize?: { width: number; height: number }
} {
  const sizes = state.templates
    .map((t) => t.media)
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
    .map((m) => ({ width: m.width, height: m.height }))
  if (sizes.length !== 3) return {}
  try {
    return { outputSize: resolveGifCanvasSize(sizes, state.gif.outputLongEdge) }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { aspectError: message === TEMPLATE_ASPECT_ERROR ? TEMPLATE_ASPECT_ERROR : message }
  }
}
