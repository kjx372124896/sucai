import { splitTaglineLines, type SlotTransform, type TemplateMask } from '@shared/contracts'
import { maskPixelRect, slotDrawRect } from '@shared/geometry'

export type Size = { width: number; height: number }

/** 文字蒙版横幅的底色（半透明深色，保证任意模板上都可读） */
export const TAGLINE_BANNER_FILL = 'rgba(17, 24, 39, 0.62)'
const TAGLINE_FONT_FAMILY =
  '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif'
const TAGLINE_LINE_HEIGHT_RATIO = 1.22
const TAGLINE_PAD_X_RATIO = 0.07
const TAGLINE_PAD_Y_RATIO = 0.12

export type CompositeDrawInput = {
  templateImage: CanvasImageSource
  /** 模板原始尺寸（像素） */
  templateSize: Size
  /** 输出/画布尺寸（像素） */
  outputSize: Size
  masks: TemplateMask[]
  slotImages: Array<CanvasImageSource | null | undefined>
  slotTransforms: SlotTransform[]
  /** 文字蒙版区域：推荐语渲染在这块圆角横幅内（缺省时不绘制文字） */
  textMask?: TemplateMask
  /** 推荐语（两行，\n 分行）；为空时不绘制横幅 */
  tagline?: string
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
  textMask?: TemplateMask
  tagline?: string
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

/** 估算文字宽度（单位：em）：中日韩字符按 1em，其余按 0.56em。 */
function lineUnits(line: string): number {
  let units = 0
  for (const ch of Array.from(line)) {
    const cp = ch.codePointAt(0) ?? 0
    units += cp >= 0x2e80 ? 1 : 0.56
  }
  return units
}

export type TaglineLayout = {
  x: number
  y: number
  w: number
  h: number
  r: number
  lines: string[]
  fontSize: number
  lineHeight: number
  centerX: number
  /** 第一行文字的垂直中心（后续各行依次加 lineHeight） */
  firstLineY: number
}

/**
 * 计算推荐语在文字蒙版内的排版：横幅矩形随输出尺寸缩放，字号按「最宽一行不超宽、所有行不超高」
 * 自动收缩（不测量字体度量，按字符宽度估算，预览与导出一致）。空行或无有效区域时返回 null。
 */
export function layoutTagline(
  mask: TemplateMask,
  lines: string[],
  outW: number,
  outH: number
): TaglineLayout | null {
  if (!(outW > 0) || !(outH > 0) || !mask) return null
  const clean = lines.map((l) => l.trim()).filter((l) => l.length > 0)
  if (clean.length === 0) return null
  const w = mask.width * outW
  const h = mask.height * outH
  if (!(w > 0) || !(h > 0)) return null
  const padX = Math.max(4, w * TAGLINE_PAD_X_RATIO)
  const padY = Math.max(3, h * TAGLINE_PAD_Y_RATIO)
  const innerW = w - padX * 2
  const innerH = h - padY * 2
  if (!(innerW > 0) || !(innerH > 0)) return null

  const maxUnits = Math.max(...clean.map(lineUnits), 1)
  const byWidth = innerW / maxUnits
  const byHeight = innerH / (clean.length * TAGLINE_LINE_HEIGHT_RATIO)
  const fontSize = Math.max(1, Math.floor(Math.min(byWidth, byHeight)))
  const lineHeight = fontSize * TAGLINE_LINE_HEIGHT_RATIO
  const x = mask.x * outW
  const y = mask.y * outH
  const centerY = y + h / 2
  return {
    x,
    y,
    w,
    h,
    r: mask.radius * Math.min(w, h),
    lines: clean,
    fontSize,
    lineHeight,
    centerX: x + w / 2,
    firstLineY: centerY - ((clean.length - 1) * lineHeight) / 2
  }
}

function drawTaglineBanner(ctx: Ctx2D, layout: TaglineLayout): void {
  ctx.save()
  ctx.beginPath()
  roundRectPath(ctx, layout.x, layout.y, layout.w, layout.h, layout.r)
  ctx.fillStyle = TAGLINE_BANNER_FILL
  ctx.fill()
  ctx.clip()
  ctx.font = `700 ${layout.fontSize}px ${TAGLINE_FONT_FAMILY}`
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < layout.lines.length; i++) {
    ctx.fillText(layout.lines[i], layout.centerX, layout.firstLineY + i * layout.lineHeight)
  }
  ctx.restore()
}

/**
 * 合成渲染：模板底图 + 按 3 个圆角蒙版裁剪并 cover-fit 绘制槽位图片 + 文字蒙版内的两行推荐语。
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

  const taglineLines = splitTaglineLines(input.tagline ?? '')
  if (input.textMask && taglineLines.length > 0) {
    const layout = layoutTagline(input.textMask, taglineLines, outW, outH)
    if (layout) drawTaglineBanner(ctx, layout)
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

    // 还没有推荐语时，用虚线框标出文字蒙版区域，便于配置与预览
    if (input.textMask && taglineLines.length === 0) {
      const tm = input.textMask
      const x = tm.x * outW
      const y = tm.y * outH
      const w = tm.width * outW
      const h = tm.height * outH
      if (w > 0 && h > 0) {
        ctx.save()
        ctx.beginPath()
        roundRectPath(ctx, x, y, w, h, tm.radius * Math.min(w, h))
        ctx.setLineDash([8, 6])
        ctx.lineWidth = 2
        ctx.strokeStyle = 'rgba(255,255,255,0.9)'
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = 'rgba(255,255,255,0.92)'
        ctx.font = `600 ${Math.max(10, Math.round(Math.min(w / 6, h * 0.42)))}px ${TAGLINE_FONT_FAMILY}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('推荐语', x + w / 2, y + h / 2)
        ctx.restore()
      }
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
