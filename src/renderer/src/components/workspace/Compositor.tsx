import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { Minus, Pencil, Plus, RotateCcw } from 'lucide-react'
import type {
  GifFrameDurationMs,
  GifOutputLongEdge,
  ProjectState,
  SlotTransform,
  TemplateMask
} from '@shared/contracts'
import { maskPixelRect } from '@shared/geometry'
import {
  drawComposite,
  hitTestSlot,
  panSlotTransform,
  resolveCompositeTab,
  setSlotScale,
  sourceSize,
  useDecodedImages,
  type Size
} from '../../hooks/use-compositor'
import type { ActionResult } from '../../hooks/use-workspace-controller'
import { mediaUrl } from '../../lib/media'
import { cn } from '../../lib/cn'
import { Button } from '../ui/Button'
import { SectionHeading } from '../ui/Field'
import { GifPanel, computeAspectState } from './GifPanel'

export type CompositorProps = {
  state: ProjectState
  gifBusy: boolean
  gifProgress: number | null
  /** 提示词/出图/切图中：此时不能保存历史或清空本轮 */
  roundBusy: boolean
  onTransformChange: (groupIndex: 0 | 1 | 2, slotIndex: 0 | 1 | 2, transform: SlotTransform) => void
  onSetFrameDuration: (ms: GifFrameDurationMs) => void
  onSetOutputLongEdge: (px: GifOutputLongEdge) => void
  onEncodeGif: () => void
  onCancelGif: () => void
  onSaveGif: (label: string) => ActionResult
  onClearRound: () => ActionResult
  onOpenMaskEditor: (index: 0 | 1 | 2) => void
}

type DragState = {
  slotIndex: number
  startTransform: SlotTransform
  startX: number
  startY: number
  imageSize: Size
  mask: TemplateMask
}

/** 合成编辑器：模板 1/2/3 页签、蒙版内拖动/缩放图片，以及 GIF 面板。 */
export function Compositor({
  state,
  gifBusy,
  gifProgress,
  roundBusy,
  onTransformChange,
  onSetFrameDuration,
  onSetOutputLongEdge,
  onEncodeGif,
  onCancelGif,
  onSaveGif,
  onClearRound,
  onOpenMaskEditor
}: CompositorProps): React.JSX.Element {
  const [tab, setTab] = useState<0 | 1 | 2>(0)
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [boxWidth, setBoxWidth] = useState(520)

  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<DragState | null>(null)

  const resolved = resolveCompositeTab(state, tab)
  const projectId = state.id
  const templateUrl = resolved.ok
    ? `${mediaUrl(projectId, resolved.template.media!.path)}?v=${encodeURIComponent(resolved.template.media!.id)}`
    : ''
  const slotUrls = resolved.ok
    ? resolved.slotImages.map((m) => `${mediaUrl(projectId, m.path)}?v=${encodeURIComponent(m.id)}`)
    : []
  const urls = useMemo(
    () => (templateUrl ? [templateUrl, ...slotUrls] : []),
    [templateUrl, slotUrls.join('|')]
  )
  const { bitmaps, failed, pending } = useDecodedImages(urls)

  const templateSize: Size = resolved.ok ? resolved.templateSize : { width: 1, height: 1 }
  const maxHeightPx = typeof window !== 'undefined' ? Math.round(window.innerHeight * 0.56) : 480
  const aspectRatio =
    templateSize.width > 0 && templateSize.height > 0 ? templateSize.width / templateSize.height : 1
  const displayW = Math.max(160, Math.min(boxWidth, 640, maxHeightPx * aspectRatio))
  const displayH =
    templateSize.width > 0 ? (displayW * templateSize.height) / templateSize.width : 1
  const transformsKey = resolved.ok ? JSON.stringify(resolved.transforms) : ''

  const aspect = useMemo(() => computeAspectState(state), [state])
  const { outputSize, aspectError } = aspect

  // 切换页签或模板变化时取消选中
  useEffect(() => {
    setSelectedSlot(null)
    dragRef.current = null
    setDragging(false)
  }, [tab])

  // 容器宽度变化 → 自适应画布显示尺寸
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = (): void => {
      const w = el.clientWidth
      if (w > 0) setBoxWidth(w - 24)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 预览绘制（rAF 合并高频拖动重绘）——与导出一帧共用 drawComposite
  useEffect(() => {
    if (!resolved.ok) return
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
    const pixelW = Math.max(1, Math.round(displayW * dpr))
    const pixelH = Math.max(1, Math.round(displayH * dpr))
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW
      canvas.height = pixelH
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const templateBitmap = bitmaps.get(templateUrl)
    if (!templateBitmap) return

    const raf = requestAnimationFrame(() => {
      const slotImages = slotUrls.map((u) => bitmaps.get(u) ?? null)
      drawComposite(ctx, {
        templateImage: templateBitmap,
        templateSize: resolved.templateSize,
        outputSize: { width: pixelW, height: pixelH },
        masks: resolved.masks,
        slotImages,
        slotTransforms: resolved.transforms,
        showGuides: true,
        selectedSlot: selectedSlot ?? undefined
      })
    })
    return () => cancelAnimationFrame(raf)
  }, [resolved.ok, tab, selectedSlot, transformsKey, displayW, displayH, bitmaps, templateUrl])

  const endDrag = useCallback((): void => {
    dragRef.current = null
    setDragging(false)
  }, [])

  const cancelDrag = useCallback((): void => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setDragging(false)
    onTransformChange(tab, drag.slotIndex as 0 | 1 | 2, drag.startTransform)
  }, [onTransformChange, tab])

  // 拖动中按 Esc 取消本次拖动
  useEffect(() => {
    if (!dragging) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancelDrag()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [dragging, cancelDrag])

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!resolved.ok || e.button !== 0) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const px = ((e.clientX - rect.left) / rect.width) * displayW
    const py = ((e.clientY - rect.top) / rect.height) * displayH
    const scale = resolved.templateSize.width / displayW
    const hit = hitTestSlot(resolved.masks, resolved.templateSize, { x: px, y: py }, scale)
    if (hit === null) {
      setSelectedSlot(null)
      return
    }
    setSelectedSlot(hit)
    const slotBitmap = bitmaps.get(slotUrls[hit])
    if (!slotBitmap) return
    const imageSize = sourceSize(slotBitmap)
    if (!(imageSize.width > 0) || !(imageSize.height > 0)) return
    const mask = resolved.masks[hit]
    if (!mask) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // 忽略不支持 pointer capture 的环境
    }
    dragRef.current = {
      slotIndex: hit,
      startTransform: { ...resolved.transforms[hit] },
      startX: e.clientX,
      startY: e.clientY,
      imageSize,
      mask
    }
    setDragging(true)
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current
    if (!drag || !resolved.ok) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const kx = resolved.templateSize.width / rect.width
    const ky = resolved.templateSize.height / rect.height
    const next = panSlotTransform({
      start: drag.startTransform,
      deltaPx: { x: (e.clientX - drag.startX) * kx, y: (e.clientY - drag.startY) * ky },
      templateSize: resolved.templateSize,
      mask: drag.mask,
      imageSize: drag.imageSize
    })
    onTransformChange(tab, drag.slotIndex as 0 | 1 | 2, next)
  }

  const selectedTransform =
    resolved.ok && selectedSlot !== null ? resolved.transforms[selectedSlot] : null
  const selectedMask = resolved.ok && selectedSlot !== null ? resolved.masks[selectedSlot] : null
  const selectedBitmap = selectedSlot !== null ? bitmaps.get(slotUrls[selectedSlot]) : undefined

  const applyScale = (scale: number): void => {
    if (!resolved.ok || selectedSlot === null || !selectedBitmap || !selectedMask) return
    const maskPx = maskPixelRect(
      selectedMask,
      resolved.templateSize.width,
      resolved.templateSize.height
    )
    if (!(maskPx.width > 0) || !(maskPx.height > 0)) return
    const next = setSlotScale(
      resolved.transforms[selectedSlot],
      scale,
      { width: maskPx.width, height: maskPx.height },
      sourceSize(selectedBitmap)
    )
    onTransformChange(tab, selectedSlot as 0 | 1 | 2, next)
  }

  const resetSelected = (): void => {
    if (selectedSlot === null) return
    onTransformChange(tab, selectedSlot as 0 | 1 | 2, { offsetX: 0, offsetY: 0, scale: 1 })
  }

  const zoomAvailable = Boolean(selectedTransform && selectedBitmap)

  return (
    <section aria-label="模板合成与 GIF" data-testid="compositor-section">
      <SectionHeading
        step="3"
        title="模板合成与 GIF"
        description="每组 3 张选中图按槽位 1→3 嵌入对应模板的蒙版区域；可在蒙版内拖动平移与缩放，最后合成 3 帧循环 GIF。"
        actions={
          resolved.ok ? (
            <span
              className="text-xs text-[var(--wb-text-muted)]"
              data-testid="compositor-output-size"
            >
              {outputSize
                ? `输出尺寸 ${outputSize.width}×${outputSize.height}`
                : `长边上限 ${state.gif.outputLongEdge}px`}
            </span>
          ) : undefined
        }
      />

      <div className="wb-card overflow-hidden">
        <div
          role="tablist"
          aria-label="模板页签"
          className="flex items-center gap-1 border-b border-[var(--wb-border)] bg-[var(--wb-surface-2)]/60 px-2 pt-2"
        >
          {([0, 1, 2] as const).map((i) => {
            const ready = resolveCompositeTab(state, i).ok
            const active = tab === i
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`compose-tab-${i + 1}`}
                onClick={() => setTab(i)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-t-lg border border-b-0 px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'border-[var(--wb-border)] bg-[var(--wb-surface)] text-[var(--wb-text)]'
                    : 'border-transparent text-[var(--wb-text-muted)] hover:bg-[var(--wb-surface)]/60 hover:text-[var(--wb-text)]'
                )}
              >
                模板 {i + 1}
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-block h-1.5 w-1.5 rounded-full',
                    ready ? 'bg-[var(--wb-success)]' : 'bg-[var(--wb-warning)]'
                  )}
                />
              </button>
            )
          })}
        </div>

        <div className="p-4">
          {aspectError && (
            <p
              role="alert"
              className="mb-3 rounded-md bg-[var(--wb-danger-soft)] px-2.5 py-1.5 text-xs text-[var(--wb-danger)]"
              data-testid="aspect-error"
            >
              {aspectError}
            </p>
          )}

          {!resolved.ok ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[var(--wb-border-strong)] px-4 py-12 text-center">
              <p className="text-sm text-[var(--wb-text-muted)]">{resolved.reason}</p>
              <div className="flex gap-2">
                {state.templates[tab].media && !state.templates[tab].masksConfigured && (
                  <Button size="sm" variant="primary" onClick={() => onOpenMaskEditor(tab)}>
                    配置模板 {tab + 1} 蒙版
                  </Button>
                )}
                {state.groups[tab].status !== 'ready' && (
                  <p className="text-xs text-[var(--wb-text-faint)]">
                    请在步骤 2 完成组 {tab + 1} 的图片生成并选满 3 张
                  </p>
                )}
              </div>
            </div>
          ) : (
            <>
              <div
                ref={containerRef}
                className="flex justify-center rounded-lg bg-[var(--wb-surface-2)] p-3"
              >
                <div className="relative" style={{ width: displayW, height: displayH }}>
                  <canvas
                    ref={canvasRef}
                    width={Math.round(displayW)}
                    height={Math.round(displayH)}
                    style={{ width: displayW, height: displayH }}
                    data-testid="composite-canvas"
                    aria-label={`模板 ${tab + 1} 合成预览`}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={cancelDrag}
                    className={cn(
                      'block touch-none rounded-md shadow-[var(--wb-shadow-sm)]',
                      dragging ? 'cursor-grabbing' : 'cursor-grab'
                    )}
                  />
                  {(pending || failed.size > 0) && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md bg-black/45 text-xs text-white">
                      {pending ? '正在载入图片…' : '部分图片加载失败，请检查素材文件是否存在'}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-xs text-[var(--wb-text-muted)]">
                  {selectedSlot !== null ? (
                    <>
                      已选中槽位{' '}
                      <strong className="text-[var(--wb-text)]">{selectedSlot + 1}</strong>
                    </>
                  ) : (
                    '点击预览中的图片选择槽位'
                  )}
                </span>
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label="缩小槽位"
                    disabled={!zoomAvailable || (selectedTransform?.scale ?? 1) <= 1}
                    onClick={() => applyScale((selectedTransform?.scale ?? 1) - 0.25)}
                    icon={<Minus className="h-3.5 w-3.5" aria-hidden="true" />}
                    data-testid="zoom-out-button"
                  >
                    <span className="sr-only">缩小</span>
                  </Button>
                  <input
                    type="range"
                    aria-label="槽位缩放"
                    min={1}
                    max={4}
                    step={0.05}
                    value={selectedTransform?.scale ?? 1}
                    disabled={!zoomAvailable}
                    onChange={(e) => applyScale(Number(e.target.value))}
                    className="wb-checkbox h-1.5 w-28 bg-transparent"
                    data-testid="zoom-slider"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label="放大槽位"
                    disabled={!zoomAvailable || (selectedTransform?.scale ?? 1) >= 4}
                    onClick={() => applyScale((selectedTransform?.scale ?? 1) + 0.25)}
                    icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                    data-testid="zoom-in-button"
                  >
                    <span className="sr-only">放大</span>
                  </Button>
                  <span
                    className="w-10 text-center text-xs tabular-nums text-[var(--wb-text-muted)]"
                    data-testid="zoom-value"
                  >
                    ×{(selectedTransform?.scale ?? 1).toFixed(2)}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                    disabled={!selectedTransform}
                    onClick={resetSelected}
                    data-testid="slot-reset-button"
                  >
                    重置
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => onOpenMaskEditor(tab)}
                  >
                    编辑蒙版
                  </Button>
                </div>
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--wb-text-faint)]">
                拖动蒙版内的图片平移（始终不露底），用 − / 滑杆 / + 缩放（cover 的 1×–4×）；拖动时按
                Esc 可取消本次拖动。
              </p>
            </>
          )}

          <GifPanel
            state={state}
            aspectError={aspectError}
            gifBusy={gifBusy}
            gifProgress={gifProgress}
            roundBusy={roundBusy}
            onSetFrameDuration={onSetFrameDuration}
            onSetOutputLongEdge={onSetOutputLongEdge}
            onEncode={onEncodeGif}
            onCancel={onCancelGif}
            onSaveGif={onSaveGif}
            onClearRound={onClearRound}
          />
        </div>
      </div>
    </section>
  )
}
