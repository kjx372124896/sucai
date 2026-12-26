import type { SlotTransform, TemplateMask } from './contracts'
import { TEMPLATE_ASPECT_ERROR } from './contracts'

export type Size = { width: number; height: number }
export type PixelRect = { x: number; y: number; width: number; height: number }
export type QuadrantRect = {
  index: 0 | 1 | 2 | 3
  sx: number
  sy: number
  sw: number
  sh: number
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** 四宫格切分：切分线 [0, round(w/2), w] × [0, round(h/2), h]，顺序 左上/右上/左下/右下。 */
export function splitQuadrants(width: number, height: number): QuadrantRect[] {
  const midX = Math.round(width / 2)
  const midY = Math.round(height / 2)
  return [
    { index: 0, sx: 0, sy: 0, sw: midX, sh: midY },
    { index: 1, sx: midX, sy: 0, sw: width - midX, sh: midY },
    { index: 2, sx: 0, sy: midY, sw: midX, sh: height - midY },
    { index: 3, sx: midX, sy: midY, sw: width - midX, sh: height - midY }
  ]
}

const ASPECT_TOLERANCE = 0.01
const ASPECT_EPS = 1e-9

/**
 * 计算 GIF 共同画布：3 张模板宽高比必须在 1% 容差内，否则抛 TEMPLATE_ASPECT_ERROR；
 * 取最大宽高后按输出长边上限等比缩放（不放大），至少 1px。
 */
export function resolveGifCanvasSize(sizes: Size[], longEdge: number): Size {
  if (!Array.isArray(sizes) || sizes.length === 0) {
    throw new Error('模板尺寸无效：缺少模板图片')
  }
  for (const s of sizes) {
    if (
      !(s.width > 0) ||
      !(s.height > 0) ||
      !Number.isFinite(s.width) ||
      !Number.isFinite(s.height)
    ) {
      throw new Error('模板尺寸无效：宽高必须为正数')
    }
  }
  const ratios = sizes.map((s) => s.width / s.height)
  const minRatio = Math.min(...ratios)
  const maxRatio = Math.max(...ratios)
  if ((maxRatio - minRatio) / minRatio > ASPECT_TOLERANCE + ASPECT_EPS) {
    throw new Error(TEMPLATE_ASPECT_ERROR)
  }

  const baseW = Math.max(...sizes.map((s) => s.width))
  const baseH = Math.max(...sizes.map((s) => s.height))
  const longest = Math.max(baseW, baseH)
  const scale = Math.min(1, longEdge / longest)
  return {
    width: Math.max(1, Math.round(baseW * scale)),
    height: Math.max(1, Math.round(baseH * scale))
  }
}

export function maskPixelRect(
  mask: TemplateMask,
  templateW: number,
  templateH: number
): PixelRect & { radius: number } {
  const width = mask.width * templateW
  const height = mask.height * templateH
  return {
    x: mask.x * templateW,
    y: mask.y * templateH,
    width,
    height,
    radius: mask.radius * Math.min(width, height)
  }
}

function coverDrawSize(maskSize: Size, imageSize: Size, scale: number): Size {
  const cover = Math.max(maskSize.width / imageSize.width, maskSize.height / imageSize.height)
  return {
    width: imageSize.width * cover * scale,
    height: imageSize.height * cover * scale
  }
}

/**
 * 夹紧槽位变换：scale ∈ [1, 4]；offsetX/Y ∈ ±(drawnSize - maskSize) / 2 / maskSize，
 * 保证图片缩放平移后始终覆盖蒙版、不露底。
 */
export function clampSlotTransform(
  transform: SlotTransform,
  maskSize: Size,
  imageSize: Size
): SlotTransform {
  const scale = clamp(transform.scale, 1, 4)
  const drawn = coverDrawSize(maskSize, imageSize, scale)
  if (!(maskSize.width > 0) || !(maskSize.height > 0)) {
    return { offsetX: 0, offsetY: 0, scale }
  }
  const maxOffsetX = Math.max(0, (drawn.width - maskSize.width) / 2 / maskSize.width)
  const maxOffsetY = Math.max(0, (drawn.height - maskSize.height) / 2 / maskSize.height)
  const offsetX = Number.isFinite(transform.offsetX) ? transform.offsetX : 0
  const offsetY = Number.isFinite(transform.offsetY) ? transform.offsetY : 0
  return {
    offsetX: clamp(offsetX, -maxOffsetX, maxOffsetX),
    offsetY: clamp(offsetY, -maxOffsetY, maxOffsetY),
    scale
  }
}

/**
 * 计算图片相对蒙版左上角的绘制矩形（单位与 maskSize 相同，像素单位）。
 * 先经 clampSlotTransform 夹紧，再对像素边界做严格收口，确保 x <= 0、y <= 0 且覆盖整个蒙版。
 */
export function slotDrawRect(maskSize: Size, imageSize: Size, transform: SlotTransform): PixelRect {
  const t = clampSlotTransform(transform, maskSize, imageSize)
  const drawn = coverDrawSize(maskSize, imageSize, t.scale)
  const rawX = (maskSize.width - drawn.width) / 2 + t.offsetX * maskSize.width
  const rawY = (maskSize.height - drawn.height) / 2 + t.offsetY * maskSize.height
  const maxX = 0
  const minX = Math.min(0, maskSize.width - drawn.width)
  const maxY = 0
  const minY = Math.min(0, maskSize.height - drawn.height)
  return {
    x: Math.min(maxX, Math.max(minX, rawX)),
    y: Math.min(maxY, Math.max(minY, rawY)),
    width: drawn.width,
    height: drawn.height
  }
}

/** 设计文档 6.3 的默认 3 个蒙版位置。 */
export function createDefaultMasks(): [TemplateMask, TemplateMask, TemplateMask] {
  return [
    { x: 0.04, y: 0.3, width: 0.44, height: 0.5, radius: 0.08 },
    { x: 0.52, y: 0.3, width: 0.44, height: 0.24, radius: 0.08 },
    { x: 0.52, y: 0.56, width: 0.44, height: 0.24, radius: 0.08 }
  ]
}

/** 夹紧蒙版：宽高 ∈ [minSize, 1]，位置 ∈ [0, 1-width]，radius ∈ [0, 0.5]。 */
export function clampMask(mask: TemplateMask, minSize = 0.03): TemplateMask {
  const width = clamp(mask.width, minSize, 1)
  const height = clamp(mask.height, minSize, 1)
  const x = clamp(mask.x, 0, 1 - width)
  const y = clamp(mask.y, 0, 1 - height)
  const radius = clamp(mask.radius, 0, 0.5)
  return { x, y, width, height, radius }
}

export function moveMaskBy(mask: TemplateMask, dx: number, dy: number): TemplateMask {
  return clampMask({ ...mask, x: mask.x + dx, y: mask.y + dy })
}

/** 调整蒙版宽高（保持左上角位置），结果经 clampMask 夹紧。 */
export function resizeMaskBy(mask: TemplateMask, dw: number, dh: number): TemplateMask {
  return clampMask({ ...mask, width: mask.width + dw, height: mask.height + dh })
}
