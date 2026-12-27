import { describe, expect, it } from 'vitest'
import {
  createDefaultProjectState,
  createDefaultTextMask,
  TEMPLATE_ASPECT_ERROR,
  type MediaAsset,
  type ProjectState
} from '@shared/contracts'
import { createDefaultMasks } from '@shared/geometry'
import type { WorkbenchApi } from '@shared/ipc-contract'
import {
  buildGifFramesFromState,
  encodeFramesInWorker,
  saveGifToProject,
  type WorkerLike
} from './gif-export'

function asset(id: string, width: number, height: number): MediaAsset {
  return {
    id,
    path: `assets/${id}.png`,
    name: `${id}.png`,
    mimeType: 'image/png',
    width,
    height,
    bytes: 10
  }
}

function readyState(templateSizes: Array<[number, number]>): ProjectState {
  const s = createDefaultProjectState('GIF 测试', 'p1', '2026-01-01T00:00:00.000Z')
  s.templates = s.templates.map((t, i) => ({
    ...t,
    media: asset(`tpl${i}`, templateSizes[i][0], templateSizes[i][1]),
    masks: createDefaultMasks().map((m) => ({ ...m })),
    masksConfigured: true
  })) as ProjectState['templates']
  s.groups = s.groups.map((g, i) => ({
    ...g,
    status: 'ready' as const,
    result: asset(`res${i}`, 1000, 1000),
    tiles: [0, 1, 2, 3].map((n) => ({
      index: n as 0 | 1 | 2 | 3,
      media: asset(`g${i}-tile${n}`, 500, 500)
    })),
    selected: [0, 1, 2]
  })) as ProjectState['groups']
  return s
}

function fakeWorker() {
  const sent: Array<{ message: unknown; transfer?: Transferable[] }> = []
  let terminated = 0
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message, transfer) {
      sent.push({ message, transfer })
    },
    terminate() {
      terminated++
    }
  }
  return {
    worker,
    sent,
    get terminated() {
      return terminated
    },
    reply(data: unknown) {
      worker.onmessage?.({ data })
    }
  }
}

describe('encodeFramesInWorker', () => {
  const frames = [
    new Uint8Array([1, 2, 3, 4]),
    new Uint8Array([5, 6, 7, 8]),
    new Uint8Array([9, 10, 11, 12])
  ]

  it('posts an encode message with dimensions, delay and 3 transferred ArrayBuffers, and resolves done', async () => {
    const fw = fakeWorker()
    const progress: number[] = []
    const pending = encodeFramesInWorker(
      { width: 8, height: 6, delayMs: 2000, frames, onProgress: (d) => progress.push(d) },
      { createWorker: () => fw.worker }
    )
    expect(fw.sent).toHaveLength(1)
    const { message, transfer } = fw.sent[0]
    expect(message).toMatchObject({ type: 'encode', width: 8, height: 6, delayMs: 2000 })
    const sentFrames = (message as { frames: unknown[] }).frames
    expect(sentFrames).toHaveLength(3)
    expect(sentFrames.every((f) => f instanceof ArrayBuffer && f.byteLength === 4)).toBe(true)
    expect(transfer).toHaveLength(3)
    // 原数组未被转移/清空
    expect(Array.from(frames[0])).toEqual([1, 2, 3, 4])

    fw.reply({ type: 'progress', done: 1, total: 3 })
    const out = new ArrayBuffer(4)
    new Uint8Array(out).set([0x47, 0x49, 0x46, 0x38])
    fw.reply({ type: 'done', buffer: out })
    const bytes = await pending
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(Array.from(bytes)).toEqual([0x47, 0x49, 0x46, 0x38])
    expect(progress).toEqual([0, 1])
    expect(fw.terminated).toBe(1)
  })

  it('rejects with the worker error message', async () => {
    const fw = fakeWorker()
    const pending = encodeFramesInWorker(
      { width: 8, height: 6, delayMs: 2000, frames },
      { createWorker: () => fw.worker }
    )
    fw.reply({ type: 'error', message: 'GIF 必须恰好包含 3 帧' })
    await expect(pending).rejects.toThrow('GIF 必须恰好包含 3 帧')
    expect(fw.terminated).toBe(1)
  })

  it('rejects when the worker itself errors', async () => {
    const fw = fakeWorker()
    const pending = encodeFramesInWorker(
      { width: 8, height: 6, delayMs: 2000, frames },
      { createWorker: () => fw.worker }
    )
    fw.worker.onerror?.({ message: 'boom' })
    await expect(pending).rejects.toThrow(/GIF/)
    expect(fw.terminated).toBe(1)
  })

  it('terminates the worker and rejects cancelled when aborted', async () => {
    const fw = fakeWorker()
    const ac = new AbortController()
    const pending = encodeFramesInWorker(
      { width: 8, height: 6, delayMs: 2000, frames, signal: ac.signal },
      { createWorker: () => fw.worker }
    )
    ac.abort()
    await expect(pending).rejects.toThrow('已取消')
    expect(fw.terminated).toBe(1)

    // 已中止的 signal 立即拒绝且不创建 worker
    let created = 0
    await expect(
      encodeFramesInWorker(
        { width: 8, height: 6, delayMs: 2000, frames, signal: ac.signal },
        {
          createWorker: () => {
            created++
            return fakeWorker().worker
          }
        }
      )
    ).rejects.toThrow('已取消')
    expect(created).toBe(0)
  })
})

describe('buildGifFramesFromState', () => {
  it('throws TEMPLATE_ASPECT_ERROR when the 3 templates have different aspect ratios', async () => {
    const state = readyState([
      [1000, 500],
      [1000, 600],
      [1000, 500]
    ])
    await expect(
      buildGifFramesFromState({
        state,
        loadBitmap: async () => ({ width: 10, height: 10 }) as unknown as CanvasImageSource
      })
    ).rejects.toThrow(TEMPLATE_ASPECT_ERROR)
  })

  it('throws a readable reason when masks or selections are incomplete', async () => {
    const noMask = readyState([
      [1000, 500],
      [1000, 500],
      [1000, 500]
    ])
    noMask.templates[1] = { ...noMask.templates[1], masksConfigured: false }
    await expect(
      buildGifFramesFromState({
        state: noMask,
        loadBitmap: async () => ({ width: 10, height: 10 }) as unknown as CanvasImageSource
      })
    ).rejects.toThrow(/蒙版/)

    const shortSelection = readyState([
      [1000, 500],
      [1000, 500],
      [1000, 500]
    ])
    shortSelection.groups[2] = { ...shortSelection.groups[2], selected: [0, 1] }
    await expect(
      buildGifFramesFromState({
        state: shortSelection,
        loadBitmap: async () => ({ width: 10, height: 10 }) as unknown as CanvasImageSource
      })
    ).rejects.toThrow(/3 张/)
  })

  it('renders 3 composite frames on the common canvas and releases bitmaps', async () => {
    const state = readyState([
      [1000, 500],
      [2000, 1000],
      [1500, 750]
    ])
    state.gif = { ...state.gif, outputLongEdge: 1440 }
    const taglines = [
      '原木风客厅实拍图\n这款沙发坐着太舒服',
      '卧室暖光氛围感拉满\n面料柔软亲肤又耐看',
      '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
    ]
    state.prompts = taglines.map((tagline, i) => ({
      id: `pr${i}`,
      index: i as 0 | 1 | 2,
      scene: 's',
      person: 'p',
      text: `提示词${i + 1}`,
      tagline
    }))
    const customTextMask = { x: 0.1, y: 0.05, width: 0.8, height: 0.18, radius: 0.3 }
    state.templates[1] = { ...state.templates[1], textMask: customTextMask }
    const loaded: Array<{ url: string; closed: boolean }> = []
    const rendered: Array<{
      template: unknown
      slotCount: number
      output: { width: number; height: number }
      masks: number
      tagline?: string
      textMask?: { x: number; y: number; width: number; height: number; radius: number }
    }> = []

    const result = await buildGifFramesFromState(
      {
        state,
        loadBitmap: async (url) => {
          const entry = { url, closed: false }
          loaded.push(entry)
          return {
            width: 1,
            height: 1,
            url,
            close: () => {
              entry.closed = true
            }
          } as unknown as CanvasImageSource
        }
      },
      {
        mediaUrl: (projectId, rel) => `media://${projectId}/${rel}`,
        renderFrame: async (frame) => {
          rendered.push({
            template: frame.templateImage,
            slotCount: frame.slotImages.length,
            output: frame.outputSize,
            masks: frame.masks.length,
            tagline: frame.tagline,
            textMask: frame.textMask
          })
          return new Blob([`frame-${rendered.length}`], { type: 'image/png' })
        }
      }
    )

    expect(result.width).toBe(1440)
    expect(result.height).toBe(720)
    expect(result.frames).toHaveLength(3)
    expect(rendered).toHaveLength(3)
    for (const r of rendered) {
      expect(r.slotCount).toBe(3)
      expect(r.output).toEqual({ width: 1440, height: 720 })
      expect(r.masks).toBe(3)
    }
    // 每帧渲染各自提示词对应的推荐语（3 条互不相同）
    expect(rendered.map((r) => r.tagline)).toEqual(taglines)
    // 每帧使用各自模板的文字蒙版；未保存过文字蒙版的模板使用默认位置
    expect(rendered[1].textMask).toEqual(customTextMask)
    expect(rendered[0].textMask).toEqual(createDefaultTextMask())
    expect(rendered[2].textMask).toEqual(createDefaultTextMask())
    // 每帧的模板底图是对应模板的位图
    expect(rendered.map((r) => (r.template as { url: string }).url)).toEqual([
      'media://p1/assets/tpl0.png',
      'media://p1/assets/tpl1.png',
      'media://p1/assets/tpl2.png'
    ])
    // 位图加载后都已关闭
    expect(loaded.length).toBeGreaterThanOrEqual(12)
    expect(loaded.every((l) => l.closed)).toBe(true)
  })
})

describe('saveGifToProject', () => {
  it('saves GIF bytes to exports with a timestamped .gif name', async () => {
    const calls: Array<{
      projectId: string
      bytes: Uint8Array
      ext: string
      dest: string
      name?: string
    }> = []
    const bridge = {
      assets: {
        saveBytes: async (
          projectId: string,
          bytes: Uint8Array,
          ext: string,
          dest: string,
          name?: string
        ) => {
          calls.push({ projectId, bytes, ext, dest, name })
          return {
            id: 'gif-1',
            path: `exports/${name}`,
            name: name ?? 'x.gif',
            mimeType: 'image/gif',
            width: 1440,
            height: 720,
            bytes: bytes.length
          }
        }
      }
    } as unknown as WorkbenchApi
    const bytes = new Uint8Array([1, 2, 3])
    const asset = await saveGifToProject(
      { projectId: 'p1', bytes, width: 1440, height: 720, frameDurationMs: 2000 },
      { bridge, now: () => new Date(2026, 11, 26, 9, 5, 7) }
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].ext).toBe('gif')
    expect(calls[0].dest).toBe('exports')
    expect(calls[0].projectId).toBe('p1')
    expect(calls[0].name).toMatch(/^gif-\d{8}-\d{6}\.gif$/)
    expect(calls[0].name?.endsWith('.gif')).toBe(true)
    expect(asset.path).toBe(`exports/${calls[0].name}`)
    expect(asset.mimeType).toBe('image/gif')
  })
})
