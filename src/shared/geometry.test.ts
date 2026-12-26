import { describe, expect, it } from 'vitest'
import { TEMPLATE_ASPECT_ERROR } from './contracts'
import {
  clampMask,
  clampSlotTransform,
  createDefaultMasks,
  maskPixelRect,
  moveMaskBy,
  resizeMaskBy,
  resolveGifCanvasSize,
  slotDrawRect,
  splitQuadrants
} from './geometry'

describe('splitQuadrants', () => {
  it('splits odd sizes on rounded midlines in TL, TR, BL, BR order', () => {
    const q = splitQuadrants(1001, 801)
    expect(q).toEqual([
      { index: 0, sx: 0, sy: 0, sw: 501, sh: 401 },
      { index: 1, sx: 501, sy: 0, sw: 500, sh: 401 },
      { index: 2, sx: 0, sy: 401, sw: 501, sh: 400 },
      { index: 3, sx: 501, sy: 401, sw: 500, sh: 400 }
    ])
  })

  it('covers the whole image exactly once without overlap', () => {
    const w = 1001
    const h = 801
    const q = splitQuadrants(w, h)
    const total = q.reduce((sum, r) => sum + r.sw * r.sh, 0)
    expect(total).toBe(w * h)
    for (const r of q) {
      expect(r.sx).toBeGreaterThanOrEqual(0)
      expect(r.sy).toBeGreaterThanOrEqual(0)
      expect(r.sx + r.sw).toBeLessThanOrEqual(w)
      expect(r.sy + r.sh).toBeLessThanOrEqual(h)
    }
    // 右边缘与下边缘
    const tr = q[1]
    const br = q[3]
    expect(tr.sx + tr.sw).toBe(w)
    expect(br.sy + br.sh).toBe(h)
    expect(q[0].sx).toBe(0)
    expect(q[0].sy).toBe(0)
  })

  it('splits even sizes into four equal quadrants', () => {
    expect(splitQuadrants(100, 100)).toEqual([
      { index: 0, sx: 0, sy: 0, sw: 50, sh: 50 },
      { index: 1, sx: 50, sy: 0, sw: 50, sh: 50 },
      { index: 2, sx: 0, sy: 50, sw: 50, sh: 50 },
      { index: 3, sx: 50, sy: 50, sw: 50, sh: 50 }
    ])
  })
})

describe('resolveGifCanvasSize', () => {
  it('uses the largest template size and scales down to the long edge limit', () => {
    const sizes = [
      { width: 1000, height: 500 },
      { width: 2000, height: 1000 },
      { width: 1500, height: 750 }
    ]
    expect(resolveGifCanvasSize(sizes, 1440)).toEqual({ width: 1440, height: 720 })
    expect(resolveGifCanvasSize(sizes, 1600)).toEqual({ width: 1600, height: 800 })
    expect(resolveGifCanvasSize(sizes, 1080)).toEqual({ width: 1080, height: 540 })
  })

  it('does not upscale when the largest size is below the long edge limit', () => {
    expect(
      resolveGifCanvasSize(
        [
          { width: 400, height: 200 },
          { width: 800, height: 400 }
        ],
        1600
      )
    ).toEqual({ width: 800, height: 400 })
  })

  it('rounds fractional dimensions and keeps at least 1px', () => {
    const out = resolveGifCanvasSize([{ width: 1500, height: 1050 }], 1440)
    expect(out).toEqual({ width: 1440, height: 1008 })
    expect(resolveGifCanvasSize([{ width: 10000, height: 2 }], 1080).height).toBeGreaterThanOrEqual(
      1
    )
  })

  it('accepts aspect ratios within 1% tolerance', () => {
    expect(() =>
      resolveGifCanvasSize(
        [
          { width: 1000, height: 500 },
          { width: 1010, height: 500 }
        ],
        1600
      )
    ).not.toThrow()
  })

  it('throws TEMPLATE_ASPECT_ERROR when aspect ratios differ by more than 1%', () => {
    expect(() =>
      resolveGifCanvasSize(
        [
          { width: 1000, height: 500 },
          { width: 1000, height: 600 }
        ],
        1600
      )
    ).toThrow(TEMPLATE_ASPECT_ERROR)
  })
})

describe('default masks & clamping', () => {
  it('creates the 3 default masks from the design doc', () => {
    const masks = createDefaultMasks()
    expect(masks).toHaveLength(3)
    expect(masks).toEqual([
      { x: 0.04, y: 0.3, width: 0.44, height: 0.5, radius: 0.08 },
      { x: 0.52, y: 0.3, width: 0.44, height: 0.24, radius: 0.08 },
      { x: 0.52, y: 0.56, width: 0.44, height: 0.24, radius: 0.08 }
    ])
    // 返回独立副本
    expect(masks[0]).not.toBe(createDefaultMasks()[0])
  })

  it('clampMask clamps size, position and radius', () => {
    const clamped = clampMask({ x: -0.5, y: 0.9, width: 0.01, height: 0.9, radius: 2 })
    expect(clamped.x).toBe(0)
    expect(clamped.y).toBeCloseTo(0.1, 12)
    expect(clamped.width).toBeCloseTo(0.03, 12)
    expect(clamped.height).toBeCloseTo(0.9, 12)
    expect(clamped.radius).toBe(0.5)
    expect(clampMask({ x: 0.5, y: 0.5, width: 2, height: 2, radius: -1 }, 0.05)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      radius: 0
    })
  })

  it('moveMaskBy and resizeMaskBy stay inside bounds', () => {
    const base = { x: 0.1, y: 0.1, width: 0.3, height: 0.3, radius: 0.1 }
    expect(moveMaskBy(base, 5, 5)).toEqual({ ...base, x: 0.7, y: 0.7 })
    expect(moveMaskBy(base, -5, -5)).toEqual({ ...base, x: 0, y: 0 })
    const shrunk = resizeMaskBy(base, -5, -5)
    expect(shrunk.width).toBe(0.03)
    expect(shrunk.height).toBe(0.03)
    const grown = resizeMaskBy(base, 5, 5)
    expect(grown.x + grown.width).toBeLessThanOrEqual(1 + 1e-9)
    expect(grown.y + grown.height).toBeLessThanOrEqual(1 + 1e-9)
  })
})

describe('maskPixelRect', () => {
  it('converts normalized mask to pixels with radius relative to the short side', () => {
    expect(
      maskPixelRect({ x: 0.1, y: 0.2, width: 0.5, height: 0.4, radius: 0.1 }, 1000, 500)
    ).toEqual({ x: 100, y: 100, width: 500, height: 200, radius: 20 })
  })
})

describe('cover-fit slot transforms', () => {
  it('cover-fits and centers a square image inside a wide mask', () => {
    const rect = slotDrawRect(
      { width: 200, height: 100 },
      { width: 1000, height: 1000 },
      { offsetX: 0, offsetY: 0, scale: 1 }
    )
    expect(rect).toEqual({ x: 0, y: -50, width: 200, height: 200 })
  })

  it('clamps offset to the available pan range', () => {
    // 横向没有可平移余量（cover 后宽度正好等于蒙版宽），纵向可平移 ±50px → ±0.5
    expect(
      clampSlotTransform(
        { offsetX: 5, offsetY: -5, scale: 1 },
        { width: 200, height: 100 },
        { width: 1000, height: 1000 }
      )
    ).toEqual({ offsetX: 0, offsetY: -0.5, scale: 1 })
  })

  it('clamps scale to [1, 4]', () => {
    expect(
      clampSlotTransform(
        { offsetX: 0, offsetY: 0, scale: 0.2 },
        { width: 200, height: 100 },
        { width: 1000, height: 1000 }
      ).scale
    ).toBe(1)
    expect(
      clampSlotTransform(
        { offsetX: 0, offsetY: 0, scale: 9 },
        { width: 200, height: 100 },
        { width: 1000, height: 1000 }
      ).scale
    ).toBe(4)
  })

  it('always keeps the drawn image covering the mask after clamping', () => {
    const masks = [
      { width: 200, height: 100 },
      { width: 100, height: 300 },
      { width: 333, height: 177 }
    ]
    const images = [
      { width: 1000, height: 1000 },
      { width: 640, height: 480 },
      { width: 300, height: 900 }
    ]
    const transforms = [
      { offsetX: 0, offsetY: 0, scale: 1 },
      { offsetX: 99, offsetY: -99, scale: 1.7 },
      { offsetX: -3.3, offsetY: 4.2, scale: 2.5 },
      { offsetX: 0.123, offsetY: -0.456, scale: 4 }
    ]
    for (const mask of masks) {
      for (const image of images) {
        for (const t of transforms) {
          const r = slotDrawRect(mask, image, t)
          expect(r.x).toBeLessThanOrEqual(0)
          expect(r.y).toBeLessThanOrEqual(0)
          expect(r.x + r.width).toBeGreaterThanOrEqual(mask.width)
          expect(r.y + r.height).toBeGreaterThanOrEqual(mask.height)
        }
      }
    }
  })
})
