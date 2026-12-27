import { describe, expect, it } from 'vitest'
import { createDefaultTextMask, type TemplateMask } from '@shared/contracts'
import { createDefaultMasks } from '@shared/geometry'
import {
  applyRadius,
  createInitialMaskSet,
  dragMask,
  isMaskSetValid,
  updateMaskAt,
  type DragState
} from './use-mask-editor'

const base: TemplateMask = { x: 0.1, y: 0.1, width: 0.3, height: 0.3, radius: 0.1 }
const container = { width: 1000, height: 800 }

function drag(
  start: TemplateMask,
  mode: 'move' | 'resize',
  dxPx: number,
  dyPx: number
): TemplateMask {
  const state: DragState = {
    index: 0,
    mode,
    startMask: start,
    startPointer: { x: 100, y: 100 },
    container
  }
  return dragMask(state, { x: 100 + dxPx, y: 100 + dyPx })
}

describe('dragMask', () => {
  it('moves a mask by normalized pointer delta and clamps to bounds', () => {
    const moved = drag(base, 'move', 50, 40)
    expect(moved.x).toBeCloseTo(0.15, 9)
    expect(moved.y).toBeCloseTo(0.15, 9)
    // 拖出左上角 → 夹到 0
    expect(drag(base, 'move', -500, -500)).toMatchObject({ x: 0, y: 0 })
    // 拖出右下角 → x + width = 1, y + height = 1
    const far = drag(base, 'move', 5000, 5000)
    expect(far.x + far.width).toBeCloseTo(1, 9)
    expect(far.y + far.height).toBeCloseTo(1, 9)
  })

  it('resizes a mask keeping the minimum size of 3% and staying inside bounds', () => {
    expect(drag(base, 'resize', 100, 80)).toMatchObject({ x: 0.1, y: 0.1 })
    expect(drag(base, 'resize', 100, 80).width).toBeCloseTo(0.4, 9)
    expect(drag(base, 'resize', 100, 80).height).toBeCloseTo(0.4, 9)
    // 缩到极小 → 最小 3%
    const shrunk = drag(base, 'resize', -5000, -5000)
    expect(shrunk.width).toBe(0.03)
    expect(shrunk.height).toBe(0.03)
    // 放大到超出边界 → 夹在 1 - x
    const grown = drag(base, 'resize', 5000, 5000)
    expect(grown.x + grown.width).toBeCloseTo(1, 9)
    expect(grown.y + grown.height).toBeCloseTo(1, 9)
  })

  it('never changes the mask position when resizing', () => {
    const resized = drag(base, 'resize', 200, 100)
    expect(resized.x).toBe(base.x)
    expect(resized.y).toBe(base.y)
  })
})

describe('applyRadius & updateMaskAt', () => {
  it('clamps radius to 0..0.5 and only updates the target index', () => {
    const masks = createDefaultMasks()
    const next = applyRadius(masks, 1, 2)
    expect(next[1].radius).toBe(0.5)
    expect(next[0]).toEqual(masks[0])
    expect(applyRadius(masks, 2, -1)[2].radius).toBe(0)
    expect(applyRadius(masks, 0, 0.2)[0].radius).toBe(0.2)
    // 不修改原数组
    expect(masks[1].radius).toBe(0.08)
  })

  it('updateMaskAt replaces one mask immutably', () => {
    const masks = createDefaultMasks()
    const moved = { ...masks[0], x: 0.2 }
    const next = updateMaskAt(masks, 0, moved)
    expect(next[0]).toEqual(moved)
    expect(next[1]).toBe(masks[1])
    expect(masks[0].x).toBe(0.04)
  })
})

describe('reset & validity', () => {
  it('reset restores design default masks', () => {
    expect(applyRadius(createDefaultMasks(), 0, 0.4)).not.toEqual(createDefaultMasks())
    expect(createDefaultMasks()).toEqual([
      { x: 0.04, y: 0.3, width: 0.44, height: 0.5, radius: 0.08 },
      { x: 0.52, y: 0.3, width: 0.44, height: 0.24, radius: 0.08 },
      { x: 0.52, y: 0.56, width: 0.44, height: 0.24, radius: 0.08 }
    ])
  })

  it('isMaskSetValid requires exactly 3 valid masks', () => {
    expect(isMaskSetValid(createDefaultMasks())).toBe(true)
    expect(isMaskSetValid(createDefaultMasks().slice(0, 2))).toBe(false)
    const bad = createDefaultMasks()
    bad[2] = { ...bad[2], radius: 0.9 }
    expect(isMaskSetValid(bad)).toBe(false)
  })

  it('createInitialMaskSet builds 3 image masks + a text mask, falling back to defaults', () => {
    const defaults = createInitialMaskSet(undefined, undefined)
    expect(defaults).toHaveLength(4)
    expect(defaults.slice(0, 3)).toEqual(createDefaultMasks())
    expect(defaults[3]).toEqual(createDefaultTextMask())

    const customText = { x: 0.1, y: 0.7, width: 0.8, height: 0.2, radius: 0.3 }
    const custom = createInitialMaskSet(createDefaultMasks(), customText)
    expect(custom[3]).toEqual(customText)
    expect(custom[3]).not.toBe(customText)
    // 非法文字蒙版 / 非法图片蒙版分别回退各自默认值
    const mixed = createInitialMaskSet(createDefaultMasks().slice(0, 2), {
      ...customText,
      width: 2
    })
    expect(mixed.slice(0, 3)).toEqual(createDefaultMasks())
    expect(mixed[3]).toEqual(createDefaultTextMask())
  })
})
