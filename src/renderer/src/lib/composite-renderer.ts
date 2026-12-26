import type { SlotTransform, TemplateMask } from '@shared/contracts'
import { maskPixelRect, slotDrawRect } from '@shared/geometry'

export type Size = { width: number; height: number }

export type CompositeDrawInput = {
  templateImage: CanvasImageSource
  /** 模板原始尺寸（像素） */
  templateSize: Size
  /** 输出/画布尺寸（像素） */
  outputSize: Size
  masks: TemplateMask[]
  slotImages: Array<CanvasImageSource | null | undefined>
  slotTransforms: SlotTransform[]
  /** 预览时叠加蒙版虚线与槽位编号（导出时关闭） */
  showGuides?: boolean
  selectedSlot?: number
}

export type CompositeFrameInput = {
  templateImage: CanvasImageSource
  templateSize: Size
  outputSize: Size
  masks: TemplateMask[]
  slotImages: CanvasImageSource[]
  slotTransforms: SlotTransform[]
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** 读取任意 CanvasImageSource 的像素尺寸。 */
export function sourceSize(src: CanvasImageSource): Size {
  const s = src as {
    width?: number
    height?: number
    naturalWidth?: number
    naturalHeight?: number
    videoWidth?: number
    videoHeight?: number
  }
  return {
    width: s.naturalWidth || s.width || s.videoWidth || 0,
    height: s.naturalHeight || s.height || s.videoHeight || 0
  }
}

function roundRectPath(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius)
    return
  }
  // 旧环境回退：手动绘制圆角矩形路径
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

/**
 * 合成渲染：模板底图 + 按 3 个圆角蒙版裁剪并 cover-fit 绘制槽位图片。
 * 预览与导出帧共用同一函数，保证所见即所得；showGuides 仅用于预览。
 */
export function drawComposite(ctx: Ctx2D, input: CompositeDrawInput): void {
  const { templateImage, templateSize, outputSize, masks } = input
  const outW = Math.max(1, outputSize.width)
  const outH = Math.max(1, outputSize.height)

  ctx.save()
  ctx.clearRect(0, 0, outW, outH)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(templateImage, 0, 0, outW, outH)
  ctx.restore()

  const sx = templateSize.width > 0 ? outW / templateSize.width : 1
  const sy = templateSize.height > 0 ? outH / templateSize.height : 1
  const placed: Array<{ x: number; y: number; w: number; h: number; r: number; index: number }> = []

  for (let i = 0; i < masks.length; i++) {
    const mask = masks[i]
    if (!mask) continue
    const mr = maskPixelRect(mask, templateSize.width, templateSize.height)
    const x = mr.x * sx
    const y = mr.y * sy
    const w = mr.width * sx
    const h = mr.height * sy
    const r = mask.radius * Math.min(w, h)
    placed.push({ x, y, w, h, r, index: i })

    const img = input.slotImages[i]
    if (!img) continue
    const imgSize = sourceSize(img)
    if (!(imgSize.width > 0) || !(imgSize.height > 0)) continue
    const transform = input.slotTransforms[i] ?? { offsetX: 0, offsetY: 0, scale: 1 }
    const rect = slotDrawRect({ width: w, height: h }, imgSize, transform)

    ctx.save()
    ctx.beginPath()
    roundRectPath(ctx, x, y, w, h, r)
    ctx.clip()
    ctx.drawImage(img, x + rect.x, y + rect.y, rect.width, rect.height)
    ctx.restore()
  }

  if (input.showGuides) {
    for (const p of placed) {
      const selected = input.selectedSlot === p.index
      ctx.save()
      ctx.beginPath()
      roundRectPath(ctx, p.x, p.y, p.w, p.h, p.r)
      ctx.setLineDash([8, 6])
      ctx.lineWidth = selected ? 3 : 2
      ctx.strokeStyle = selected ? '#ffcf4a' : 'rgba(255,255,255,0.95)'
      ctx.stroke()
      ctx.setLineDash([])

      const cx = p.x + 14
      const cy = p.y + 14
      ctx.beginPath()
      ctx.arc(cx, cy, 11, 0, Math.PI * 2)
      ctx.fillStyle = selected ? '#ffcf4a' : 'rgba(255,255,255,0.95)'
      ctx.fill()
      ctx.fillStyle = '#111111'
      ctx.font = 'bold 13px "Segoe UI", "Microsoft YaHei UI", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(p.index + 1), cx, cy + 0.5)
      ctx.restore()
    }
  }
}

/** 用 fetch + createImageBitmap 解码 wb-media:// 图片。 */
export async function loadImageBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`读取图片失败（HTTP ${res.status}）`)
  const blob = await res.blob()
  return createImageBitmap(blob)
}

function createOutputCanvas(
  width: number,
  height: number
): {
  ctx: Ctx2D
  toBlob: () => Promise<Blob>
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建离屏画布')
    return { ctx, toBlob: () => canvas.convertToBlob({ type: 'image/png' }) }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  return {
    ctx,
    toBlob: () =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('合成帧导出失败'))), 'image/png')
      })
  }
}

/** 导出一帧合成图（PNG Blob，不含辅助线）。 */
export async function renderCompositeFrameBlob(input: CompositeFrameInput): Promise<Blob> {
  const { ctx, toBlob } = createOutputCanvas(
    Math.max(1, input.outputSize.width),
    Math.max(1, input.outputSize.height)
  )
  drawComposite(ctx, input)
  return toBlob()
}
