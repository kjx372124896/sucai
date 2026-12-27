import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { RotateCcw } from 'lucide-react'
import { splitTaglineLines, type TemplateMask, type TemplateSlot } from '@shared/contracts'
import { TEXT_MASK_INDEX, useMaskEditor, type DragMode } from '../../hooks/use-mask-editor'
import { mediaUrl } from '../../lib/media'
import { cn } from '../../lib/cn'
import { Button } from '../ui/Button'
import { ConfirmDialog, Modal } from '../ui/Modal'

export type MaskEditorProps = {
  template: TemplateSlot
  projectId: string
  /** 当前推荐语（用于在文字蒙版框内预览两行文字） */
  tagline: string
  /** 同一项目里其他已上传图片的模板序号：用于「一键应用到其他模板」 */
  otherTemplateIndexes: Array<0 | 1 | 2>
  onSave: (masks: TemplateMask[], textMask: TemplateMask) => void | Promise<void>
  /** 保存当前模板并把同样的 3 个图片蒙版与文字蒙版应用到其他模板 */
  onApplyToOthers: (masks: TemplateMask[], textMask: TemplateMask) => void | Promise<void>
  onCancel: () => void
}

/**
 * 模板蒙版编辑器：在模板图上拖动/缩放 3 个图片蒙版，外加 1 块文字蒙版（推荐语区域）。
 * 图片蒙版按槽位 1→3 依次嵌入买家秀图片；文字蒙版决定推荐语两行文字的渲染区域。
 */
export function MaskEditor({
  template,
  projectId,
  tagline,
  otherTemplateIndexes,
  onSave,
  onApplyToOthers,
  onCancel
}: MaskEditorProps): React.JSX.Element | null {
  const editor = useMaskEditor(template.masks, template.textMask)
  const containerRef = useRef<HTMLDivElement>(null)
  const [imageSize, setImageSize] = useState({ width: 1, height: 1 })
  const [applyConfirmOpen, setApplyConfirmOpen] = useState(false)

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
  const textMask = editor.textMask
  const textSelected = editor.selectedIndex === TEXT_MASK_INDEX
  const selectedMask = textSelected
    ? textMask
    : (editor.masks[editor.selectedIndex] ?? editor.masks[0])
  const taglineLines = splitTaglineLines(tagline)
  const textRadiusPx =
    textMask.radius * Math.min(textMask.width * imageSize.width, textMask.height * imageSize.height)

  const handlePointerDown =
    (i: number, mode: DragMode) =>
    (e: ReactPointerEvent<Element>): void => {
      const el = containerRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      editor.beginDrag(i, mode, e, { width: rect.width, height: rect.height })
    }

  const otherLabels = otherTemplateIndexes.map((i) => i + 1).join('、')
  const canApplyToOthers = otherTemplateIndexes.length > 0

  return (
    <>
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) onCancel()
        }}
        title={`配置模板 ${index + 1} 蒙版`}
        description="拖动矩形框移动位置，拖右下角手柄缩放；3 个编号圆角区域将按槽位 1→3 依次嵌入买家秀图片，「文」标记的文字蒙版区域用于显示推荐语。"
        size="xl"
        footer={
          <>
            <span className="mr-auto text-xs text-[var(--wb-text-muted)]">
              {editor.valid ? '3 个图片蒙版与文字蒙版均有效，可保存' : '蒙版不合法，请调整后再保存'}
            </span>
            <Button
              variant="secondary"
              disabled={!editor.valid || !canApplyToOthers}
              onClick={() => setApplyConfirmOpen(true)}
              data-testid="apply-masks-to-others-button"
              title={
                canApplyToOthers
                  ? `把当前蒙版与文字蒙版同时应用到模板 ${otherLabels}`
                  : '其他模板尚未上传图片，暂无可应用的模板'
              }
            >
              {canApplyToOthers
                ? `应用到其他模板（${otherTemplateIndexes.length} 个）`
                : '应用到其他模板'}
            </Button>
            <Button variant="ghost" onClick={onCancel}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={!editor.valid}
              onClick={() => void onSave(editor.masks, editor.textMask)}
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

              {/* 文字蒙版：推荐语显示区域（始终位于最上层，便于单独选中调整） */}
              <div
                role="button"
                tabIndex={0}
                aria-label={`文字蒙版${textSelected ? '（已选中）' : ''}`}
                aria-pressed={textSelected}
                data-testid="text-mask-box"
                onPointerDown={handlePointerDown(TEXT_MASK_INDEX, 'move')}
                onPointerMove={editor.moveDrag}
                onPointerUp={editor.endDrag}
                onPointerCancel={editor.cancelDrag}
                onFocus={() => editor.setSelectedIndex(TEXT_MASK_INDEX)}
                className={cn(
                  'absolute z-20 flex items-center justify-center overflow-hidden border-2 outline-none',
                  textSelected
                    ? 'cursor-move border-[var(--wb-guide)] bg-[var(--wb-guide)]/15'
                    : 'cursor-pointer border-dashed border-[var(--wb-guide)]/90 bg-black/15 hover:bg-black/25'
                )}
                style={{
                  left: `${textMask.x * 100}%`,
                  top: `${textMask.y * 100}%`,
                  width: `${textMask.width * 100}%`,
                  height: `${textMask.height * 100}%`,
                  borderRadius: `${textRadiusPx}px`
                }}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute left-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold shadow',
                    textSelected ? 'bg-[var(--wb-guide)] text-black' : 'bg-white text-neutral-800'
                  )}
                >
                  文
                </span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none whitespace-pre-line px-2 text-center text-[11px] font-semibold leading-snug text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.95)]"
                >
                  {taglineLines.length > 0 ? taglineLines.slice(0, 2).join('\n') : '推荐语'}
                </span>
                <span
                  role="slider"
                  aria-label="调整文字蒙版大小"
                  aria-valuemin={3}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(textMask.width * 100)}
                  tabIndex={-1}
                  data-testid="text-mask-handle"
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    handlePointerDown(TEXT_MASK_INDEX, 'resize')(e)
                  }}
                  onPointerMove={editor.moveDrag}
                  onPointerUp={editor.endDrag}
                  onPointerCancel={editor.cancelDrag}
                  className={cn(
                    'absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-[4px] border-2 border-black/50 bg-white shadow',
                    !textSelected && 'opacity-80'
                  )}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-[var(--wb-text-muted)]">
              当前选中：
              {textSelected ? '文字蒙版' : `蒙版 ${editor.selectedIndex + 1}`}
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
            可取消本次拖动。文字蒙版内以纯黑文字居中渲染两行推荐语（透明背景、无底色），留空推荐语则不显示。
            调整好模板 {index + 1}{' '}
            的蒙版后，可点击「应用到其他模板」一键同步到同一项目里的其他模板。
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={applyConfirmOpen}
        title="应用到其他模板"
        message={
          <>
            将当前 3 个图片蒙版与文字蒙版（位置、大小、圆角）应用到模板{' '}
            <strong>{otherLabels}</strong>，并保存模板 {index + 1} 的蒙版？ 这会覆盖模板{' '}
            {otherLabels} 现有的蒙版配置。
          </>
        }
        confirmLabel="应用并保存"
        cancelLabel="取消"
        onConfirm={() => {
          setApplyConfirmOpen(false)
          void onApplyToOthers(editor.masks, editor.textMask)
        }}
        onCancel={() => setApplyConfirmOpen(false)}
      />
    </>
  )
}
