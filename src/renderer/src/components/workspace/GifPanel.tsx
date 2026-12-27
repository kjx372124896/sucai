import { useState } from 'react'
import {
  AlertTriangle,
  BookmarkCheck,
  CheckCircle2,
  Eraser,
  ExternalLink,
  Film,
  Loader2,
  RefreshCw,
  Square
} from 'lucide-react'
import {
  GIF_STALE_MESSAGE,
  TEMPLATE_ASPECT_ERROR,
  canOpenCompositor,
  type GifFrameDurationMs,
  type GifOutputLongEdge,
  type ProjectState
} from '@shared/contracts'
import { resolveGifCanvasSize } from '@shared/geometry'
import type { ActionResult } from '../../hooks/use-workspace-controller'
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Field'
import { ConfirmDialog } from '../ui/Modal'
import { toast } from '../ui/Toast'

export type GifPanelProps = {
  state: ProjectState
  /** 3 张模板宽高比不一致时的错误文案 */
  aspectError?: string
  gifBusy: boolean
  gifProgress: number | null
  /** 提示词/出图/切图中：此时不能清空本轮 */
  roundBusy: boolean
  onSetFrameDuration: (ms: GifFrameDurationMs) => void
  onSetOutputLongEdge: (px: GifOutputLongEdge) => void
  onEncode: () => void
  onCancel: () => void
  /** 清空本轮商品数据，保留模板、蒙版与历史记录 */
  onClearRound: () => ActionResult
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

/** 第 3 步「GIF 合并」：帧间隔/输出长边、合成按钮与进度、结果预览、另存为、清空本轮。 */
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
  onClearRound
}: GifPanelProps): React.JSX.Element {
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

  const saveAs = async (): Promise<void> => {
    if (!gif.file) return
    try {
      const res = await getBridge().files.saveAs(state.id, gif.file.path, gif.file.name)
      if (res.saved && res.path) toast('success', `已另存为：${res.path}`)
    } catch (err) {
      toast('error', `另存为失败：${ipcErrorMessage(err)}`)
    }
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
    <div className="wb-card p-4" data-testid="gif-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Film className="h-4 w-4 text-[var(--wb-primary)]" aria-hidden="true" />
          合成参数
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
                上方预览为上一次合成的结果，点击「合成 GIF」可重新生成。
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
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
              合成完成后会自动进入第 4 步「历史记录」，在那里可以把 GIF
              保存到历史记录、再次另存或删除历史。
            </p>
          </div>
        </div>
      ) : (
        !gifBusy && (
          <p className="mt-3 text-xs text-[var(--wb-text-muted)]">
            点击「合成 GIF」后，会按模板 1→2→3 的顺序渲染 3 帧并编码为循环动图（256
            色、无透明通道），保存到模板文件夹的 exports 目录；完成后自动进入第 4 步「历史记录」。
          </p>
        )
      )}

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
