import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { createDefaultTextMask, isValidMask, type TemplateMask } from '@shared/contracts'
import { clampMask, createDefaultMasks, moveMaskBy, resizeMaskBy } from '@shared/geometry'

export type DragMode = 'move' | 'resize'

/** 蒙版编辑器内部统一按 4 块处理：0–2 为图片蒙版，3 为文字蒙版（推荐语区域）。 */
export const TEXT_MASK_INDEX = 3

export type DragState = {
  index: number
  mode: DragMode
  startMask: TemplateMask
  startPointer: { x: number; y: number }
  container: { width: number; height: number }
}

/** 纯计算：按指针位移（像素）换算归一化增量并夹紧蒙版。 */
export function dragMask(state: DragState, pointer: { x: number; y: number }): TemplateMask {
  const { width, height } = state.container
  const dx = width > 0 ? (pointer.x - state.startPointer.x) / width : 0
  const dy = height > 0 ? (pointer.y - state.startPointer.y) / height : 0
  if (state.mode === 'move') return moveMaskBy(state.startMask, dx, dy)
  return resizeMaskBy(state.startMask, dx, dy)
}

export function updateMaskAt(
  masks: TemplateMask[],
  index: number,
  mask: TemplateMask
): TemplateMask[] {
  return masks.map((m, i) => (i === index ? mask : m))
}

export function applyRadius(masks: TemplateMask[], index: number, radius: number): TemplateMask[] {
  return masks.map((m, i) => (i === index ? clampMask({ ...m, radius }) : m))
}

export function isMaskSetValid(masks: TemplateMask[]): boolean {
  return masks.length === 3 && masks.every((m) => isValidMask(m))
}

/** 初始化编辑器用的 4 块蒙版；非法/缺失的输入分别回退到默认图片蒙版与默认文字蒙版。 */
export function createInitialMaskSet(
  initialMasks?: TemplateMask[],
  initialTextMask?: TemplateMask
): TemplateMask[] {
  const images =
    initialMasks && initialMasks.length === 3 && initialMasks.every((m) => isValidMask(m))
      ? initialMasks.map((m) => ({ ...m }))
      : createDefaultMasks()
  const text =
    initialTextMask && isValidMask(initialTextMask)
      ? { ...initialTextMask }
      : createDefaultTextMask()
  return [...images, text]
}

export type MaskEditorDraft = {
  masks: TemplateMask[]
  textMask: TemplateMask
  selectedIndex: number
  dragging: boolean
  valid: boolean
  setSelectedIndex(index: number): void
  beginDrag(
    index: number,
    mode: DragMode,
    event: ReactPointerEvent<Element>,
    container: { width: number; height: number }
  ): void
  moveDrag(event: ReactPointerEvent<Element>): void
  endDrag(): void
  cancelDrag(): void
  setRadius(radius: number): void
  reset(): void
}

/** 蒙版编辑器的本地状态：3 个图片蒙版 + 1 个文字蒙版、当前选中、拖动/缩放与 Esc 取消。 */
export function useMaskEditor(
  initialMasks?: TemplateMask[],
  initialTextMask?: TemplateMask
): MaskEditorDraft {
  const [allMasks, setAllMasks] = useState<TemplateMask[]>(() =>
    createInitialMaskSet(initialMasks, initialTextMask)
  )
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<DragState | null>(null)

  const beginDrag = useCallback(
    (
      index: number,
      mode: DragMode,
      event: ReactPointerEvent<Element>,
      container: { width: number; height: number }
    ) => {
      if (event.button !== undefined && event.button !== 0) return
      event.stopPropagation()
      event.preventDefault()
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // 部分合成事件无真实 pointerId
      }
      setSelectedIndex(index)
      setAllMasks((prev) => {
        const startMask = prev[index]
        if (!startMask) return prev
        dragRef.current = {
          index,
          mode,
          startMask: { ...startMask },
          startPointer: { x: event.clientX, y: event.clientY },
          container
        }
        return prev
      })
      setDragging(true)
    },
    []
  )

  const moveDrag = useCallback((event: ReactPointerEvent<Element>) => {
    const drag = dragRef.current
    if (!drag) return
    const next = dragMask(drag, { x: event.clientX, y: event.clientY })
    setAllMasks((prev) => updateMaskAt(prev, drag.index, next))
  }, [])

  const endDrag = useCallback(() => {
    dragRef.current = null
    setDragging(false)
  }, [])

  const cancelDrag = useCallback(() => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setDragging(false)
    setAllMasks((prev) => updateMaskAt(prev, drag.index, drag.startMask))
  }, [])

  // 拖动中按 Esc 取消当前拖动（捕获阶段拦截，避免同时关闭对话框）
  useEffect(() => {
    if (!dragging) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && dragRef.current) {
        e.preventDefault()
        e.stopPropagation()
        cancelDrag()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [dragging, cancelDrag])

  const setRadius = useCallback(
    (radius: number) => {
      setAllMasks((prev) => applyRadius(prev, selectedIndex, radius))
    },
    [selectedIndex]
  )

  const reset = useCallback(() => {
    dragRef.current = null
    setDragging(false)
    setAllMasks([...createDefaultMasks(), createDefaultTextMask()])
  }, [])

  const masks = allMasks.slice(0, 3)
  const textMask = allMasks[TEXT_MASK_INDEX] ?? createDefaultTextMask()

  return {
    masks,
    textMask,
    selectedIndex,
    dragging,
    valid: isMaskSetValid(masks) && isValidMask(textMask),
    setSelectedIndex,
    beginDrag,
    moveDrag,
    endDrag,
    cancelDrag,
    setRadius,
    reset
  }
}
