import {
  canOpenCompositor,
  createDefaultTextMask,
  effectiveTagline,
  type GifFrameDurationMs,
  type MediaAsset,
  type ProjectState
} from '@shared/contracts'
import { resolveGifCanvasSize } from '@shared/geometry'
import type { GifFrameDurationMs as _GifDelay } from '@shared/contracts'
import type { WorkbenchApi } from '@shared/ipc-contract'
import { renderCompositeFrameBlob, type CompositeFrameInput } from '../lib/composite-renderer'
import { getBridge } from '../lib/bridge'

export type WorkerLike = {
  postMessage(message: unknown, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((ev: { data: unknown }) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export type GifWorkerRequest = {
  type: 'encode'
  width: number
  height: number
  delayMs: number
  frames: ArrayBuffer[]
}

export type GifWorkerResponse =
  | { type: 'done'; buffer: ArrayBuffer }
  | { type: 'error'; message: string }
  | { type: 'progress'; done: number; total: number }

function defaultCreateWorker(): WorkerLike {
  return new Worker(new URL('../workers/gif.worker.ts', import.meta.url), {
    type: 'module'
  }) as unknown as WorkerLike
}

/**
 * 在 Web Worker 中用 gifenc 把 3 帧 RGBA 编码成 GIF 字节。
 * 帧数据会先复制再转移，避免调用方缓冲被 detach；abort 时终止 Worker 并以「已取消」拒绝。
 */
export function encodeFramesInWorker(
  input: {
    width: number
    height: number
    delayMs: number
    frames: Uint8Array[]
    onProgress?: (done: number) => void
    signal?: AbortSignal
  },
  deps: { createWorker?: () => WorkerLike } = {}
): Promise<Uint8Array> {
  if (input.signal?.aborted) return Promise.reject(new Error('已取消'))
  const worker = (deps.createWorker ?? defaultCreateWorker)()

  return new Promise<Uint8Array>((resolve, reject) => {
    let settled = false
    const onAbort = (): void => finish(() => reject(new Error('已取消')))
    function cleanup(): void {
      worker.onmessage = null
      worker.onerror = null
      input.signal?.removeEventListener('abort', onAbort)
      try {
        worker.terminate()
      } catch {
        // 忽略终止异常
      }
    }
    function finish(fn: () => void): void {
      if (settled) return
      settled = true
      cleanup()
      fn()
    }

    input.signal?.addEventListener('abort', onAbort, { once: true })

    worker.onmessage = (ev) => {
      const msg = ev.data as GifWorkerResponse | null
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'progress') {
        input.onProgress?.(msg.done)
        return
      }
      if (msg.type === 'done') {
        finish(() => resolve(new Uint8Array(msg.buffer)))
      } else if (msg.type === 'error') {
        finish(() => reject(new Error(msg.message || 'GIF 编码失败')))
      }
    }
    worker.onerror = () => {
      finish(() => reject(new Error('GIF 编码线程异常')))
    }

    try {
      const buffers = input.frames.map((f) => f.slice().buffer as ArrayBuffer)
      input.onProgress?.(0)
      const request: GifWorkerRequest = {
        type: 'encode',
        width: input.width,
        height: input.height,
        delayMs: input.delayMs,
        frames: buffers
      }
      worker.postMessage(request, buffers)
    } catch (err) {
      finish(() => reject(err instanceof Error ? err : new Error(String(err))))
    }
  })
}

function defaultFrameMediaUrl(projectId: string, relativePath: string): string {
  return `wb-media://project/${encodeURIComponent(projectId)}/${relativePath
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`
}

export type BuildGifFramesDeps = {
  renderFrame?: (frame: CompositeFrameInput) => Promise<Blob>
  mediaUrl?: (projectId: string, relativePath: string) => string
}

/**
 * 按当前项目状态渲染 3 张合成帧（模板 1→2→3）：
 * 校验合成前置条件与模板宽高比，确定共同画布尺寸，加载位图并逐帧调用与预览相同的合成渲染函数。
 */
export async function buildGifFramesFromState(
  input: { state: ProjectState; loadBitmap: (url: string) => Promise<CanvasImageSource> },
  deps: BuildGifFramesDeps = {}
): Promise<{ width: number; height: number; frames: Blob[] }> {
  const { state } = input
  const check = canOpenCompositor(state)
  if (!check.ok) throw new Error(check.reason ?? '尚未满足合成条件')

  const templates = state.templates.map((t) => t.media as MediaAsset)
  let canvasSize: { width: number; height: number }
  try {
    canvasSize = resolveGifCanvasSize(
      templates.map((m) => ({ width: m.width, height: m.height })),
      state.gif.outputLongEdge
    )
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err))
  }

  const renderFrame = deps.renderFrame ?? renderCompositeFrameBlob
  const urlOf = deps.mediaUrl ?? defaultFrameMediaUrl
  const projectId = state.id
  const loaded = new Map<string, CanvasImageSource>()
  const getBitmap = async (relativePath: string): Promise<CanvasImageSource> => {
    const url = urlOf(projectId, relativePath)
    const existing = loaded.get(url)
    if (existing) return existing
    const bitmap = await input.loadBitmap(url)
    loaded.set(url, bitmap)
    return bitmap
  }

  try {
    const frames: Blob[] = []
    for (let i = 0; i < 3; i++) {
      const template = templates[i]
      const group = state.groups[i]
      const slotImages: CanvasImageSource[] = []
      for (const tileIndex of group.selected) {
        const tile = group.tiles?.find((t) => t.index === tileIndex)
        if (!tile) throw new Error(`第 ${i + 1} 组选中的第 ${tileIndex + 1} 格不存在`)
        slotImages.push(await getBitmap(tile.media.path))
      }
      const templateImage = await getBitmap(template.path)
      const blob = await renderFrame({
        templateImage,
        templateSize: { width: template.width, height: template.height },
        outputSize: { width: canvasSize.width, height: canvasSize.height },
        masks: state.templates[i].masks,
        slotImages,
        slotTransforms: group.transforms,
        textMask: state.templates[i].textMask ?? createDefaultTextMask(),
        tagline: effectiveTagline(state, i as 0 | 1 | 2)
      })
      frames.push(blob)
    }
    return { width: canvasSize.width, height: canvasSize.height, frames }
  } finally {
    for (const src of loaded.values()) {
      try {
        ;(src as unknown as { close?: () => void }).close?.()
      } catch {
        // 忽略释放异常
      }
    }
  }
}

/** 把合成帧 PNG Blob 解码为 RGBA 像素（宽×高×4）。 */
export async function blobToRgbaFrames(
  blobs: Blob[],
  width: number,
  height: number
): Promise<Uint8Array[]> {
  const frames: Uint8Array[] = []
  for (const blob of blobs) {
    const bitmap = await createImageBitmap(blob)
    try {
      let imageData: ImageData
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height)
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw new Error('无法创建离屏画布')
        ctx.drawImage(bitmap, 0, 0, width, height)
        imageData = ctx.getImageData(0, 0, width, height)
      } else {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw new Error('无法创建画布')
        ctx.drawImage(bitmap, 0, 0, width, height)
        imageData = ctx.getImageData(0, 0, width, height)
      }
      const data = imageData.data
      frames.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice())
    } finally {
      bitmap.close()
    }
  }
  return frames
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function gifFileName(now: Date): string {
  const y = now.getFullYear()
  const m = pad2(now.getMonth() + 1)
  const d = pad2(now.getDate())
  const hh = pad2(now.getHours())
  const mm = pad2(now.getMinutes())
  const ss = pad2(now.getSeconds())
  return `gif-${y}${m}${d}-${hh}${mm}${ss}.gif`
}

export type SaveGifInput = {
  projectId: string
  bytes: Uint8Array
  width: number
  height: number
  frameDurationMs: GifFrameDurationMs
}

/** 把编码后的 GIF 字节保存到项目 exports/ 目录。 */
export async function saveGifToProject(
  input: SaveGifInput,
  deps: { bridge?: Pick<WorkbenchApi, 'assets'>; now?: () => Date } = {}
): Promise<MediaAsset> {
  const assets = deps.bridge?.assets ?? getBridge().assets
  const name = gifFileName(deps.now ? deps.now() : new Date())
  return assets.saveBytes(input.projectId, input.bytes, 'gif', 'exports', name)
}

export type { _GifDelay }
