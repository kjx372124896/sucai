import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { RotateCcw } from 'lucide-react'
import type { TemplateMask, TemplateSlot } from '@shared/contracts'
import { useMaskEditor, type DragMode } from '../../hooks/use-mask-editor'
import { mediaUrl } from '../../lib/media'
import { cn } from '../../lib/cn'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'

export type MaskEditorProps = {
  template: TemplateSlot
  projectId: string
  onSave: (masks: TemplateMask[]) => void | Promise<void>
  onCancel: () => void
}

/** 模板蒙版编辑器：在模板图上拖动/缩放 3 个圆角矩形区域并保存。 */
export function MaskEditor({
  template,
  projectId,
  onSave,
  onCancel
}: MaskEditorProps): React.JSX.Element | null {
  const editor = useMaskEditor(template.masks)
  const containerRef = useRef<HTMLDivElement>(null)
  const [imageSize, setImageSize] = useState({ width: 1, height: 1 })

  const measure = (): void => {
    const el = containerRef.current
    if (!el) return
    const w = el.clientWidth
    const h = el.clientHeight
    if (w > 0 && h > 0) setImageSize({ width: w, height: h })
  }

  useEffect(() => {
    measure()
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measure())
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  if (!template.media) return null
  const index = template.index
  const selectedMask = editor.masks[editor.selectedIndex]

  const handlePointerDown =
    (i: number, mode: DragMode) =>
    (e: ReactPointerEvent<Element>): void => {
      const el = containerRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      editor.beginDrag(i, mode, e, { width: rect.width, height: rect.height })
    }

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title={`配置模板 ${index + 1} 蒙版`}
      description="拖动矩形框移动位置，拖右下角手柄缩放；3 个圆角区域将按槽位 1→3 依次嵌入买家秀图片。"
      size="xl"
      footer={
        <>
          <span className="mr-auto text-xs text-[var(--wb-text-muted)]">
            {editor.valid ? '3 个蒙版均有效，可保存' : '蒙版不合法，请调整后再保存'}
          </span>
          <Button variant="ghost" onClick={onCancel}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!editor.valid}
            onClick={() => void onSave(editor.masks)}
          >
            保存蒙版
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex justify-center rounded-lg bg-[var(--wb-surface-2)] p-3">
          <div
            ref={containerRef}
            className="relative inline-block touch-none select-none leading-none"
            data-testid="mask-editor-canvas"
          >
            <img
              src={`${mediaUrl(projectId, template.media.path)}?v=${encodeURIComponent(template.media.id)}`}
              alt={`模板 ${index + 1}`}
              draggable={false}
              className="block max-h-[54vh] max-w-full rounded-md"
              onLoad={measure}
            />
            {editor.masks.map((m, i) => {
              const active = editor.selectedIndex === i
              const radiusPx =
                m.radius * Math.min(m.width * imageSize.width, m.height * imageSize.height)
              return (
                <div
                  key={i}
                  role="button"
                  tabIndex={0}
                  aria-label={`蒙版 ${i + 1}${active ? '（已选中）' : ''}`}
                  aria-pressed={active}
                  data-testid={`mask-box-${i + 1}`}
                  onPointerDown={handlePointerDown(i, 'move')}
                  onPointerMove={editor.moveDrag}
                  onPointerUp={editor.endDrag}
                  onPointerCancel={editor.cancelDrag}
                  onFocus={() => editor.setSelectedIndex(i)}
                  className={cn(
                    'absolute border-2 outline-none',
                    active
                      ? 'z-10 cursor-move border-[var(--wb-guide)] bg-[var(--wb-guide)]/10'
                      : 'cursor-pointer border-white/90 bg-black/15 hover:border-white'
                  )}
                  style={{
                    left: `${m.x * 100}%`,
                    top: `${m.y * 100}%`,
                    width: `${m.width * 100}%`,
                    height: `${m.height * 100}%`,
                    borderRadius: `${radiusPx}px`
                  }}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute -left-2 -top-2 inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold shadow',
                      active ? 'bg-[var(--wb-guide)] text-black' : 'bg-white text-neutral-800'
                    )}
                  >
                    {i + 1}
                  </span>
                  <span
                    role="slider"
                    aria-label={`调整蒙版 ${i + 1} 大小`}
                    aria-valuemin={3}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(m.width * 100)}
                    tabIndex={-1}
                    data-testid={`mask-handle-${i + 1}`}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      handlePointerDown(i, 'resize')(e)
                    }}
                    onPointerMove={editor.moveDrag}
                    onPointerUp={editor.endDrag}
                    onPointerCancel={editor.cancelDrag}
                    className={cn(
                      'absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-[4px] border-2 border-black/50 bg-white shadow',
                      !active && 'opacity-80'
                    )}
                  />
                </div>
              )
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-[var(--wb-text-muted)]">
            当前选中：蒙版 {editor.selectedIndex + 1}
          </span>
          <div className="flex flex-1 items-center gap-2">
            <label
              htmlFor="mask-radius"
              className="whitespace-nowrap text-xs text-[var(--wb-text-muted)]"
            >
              圆角
            </label>
            <input
              id="mask-radius"
              type="range"
              min={0}
              max={0.5}
              step={0.01}
              value={selectedMask?.radius ?? 0}
              onChange={(e) => editor.setRadius(Number(e.target.value))}
              className="wb-checkbox h-1.5 flex-1 bg-transparent"
              disabled={!selectedMask}
            />
            <span className="w-10 text-right text-xs tabular-nums text-[var(--wb-text-muted)]">
              {Math.round((selectedMask?.radius ?? 0) * 100)}%
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={editor.reset}
          >
            重置默认位置
          </Button>
        </div>

        <p className="text-[11px] leading-relaxed text-[var(--wb-text-faint)]">
          提示：拖动蒙版框移动，拖右下角手柄调整大小（最小 3%，不超出模板边界）；拖动过程中按 Esc
          可取消本次拖动。
        </p>
      </div>
    </Modal>
  )
}
