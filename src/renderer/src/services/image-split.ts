import type { MediaAsset } from '@shared/contracts'
import { splitQuadrants, type QuadrantRect } from '@shared/geometry'

export type TileIndex = 0 | 1 | 2 | 3

/** 解码后的位图（ImageBitmap 满足该形状） */
export type SplitBitmap = {
  width: number
  height: number
  close(): void
}

export type SplitImageDeps = {
  /** 读取并解码图片（默认 fetch + createImageBitmap） */
  decodeBitmap?: (sourcePath: string) => Promise<SplitBitmap>
  /** 从位图裁出一块并导出 PNG（默认 OffscreenCanvas / canvas） */
  crop?: (bitmap: SplitBitmap, rect: QuadrantRect) => Promise<Uint8Array>
  /** 保存切图并返回素材元数据 */
  saveTile?: (bytes: Uint8Array, index: TileIndex) => Promise<MediaAsset>
}

async function defaultDecodeBitmap(sourcePath: string): Promise<SplitBitmap> {
  const res = await fetch(sourcePath)
  if (!res.ok) throw new Error(`读取生成图片失败（HTTP ${res.status}）`)
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  return bitmap as unknown as SplitBitmap
}

async function defaultCrop(bitmap: SplitBitmap, rect: QuadrantRect): Promise<Uint8Array> {
  const { sx, sy, sw, sh } = rect
  const image = bitmap as unknown as ImageBitmap
  if (sw <= 0 || sh <= 0) throw new Error('切图尺寸无效')
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(sw, sh)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建离屏画布')
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return new Uint8Array(await blob.arrayBuffer())
  }
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片导出失败'))), 'image/png')
  })
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * 把一张 2×2 四宫格原图切成 4 张 PNG 素材（顺序：左上、右上、左下、右下）。
 * 无论成功失败都会释放位图。
 */
export async function splitImageToTiles(
  input: { sourcePath: string; saveTile?: SplitImageDeps['saveTile'] },
  deps: SplitImageDeps = {}
): Promise<Array<{ index: TileIndex; media: MediaAsset }>> {
  const decode = deps.decodeBitmap ?? defaultDecodeBitmap
  const crop = deps.crop ?? defaultCrop
  const saveTile = deps.saveTile ?? input.saveTile
  if (!saveTile) throw new Error('缺少保存切图的回调')

  const bitmap = await decode(input.sourcePath)
  try {
    const rects = splitQuadrants(bitmap.width, bitmap.height)
    const tiles: Array<{ index: TileIndex; media: MediaAsset }> = []
    for (const rect of rects) {
      const bytes = await crop(bitmap, rect)
      const media = await saveTile(bytes, rect.index)
      tiles.push({ index: rect.index, media })
    }
    return tiles
  } finally {
    try {
      bitmap.close()
    } catch {
      // 释放失败不影响结果
    }
  }
}
