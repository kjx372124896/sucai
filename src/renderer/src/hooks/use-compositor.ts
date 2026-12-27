import { useEffect, useRef, useState } from 'react'
import {
  createDefaultTextMask,
  type MediaAsset,
  type ProjectState,
  type SlotTransform,
  type TemplateMask,
  type TemplateSlot
} from '@shared/contracts'
import { clampSlotTransform, maskPixelRect } from '@shared/geometry'
import {
  drawComposite,
  layoutTagline,
  loadImageBitmap,
  sourceSize,
  type Size
} from '../lib/composite-renderer'

export { drawComposite, layoutTagline, loadImageBitmap, sourceSize }
export type { Size }

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(4, Math.max(1, scale))
}

/**
 * 命中测试：pointer 为显示坐标，scale = 模板像素 / 显示像素。
 * 从后往前遍历（后画的槽位在上层），返回命中的槽位索引或 null。
 */
export function hitTestSlot(
  masks: TemplateMask[],
  templateSize: Size,
  pointer: { x: number; y: number },
  scale = 1
): number | null {
  if (!masks.length || !(templateSize.width > 0) || !(templateSize.height > 0)) return null
  const tx = pointer.x * scale
  const ty = pointer.y * scale
  for (let i = masks.length - 1; i >= 0; i--) {
    const mask = masks[i]
    if (!mask) continue
    const r = maskPixelRect(mask, templateSize.width, templateSize.height)
    if (tx >= r.x && tx <= r.x + r.width && ty >= r.y && ty <= r.y + r.height) return i
  }
  return null
}

/**
 * 拖动平移：deltaPx 为模板像素空间的位移，换算成相对蒙版宽高的偏移后经 clampSlotTransform 夹紧。
 */
export function panSlotTransform(input: {
  start: SlotTransform
  deltaPx: { x: number; y: number }
  templateSize: Size
  mask: TemplateMask
  imageSize: Size
}): SlotTransform {
  const maskPx = maskPixelRect(input.mask, input.templateSize.width, input.templateSize.height)
  if (!(maskPx.width > 0) || !(maskPx.height > 0)) return { ...input.start }
  const next: SlotTransform = {
    offsetX: input.start.offsetX + input.deltaPx.x / maskPx.width,
    offsetY: input.start.offsetY + input.deltaPx.y / maskPx.height,
    scale: input.start.scale
  }
  return clampSlotTransform(next, { width: maskPx.width, height: maskPx.height }, input.imageSize)
}

/** 设置槽位缩放（1×–4×，相对 cover），并重新夹紧偏移保证不露底。 */
export function setSlotScale(
  transform: SlotTransform,
  scale: number,
  maskSize: Size,
  imageSize: Size
): SlotTransform {
  return clampSlotTransform({ ...transform, scale: clampZoom(scale) }, maskSize, imageSize)
}

export type CompositeTabResolution =
  | {
      ok: true
      groupIndex: 0 | 1 | 2
      template: TemplateSlot
      masks: TemplateMask[]
      /** 文字蒙版区域（模板未保存过时使用默认位置） */
      textMask: TemplateMask
      slotImages: MediaAsset[]
      transforms: [SlotTransform, SlotTransform, SlotTransform]
      templateSize: Size
    }
  | { ok: false; reason: string }

/** 解析某个模板页签的合成上下文；变换保存在各自分组内，切换页签互不影响。 */
export function resolveCompositeTab(
  state: ProjectState,
  tabIndex: 0 | 1 | 2
): CompositeTabResolution {
  const template = state.templates[tabIndex]
  const group = state.groups[tabIndex]
  if (!template.media) return { ok: false, reason: `请先上传模板 ${tabIndex + 1}` }
  if (!template.masksConfigured || template.masks.length !== 3) {
    return { ok: false, reason: `模板 ${tabIndex + 1} 尚未配置蒙版` }
  }
  if (group.status !== 'ready' || !group.tiles || group.tiles.length !== 4) {
    return { ok: false, reason: `第 ${tabIndex + 1} 组图片尚未就绪` }
  }
  if (group.selected.length !== 3) {
    return { ok: false, reason: `第 ${tabIndex + 1} 组需恰好选择 3 张图片` }
  }
  const slotImages: MediaAsset[] = []
  for (const tileIndex of group.selected) {
    const tile = group.tiles.find((t) => t.index === tileIndex)
    if (!tile)
      return { ok: false, reason: `第 ${tabIndex + 1} 组选中的第 ${tileIndex + 1} 格不存在` }
    slotImages.push(tile.media)
  }
  return {
    ok: true,
    groupIndex: tabIndex,
    template,
    masks: template.masks,
    textMask: template.textMask ?? createDefaultTextMask(),
    slotImages,
    transforms: group.transforms,
    templateSize: { width: template.media.width, height: template.media.height }
  }
}

/**
 * 按 URL 列表解码 ImageBitmap 并缓存；切换页签/卸载时关闭不再引用的位图释放内存。
 */
export function useDecodedImages(urls: string[]): {
  bitmaps: Map<string, ImageBitmap>
  failed: Set<string>
  pending: boolean
} {
  const key = urls.join('|')
  const [bitmaps, setBitmaps] = useState<Map<string, ImageBitmap>>(() => new Map())
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const bitmapsRef = useRef(bitmaps)
  bitmapsRef.current = bitmaps

  useEffect(() => {
    let cancelled = false
    const wanted = new Set(urls)
    setBitmaps((prev) => {
      const next = new Map<string, ImageBitmap>()
      for (const [url, bmp] of prev) {
        if (wanted.has(url)) next.set(url, bmp)
        else {
          try {
            bmp.close()
          } catch {
            // 忽略
          }
        }
      }
      return next
    })
    setFailed((prev) => new Set([...prev].filter((u) => wanted.has(u))))
    for (const url of urls) {
      if (!url) continue
      loadImageBitmap(url)
        .then((bmp) => {
          if (cancelled) {
            try {
              bmp.close()
            } catch {
              // 忽略
            }
            return
          }
          setBitmaps((prev) => {
            if (prev.has(url)) {
              try {
                bmp.close()
              } catch {
                // 忽略
              }
              return prev
            }
            const next = new Map(prev)
            next.set(url, bmp)
            return next
          })
        })
        .catch(() => {
          if (!cancelled) setFailed((prev) => new Set(prev).add(url))
        })
    }
    return () => {
      cancelled = true
    }
  }, [key])

  useEffect(() => {
    return () => {
      for (const bmp of bitmapsRef.current.values()) {
        try {
          bmp.close()
        } catch {
          // 忽略
        }
      }
    }
  }, [])

  const pending = urls.some((u) => u && !bitmaps.has(u) && !failed.has(u))
  return { bitmaps, failed, pending }
}
