import {
  AlertTriangle,
  BookmarkCheck,
  CheckCircle2,
  ExternalLink,
  Film,
  Loader2,
  RefreshCw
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
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Field'
import { toast } from '../ui/Toast'

export type GifPanelProps = {
  state: ProjectState
  /** 3 张模板宽高比不一致时的错误文案 */
  aspectError?: string
  gifBusy: boolean
  gifProgress: number | null
  onSetFrameDuration: (ms: GifFrameDurationMs) => void
  onSetOutputLongEdge: (px: GifOutputLongEdge) => void
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

/**
 * 第 3 步右侧「合成参数」面板：帧间隔/输出长边、合成条件提示与进度、结果预览、另存为。
 * 清空本轮与合成 GIF 按钮位于步骤说明右侧（见 GifMergeStep）。
 */
export function GifPanel({
  state,
  aspectError,
  gifBusy,
  gifProgress,
  onSetFrameDuration,
  onSetOutputLongEdge
}: GifPanelProps): React.JSX.Element {
  const check = canOpenCompositor(state)
  const blockReason = !check.ok ? check.reason : aspectError ? aspectError : undefined
  const gif = state.gif
  const stale = Boolean(gif.file) && gif.stale
  const pct = gifProgress === null ? 0 : Math.round(Math.min(1, Math.max(0, gifProgress)) * 100)
  const currentSaved = gif.file
    ? state.gifHistory.find((h) => h.file.id === gif.file!.id)
    : undefined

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

  return (
    <div className="wb-card p-4" data-testid="gif-panel">
      <div className="flex items-center gap-1.5 text-sm font-semibold">
        <Film className="h-4 w-4 text-[var(--wb-primary)]" aria-hidden="true" />
        合成参数
      </div>

      <div className="mt-3 flex flex-col gap-3">
        <div>
          <label
            htmlFor="gif-frame-duration"
            className="mb-1 block text-xs text-[var(--wb-text-muted)]"
          >
            帧间隔
          </label>
          <select
            id="gif-frame-duration"
            className="wb-input h-8 w-full py-0 text-xs"
            value={gif.frameDurationMs}
            disabled={gifBusy}
            onChange={(e) => onSetFrameDuration(Number(e.target.value) as GifFrameDurationMs)}
            data-testid="gif-frame-duration"
          >
            <option value={1000}>1 秒/帧</option>
            <option value={2000}>2 秒/帧</option>
            <option value={3000}>3 秒/帧</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="gif-output-long-edge"
            className="mb-1 block text-xs text-[var(--wb-text-muted)]"
          >
            输出长边
          </label>
          <select
            id="gif-output-long-edge"
            className="wb-input h-8 w-full py-0 text-xs"
            value={gif.outputLongEdge}
            disabled={gifBusy}
            onChange={(e) => onSetOutputLongEdge(Number(e.target.value) as GifOutputLongEdge)}
            data-testid="gif-output-long-edge"
          >
            <option value={1080}>1080 px</option>
            <option value={1440}>1440 px</option>
            <option value={1600}>1600 px</option>
          </select>
        </div>
      </div>

      {blockReason && !gifBusy && (
        <p
          role="alert"
          className="mt-3 rounded-md bg-[var(--wb-warning-soft)] px-2.5 py-1.5 text-xs text-[var(--wb-warning)]"
          data-testid="gif-block-reason"
        >
          {blockReason}
        </p>
      )}

      {gifBusy && (
        <div className="mt-3" role="status" aria-live="polite">
          <div className="mb-1 flex items-center justify-between gap-2 text-xs text-[var(--wb-text-muted)]">
            <span className="flex min-w-0 items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              <span className="truncate">
                {pct >= 100 ? '正在保存 GIF 文件…' : '正在渲染合成帧并编码 GIF…'}
              </span>
            </span>
            <span className="shrink-0">{pct}%</span>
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
        <div className="mt-4 border-t border-[var(--wb-border)] pt-3">
          <div className="overflow-hidden rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)] p-2">
            <img
              src={`${mediaUrl(state.id, gif.file.path)}?v=${encodeURIComponent(gif.file.id)}`}
              alt="GIF 预览"
              className="mx-auto block max-h-48 w-auto max-w-full rounded"
              data-testid="gif-preview"
            />
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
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
            className="mt-1.5 break-all text-xs leading-relaxed text-[var(--wb-text-muted)]"
            data-testid="gif-meta"
          >
            {gif.file.name}
            <br />
            {gif.width ?? gif.file.width}×{gif.height ?? gif.file.height} ·{' '}
            {formatBytes(gif.bytes ?? gif.file.bytes)} · {gif.frameDurationMs / 1000} 秒/帧 · 3
            帧循环
          </p>
          {stale && (
            <p className="mt-1 text-[11px] text-[var(--wb-text-faint)]">
              上方预览为上一次合成的结果，点击「合成 GIF」可重新生成。
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-2">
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
      ) : (
        !gifBusy && (
          <p className="mt-3 text-xs leading-relaxed text-[var(--wb-text-muted)]">
            点击上方「合成 GIF」后，会按模板 1→2→3 的顺序渲染 3 帧并编码为循环动图（256
            色、无透明通道），保存到模板文件夹的 exports 目录；完成后自动进入第 4 步「历史记录」。
          </p>
        )
      )}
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
