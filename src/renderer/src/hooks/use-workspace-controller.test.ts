import { describe, expect, it } from 'vitest'
import {
  createDefaultProjectState,
  SELECTION_LIMIT_ERROR,
  type MediaAsset,
  type ProjectState,
  type PublicProviderConfig
} from '@shared/contracts'
import type {
  GenerateImageRequest,
  GeneratePromptsResult,
  TaskUpdate,
  WorkbenchApi
} from '@shared/ipc-contract'
import { createDefaultMasks } from '@shared/geometry'
import { createProjectStore } from '../stores/project-store'
import {
  createControllerHandle,
  createWorkspaceController,
  type WorkspaceController
} from './use-workspace-controller'

function asset(id: string, path = `assets/${id}.png`): MediaAsset {
  return { id, path, name: `${id}.png`, mimeType: 'image/png', width: 100, height: 100, bytes: 10 }
}

function projectWithPrompts(id = 'p1'): ProjectState {
  const s = createDefaultProjectState('工作流', id, '2026-01-01T00:00:00.000Z')
  s.settings = { textProviderId: 'text-1', imageProviderId: 'img-1' }
  s.productRefs = [{ ...asset('ref1'), order: 1, path: 'assets/ref1.png' }]
  s.prompts = [
    {
      id: 'pr0',
      index: 0,
      scene: '客厅',
      person: '女性',
      text: '提示词一',
      tagline: '原木风客厅实拍图\n这款沙发坐着太舒服'
    },
    {
      id: 'pr1',
      index: 1,
      scene: '卧室',
      person: '男性',
      text: '提示词二',
      tagline: '卧室暖光氛围感拉满\n面料柔软亲肤又耐看'
    },
    {
      id: 'pr2',
      index: 2,
      scene: '阳台',
      person: '老人',
      text: '提示词三',
      tagline: '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
    }
  ]
  return s
}

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Deferred<T> = { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type ProviderDefaults = {
  defaultTextProviderId?: string
  defaultImageProviderId?: string
  providers?: PublicProviderConfig[]
}

function setup(initial?: ProjectState, initialDefaults?: ProviderDefaults) {
  let defaults: ProviderDefaults = initialDefaults ?? {}
  const state = initial ?? projectWithPrompts()
  const projects = new Map<string, ProjectState>([[state.id, structuredClone(state)]])
  const saves: Array<{ id: string; state: ProjectState }> = []
  const imageCalls: GenerateImageRequest[] = []
  const promptCalls: Array<{
    projectId: string
    providerId: string
    taskId?: string
    regenerateIndex?: 0 | 1 | 2
    existingPrompts?: Array<{ scene: string; person: string; prompt: string }>
  }> = []
  const cancelled: string[] = []
  let generateImageImpl: (req: GenerateImageRequest) => Promise<MediaAsset> = async (req) =>
    asset(`result-${req.taskId}`, `assets/result-${req.taskId}.png`)
  let generatePromptsImpl: (req: {
    projectId: string
    providerId: string
    regenerateIndex?: 0 | 1 | 2
    existingPrompts?: Array<{ scene: string; person: string; prompt: string }>
  }) => Promise<GeneratePromptsResult> = async () => [
    {
      scene: '新场景1',
      person: '新人物1',
      prompt: '新提示词1',
      tagline: '新推荐语一呀\n新推荐语二呀'
    },
    {
      scene: '新场景2',
      person: '新人物2',
      prompt: '新提示词2',
      tagline: '新推荐语三呀\n新推荐语四呀'
    },
    {
      scene: '新场景3',
      person: '新人物3',
      prompt: '新提示词3',
      tagline: '新推荐语五呀\n新推荐语六呀'
    }
  ]
  let splitImpl: (input: {
    projectId: string
    result: MediaAsset
  }) => Promise<Array<{ index: 0 | 1 | 2 | 3; media: MediaAsset }>> = async ({ result }) =>
    [0, 1, 2, 3].map((n) => ({ index: n as 0 | 1 | 2 | 3, media: asset(`${result.id}-tile${n}`) }))
  const gifProgress: Array<{ done: number; total: number } | null> = []
  let renderGifFramesImpl = async (_input: { state: ProjectState }) => ({
    width: 100,
    height: 50,
    frames: [new Blob(['a']), new Blob(['b']), new Blob(['c'])]
  })
  let blobsToRgbaImpl = async (_blobs: Blob[], _w: number, _h: number) => [
    new Uint8Array(4),
    new Uint8Array(4),
    new Uint8Array(4)
  ]
  let encodeGifBytesImpl = async (_input: {
    width: number
    height: number
    delayMs: number
    frames: Uint8Array[]
    signal?: AbortSignal
  }): Promise<Uint8Array> => new Uint8Array([0x47, 0x49, 0x46, 0x38])
  let saveGifImpl = async (input: {
    projectId: string
    bytes: Uint8Array
    width: number
    height: number
    frameDurationMs: number
  }): Promise<MediaAsset> => ({
    id: 'gif-1',
    path: 'exports/gif-1.gif',
    name: 'gif-1.gif',
    mimeType: 'image/gif',
    width: input.width,
    height: input.height,
    bytes: input.bytes.length
  })
  const listeners = new Set<(u: TaskUpdate) => void>()
  const emit = (u: TaskUpdate): void => listeners.forEach((l) => l(u))

  const bridge = {
    projects: {
      list: async () =>
        [...projects.values()].map((p) => ({
          id: p.id,
          name: p.name,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt
        })),
      create: async () => state,
      open: async (id: string) => structuredClone(projects.get(id)!),
      saveState: async (id: string, s: ProjectState) => {
        saves.push({ id, state: structuredClone(s) })
        projects.set(id, structuredClone(s))
      },
      rename: async (id: string, name: string) => ({ ...projects.get(id)!, name }),
      delete: async (id: string) => {
        projects.delete(id)
      }
    },
    providers: {
      generatePrompts: async (req: {
        projectId: string
        providerId: string
        taskId?: string
        regenerateIndex?: 0 | 1 | 2
        existingPrompts?: Array<{ scene: string; person: string; prompt: string }>
      }) => {
        promptCalls.push(req)
        return generatePromptsImpl(req)
      },
      generateImage: async (req: GenerateImageRequest) => {
        imageCalls.push(req)
        return generateImageImpl(req)
      },
      cancelTask: async (taskId: string) => {
        cancelled.push(taskId)
        return true
      }
    }
  } as unknown as WorkbenchApi

  const store = createProjectStore(bridge, { debounceMs: 10_000 })
  let seq = 0
  const controller = createWorkspaceController({
    bridge,
    store,
    splitTiles: (input) => splitImpl(input),
    makeTaskId: (prefix) => `${prefix}-${++seq}`,
    subscribeTaskUpdates: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    renderGifFrames: (input) => renderGifFramesImpl(input),
    blobsToRgba: (blobs, w, h) => blobsToRgbaImpl(blobs, w, h),
    encodeGifBytes: (input) => encodeGifBytesImpl(input),
    saveGif: (input) => saveGifImpl(input as never),
    onGifProgress: (p) => gifProgress.push(p),
    getDefaults: () => defaults
  })

  return {
    store,
    controller,
    setDefaults(next: ProviderDefaults) {
      defaults = next
    },
    projects,
    saves,
    imageCalls,
    promptCalls,
    cancelled,
    emit,
    setGenerateImage(impl: typeof generateImageImpl) {
      generateImageImpl = impl
    },
    setGeneratePrompts(impl: typeof generatePromptsImpl) {
      generatePromptsImpl = impl
    },
    setSplit(impl: typeof splitImpl) {
      splitImpl = impl
    },
    gifProgress,
    setRenderGifFrames(impl: typeof renderGifFramesImpl) {
      renderGifFramesImpl = impl
    },
    setBlobsToRgba(impl: typeof blobsToRgbaImpl) {
      blobsToRgbaImpl = impl
    },
    setEncodeGifBytes(impl: typeof encodeGifBytesImpl) {
      encodeGifBytesImpl = impl
    },
    setSaveGif(impl: typeof saveGifImpl) {
      saveGifImpl = impl
    }
  }
}

async function openProject(store: ReturnType<typeof setup>['store'], id = 'p1'): Promise<void> {
  await store.getState().openProject(id)
}

describe('workspace controller: generate prompts', () => {
  it('writes 3 prompt drafts on success and clears promptRun', async () => {
    const t = setup()
    await openProject(t.store)
    await t.controller.generatePrompts()
    const p = t.store.getState().currentProject!
    expect(p.prompts.map((x) => x.text)).toEqual(['新提示词1', '新提示词2', '新提示词3'])
    expect(p.prompts.map((x) => x.index)).toEqual([0, 1, 2])
    // 3 份提示词各带 1 条互不相同的推荐语
    expect(p.prompts.map((x) => x.tagline)).toEqual([
      '新推荐语一呀\n新推荐语二呀',
      '新推荐语三呀\n新推荐语四呀',
      '新推荐语五呀\n新推荐语六呀'
    ])
    expect(p.promptRun).toEqual({ status: 'idle' })
    expect(t.promptCalls).toHaveLength(1)
    expect(t.promptCalls[0]).toMatchObject({ projectId: 'p1', providerId: 'text-1' })
    expect(t.promptCalls[0].taskId).toBeTruthy()
  })

  it('keeps old prompts, records failure, and never triggers image generation when parsing fails', async () => {
    const t = setup()
    await openProject(t.store)
    t.setGeneratePrompts(async () => {
      throw new Error(
        "Error invoking remote method 'providers:generatePrompts': Error: 提示词生成结果格式无效：必须恰好返回 3 份提示词"
      )
    })
    await t.controller.generatePrompts()
    const p = t.store.getState().currentProject!
    expect(p.prompts.map((x) => x.text)).toEqual(['提示词一', '提示词二', '提示词三'])
    expect(p.promptRun.status).toBe('failed')
    expect(p.promptRun.error).toBe('提示词生成结果格式无效：必须恰好返回 3 份提示词')
    expect(t.imageCalls).toHaveLength(0)
  })

  it('marks promptRun failed instead of sticking in generating when the bridge returns an unexpected shape', async () => {
    const t = setup()
    await openProject(t.store)
    // 模拟主进程仍为旧版本：返回的是顶层 tagline + prompts 对象而不是 PromptDraftInput[]
    t.setGeneratePrompts(
      async () =>
        ({
          tagline: '旧版推荐语第一行\n旧版推荐语第二行',
          prompts: [
            { scene: '客厅', person: '女性', prompt: '旧提示词1' },
            { scene: '卧室', person: '男性', prompt: '旧提示词2' },
            { scene: '阳台', person: '老人', prompt: '旧提示词3' }
          ]
        }) as unknown as GeneratePromptsResult
    )
    await t.controller.generatePrompts()
    const p = t.store.getState().currentProject!
    expect(p.promptRun.status).toBe('failed')
    expect(p.promptRun.error).toMatch(/提示词生成结果格式无效/)
    // 原有提示词保持不变
    expect(p.prompts.map((x) => x.text)).toEqual(['提示词一', '提示词二', '提示词三'])
  })

  it('fails without calling the provider when no text provider or no product reference exists', async () => {
    const empty = projectWithPrompts()
    empty.settings = {}
    empty.productRefs = []
    const t = setup(empty)
    await openProject(t.store)
    await t.controller.generatePrompts()
    expect(t.promptCalls).toHaveLength(0)
    expect(t.store.getState().currentProject!.promptRun.status).toBe('failed')

    const t2 = setup({ ...projectWithPrompts(), productRefs: [] })
    await openProject(t2.store)
    await t2.controller.generatePrompts()
    expect(t2.promptCalls).toHaveLength(0)
    expect(t2.store.getState().currentProject!.promptRun.error).toMatch(/商品参考图/)
  })

  it('cancelPrompts marks the run failed as cancelled and cancels the task', async () => {
    const t = setup()
    await openProject(t.store)
    const d = deferred<GeneratePromptsResult>()
    t.setGeneratePrompts(() => d.promise)
    const pending = t.controller.generatePrompts()
    await tick()
    expect(t.store.getState().currentProject!.promptRun.status).toBe('generating')
    await t.controller.cancelPrompts()
    d.reject(new Error('cancelled'))
    await pending
    expect(t.cancelled).toHaveLength(1)
    const p = t.store.getState().currentProject!
    expect(p.promptRun).toEqual({ status: 'failed', error: '已取消' })
    expect(p.prompts.map((x) => x.text)).toEqual(['提示词一', '提示词二', '提示词三'])
  })
})

describe('workspace controller: generate images', () => {
  it('starts all 3 image tasks concurrently before any of them resolves', async () => {
    const t = setup()
    await openProject(t.store)
    const pending: Array<Deferred<MediaAsset>> = []
    t.setGenerateImage(() => {
      const d = deferred<MediaAsset>()
      pending.push(d)
      return d.promise
    })
    const runPromise = t.controller.generateImages()
    await tick()
    expect(t.imageCalls).toHaveLength(3)
    expect(t.imageCalls.map((c) => c.prompt)).toEqual(['提示词一', '提示词二', '提示词三'])
    expect(t.imageCalls.every((c) => c.providerId === 'img-1')).toBe(true)
    expect(t.imageCalls.every((c) => c.referencePaths.join() === 'assets/ref1.png')).toBe(true)
    // 3 个任务都在进行中
    expect(t.store.getState().currentProject!.groups.map((g) => g.status)).toEqual([
      'generating',
      'generating',
      'generating'
    ])
    expect(new Set(t.imageCalls.map((c) => c.taskId)).size).toBe(3)

    pending.forEach((d, i) => d.resolve(asset(`res-${i}`)))
    await runPromise
    await tick(5)
    const p = t.store.getState().currentProject!
    expect(p.groups.map((g) => g.status)).toEqual(['ready', 'ready', 'ready'])
    for (const g of p.groups) {
      expect(g.tiles).toHaveLength(4)
      expect(g.selected).toEqual([0, 1, 2])
      expect(g.result?.id).toBe(`res-${g.index}`)
    }
  })

  it('validates prompts, product refs and image provider before calling the bridge', async () => {
    const noPrompts = projectWithPrompts()
    noPrompts.prompts = []
    const t = setup(noPrompts)
    await openProject(t.store)
    const r1 = await t.controller.generateImages()
    expect(r1.error).toMatch(/提示词/)
    expect(t.imageCalls).toHaveLength(0)

    const noRefs = { ...projectWithPrompts(), productRefs: [] }
    t.store.getState().updateState(() => noRefs)
    const r2 = await t.controller.generateImages()
    expect(r2.error).toMatch(/商品参考图/)
    expect(t.imageCalls).toHaveLength(0)

    const noProvider = projectWithPrompts()
    noProvider.settings = { textProviderId: 'text-1' }
    const t3 = setup(noProvider)
    await openProject(t3.store)
    const r3 = await t3.controller.generateImages()
    expect(r3.error).toMatch(/图片模型/)
    expect(t3.imageCalls).toHaveLength(0)
  })

  it('keeps the other two groups when one fails, and retryGroup only resubmits the failed group', async () => {
    const t = setup()
    await openProject(t.store)
    t.setGenerateImage(async (req) => {
      if (req.prompt === '提示词二') throw new Error('HTTP 500 服务异常')
      return asset(`ok-${req.taskId}`)
    })
    await t.controller.generateImages()
    let p = t.store.getState().currentProject!
    expect(p.groups.map((g) => g.status)).toEqual(['ready', 'failed', 'ready'])
    expect(p.groups[1].error).toContain('HTTP 500')
    expect(p.groups[0].tiles).toHaveLength(4)
    expect(p.groups[2].tiles).toHaveLength(4)
    expect(t.imageCalls).toHaveLength(3)

    t.setGenerateImage(async (req) => asset(`ok2-${req.taskId}`))
    const res = await t.controller.retryGroup(1)
    expect(res.error).toBeUndefined()
    expect(t.imageCalls).toHaveLength(4)
    expect(t.imageCalls[3].prompt).toBe('提示词二')
    p = t.store.getState().currentProject!
    expect(p.groups.map((g) => g.status)).toEqual(['ready', 'ready', 'ready'])
    expect(p.groups[1].result?.id).toMatch(/^ok2-/)

    t.setGenerateImage(async (req) => asset(`ok3-${req.taskId}`))
    await t.controller.retryGroup(0)
    expect(t.imageCalls).toHaveLength(5)
    expect(t.imageCalls[4].prompt).toBe('提示词一')
  })

  it('marks a group failed on split error, keeps the result, and retrySplit recovers', async () => {
    const t = setup()
    await openProject(t.store)
    let failSplitFor: string | null = null
    t.setSplit(async ({ result }) => {
      if (result.id === failSplitFor) throw new Error('切图失败')
      return [0, 1, 2, 3].map((n) => ({
        index: n as 0 | 1 | 2 | 3,
        media: asset(`${result.id}-t${n}`)
      }))
    })
    failSplitFor = 'r-1'
    t.setGenerateImage(async () => asset(`r-${t.imageCalls.length}`))
    await t.controller.generateImages()
    let p = t.store.getState().currentProject!
    expect(p.groups[0].status).toBe('failed')
    expect(p.groups[0].error).toMatch(/切图失败/)
    expect(p.groups[0].result).toBeTruthy()
    expect(p.groups[1].status).toBe('ready')

    failSplitFor = null
    await t.controller.retrySplit(0)
    p = t.store.getState().currentProject!
    expect(p.groups[0].status).toBe('ready')
    expect(p.groups[0].tiles).toHaveLength(4)
    expect(p.groups[0].selected).toEqual([0, 1, 2])
  })

  it('cancelImages cancels running tasks and marks generating groups failed with 已取消', async () => {
    const t = setup()
    await openProject(t.store)
    const pendings: Array<Deferred<MediaAsset>> = []
    t.setGenerateImage(() => {
      const d = deferred<MediaAsset>()
      pendings.push(d)
      return d.promise
    })
    const running = t.controller.generateImages()
    await tick()
    await t.controller.cancelImages()
    expect(t.cancelled).toHaveLength(3)
    let p = t.store.getState().currentProject!
    expect(p.groups.map((g) => g.status)).toEqual(['failed', 'failed', 'failed'])
    expect(p.groups.every((g) => g.error === '已取消')).toBe(true)
    // 晚到的结果不覆盖已取消状态
    pendings.forEach((d, i) => d.resolve(asset(`late-${i}`)))
    await running
    await tick(5)
    p = t.store.getState().currentProject!
    expect(p.groups.map((g) => g.status)).toEqual(['failed', 'failed', 'failed'])
  })

  it('does not write late results after switching/closing the project', async () => {
    const t = setup()
    await openProject(t.store)
    const pendings: Array<Deferred<MediaAsset>> = []
    t.setGenerateImage(() => {
      const d = deferred<MediaAsset>()
      pendings.push(d)
      return d.promise
    })
    const running = t.controller.generateImages()
    await tick()
    await t.store.getState().closeProject()
    const savesBefore = t.saves.length
    pendings.forEach((d, i) => d.resolve(asset(`late-${i}`)))
    await running
    await tick(10)
    expect(t.store.getState().currentProject).toBeNull()
    expect(t.saves.length).toBe(savesBefore)
    expect(t.projects.get('p1')?.groups.every((g) => g.status === 'generating')).toBe(true)
  })
})

describe('workspace controller: tile selection & gif invalidation', () => {
  async function readyController() {
    const t = setup()
    await openProject(t.store)
    t.setGenerateImage(async () => asset(`r-${t.imageCalls.length}`))
    await t.controller.generateImages()
    return t
  }

  it('toggles tiles, rejects a 4th selection, moves slots and marks gif stale', async () => {
    const t = await readyController()
    // 制造一个已有 GIF 文件的状态
    t.store.getState().updateState((p) => ({
      ...p,
      gif: { ...p.gif, status: 'ready', file: asset('gif', 'exports/a.gif'), stale: false }
    }))

    // 取消选中的第 2 张（index 1）→ 剩 2 张
    expect(t.controller.toggleTile(0, 1)).toEqual({ ok: true })
    expect(t.store.getState().currentProject!.groups[0].selected).toEqual([0, 2])
    expect(t.store.getState().currentProject!.gif.stale).toBe(true)

    // 选第 4 张（index 3）→ 满 3 张
    expect(t.controller.toggleTile(0, 3)).toEqual({ ok: true })
    expect(t.store.getState().currentProject!.groups[0].selected).toEqual([0, 2, 3])

    // 再选第 4 张（index 1）→ 被拒绝并提示
    const res = t.controller.toggleTile(0, 1)
    expect(res.ok).toBe(false)
    expect(res.error).toBe(SELECTION_LIMIT_ERROR)
    expect(t.store.getState().currentProject!.groups[0].selected).toEqual([0, 2, 3])

    // 移动槽位顺序
    t.controller.moveTile(0, 2, 0)
    expect(t.store.getState().currentProject!.groups[0].selected).toEqual([3, 0, 2])
    // 其他组不受影响
    expect(t.store.getState().currentProject!.groups[1].selected).toEqual([0, 1, 2])
  })

  it('does not mark gif stale when there is no gif file', async () => {
    const t = await readyController()
    t.controller.toggleTile(0, 1)
    expect(t.store.getState().currentProject!.gif.stale).toBe(false)
  })

  it('dispose stops writing late results and cancels in-flight tasks', async () => {
    const t = setup()
    await openProject(t.store)
    const pendings: Array<Deferred<MediaAsset>> = []
    t.setGenerateImage(() => {
      const d = deferred<MediaAsset>()
      pendings.push(d)
      return d.promise
    })
    const running = t.controller.generateImages()
    await tick()
    t.controller.dispose()
    expect(t.cancelled).toHaveLength(3)
    pendings.forEach((d, i) => d.resolve(asset(`late-${i}`)))
    await running
    await tick(5)
    expect(t.store.getState().currentProject!.groups.every((g) => g.status === 'generating')).toBe(
      true
    )
  })

  it('uses the task update event as a fallback failure when the group is still generating', async () => {
    const t = setup()
    await openProject(t.store)
    const pendings: Array<Deferred<MediaAsset>> = []
    t.setGenerateImage(() => {
      const d = deferred<MediaAsset>()
      pendings.push(d)
      return d.promise
    })
    const running = t.controller.generateImages()
    await tick()
    const group = t.store.getState().currentProject!.groups[0]
    t.emit({ taskId: group.taskId!, status: 'error', error: '上游断开' })
    let p = t.store.getState().currentProject!
    expect(p.groups[0].status).toBe('failed')
    expect(p.groups[0].error).toBe('上游断开')
    // 其余组不受影响
    expect(p.groups[1].status).toBe('generating')
    // 收尾
    pendings.forEach((d, i) => d.reject(new Error(`late-error-${i}`)))
    await running
    await tick(5)
    p = t.store.getState().currentProject!
    // 已失败的组 0 不被迟到错误覆盖
    expect(p.groups[0].error).toBe('上游断开')
  })
})

function composableState(id = 'p1'): ProjectState {
  const s = projectWithPrompts(id)
  const masks = createDefaultMasks().map((m) => ({ ...m }))
  s.templates = s.templates.map((t, i) => ({
    ...t,
    media: asset(`tpl${i}`),
    masks: masks.map((m) => ({ ...m })),
    masksConfigured: true
  })) as ProjectState['templates']
  s.gif = { ...s.gif, outputLongEdge: 1440, frameDurationMs: 1000 }
  s.groups = s.groups.map((g, i) => ({
    ...g,
    status: 'ready' as const,
    result: asset(`r-${i}`),
    tiles: [0, 1, 2, 3].map((n) => ({
      index: n as 0 | 1 | 2 | 3,
      media: asset(`${id}-g${i}-t${n}`)
    })),
    selected: [0, 1, 2]
  })) as ProjectState['groups']
  return s
}

describe('workspace controller: slot transforms & gif settings', () => {
  it('updateSlotTransform writes the transform, clamps scale, and marks an existing gif stale', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    t.store.getState().updateState((p) => ({
      ...p,
      gif: { ...p.gif, status: 'ready', file: asset('gif', 'exports/a.gif'), stale: false }
    }))
    t.controller.updateSlotTransform(0, 1, { offsetX: 0.2, offsetY: -0.1, scale: 2.5 })
    let p = t.store.getState().currentProject!
    expect(p.groups[0].transforms[1]).toEqual({ offsetX: 0.2, offsetY: -0.1, scale: 2.5 })
    expect(p.groups[0].transforms[0]).toEqual({ offsetX: 0, offsetY: 0, scale: 1 })
    expect(p.groups[1].transforms[1]).toEqual({ offsetX: 0, offsetY: 0, scale: 1 })
    expect(p.gif.stale).toBe(true)

    t.controller.updateSlotTransform(0, 1, { offsetX: 0, offsetY: 0, scale: 9 })
    p = t.store.getState().currentProject!
    expect(p.groups[0].transforms[1].scale).toBe(4)
    t.controller.updateSlotTransform(0, 1, { offsetX: 0, offsetY: 0, scale: 0.1 })
    expect(t.store.getState().currentProject!.groups[0].transforms[1].scale).toBe(1)
  })

  it('setGifFrameDuration / setGifOutputLongEdge update settings, ignore invalid values, and invalidate gif', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    t.store.getState().updateState((p) => ({
      ...p,
      gif: { ...p.gif, status: 'ready', file: asset('gif', 'exports/a.gif'), stale: false }
    }))
    t.controller.setGifFrameDuration(3000)
    let p = t.store.getState().currentProject!
    expect(p.gif.frameDurationMs).toBe(3000)
    expect(p.gif.stale).toBe(true)

    // 重置 stale 后测试输出长边
    t.store.getState().updateState((s) => ({ ...s, gif: { ...s.gif, stale: false } }))
    t.controller.setGifOutputLongEdge(1600)
    p = t.store.getState().currentProject!
    expect(p.gif.outputLongEdge).toBe(1600)
    expect(p.gif.stale).toBe(true)

    // 非法值被忽略
    t.controller.setGifFrameDuration(1500 as never)
    t.controller.setGifOutputLongEdge(999 as never)
    p = t.store.getState().currentProject!
    expect(p.gif.frameDurationMs).toBe(3000)
    expect(p.gif.outputLongEdge).toBe(1600)
  })
})

describe('workspace controller: encodeGif / cancelGif', () => {
  it('encodes frames, saves the gif and sets ready state with output metadata', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    const order: string[] = []
    t.setRenderGifFrames(async (input) => {
      order.push(`render:${input.state.gif.outputLongEdge}`)
      return {
        width: 1440,
        height: 720,
        frames: [new Blob(['1']), new Blob(['2']), new Blob(['3'])]
      }
    })
    t.setBlobsToRgba(async () => {
      order.push('rgba')
      return [new Uint8Array(4), new Uint8Array(4), new Uint8Array(4)]
    })
    t.setEncodeGifBytes(async (input) => {
      order.push(`encode:${input.width}x${input.height}:${input.delayMs}:${input.frames.length}`)
      return new Uint8Array([0x47, 0x49, 0x46])
    })

    await t.controller.encodeGif()
    const p = t.store.getState().currentProject!
    expect(order).toEqual(['render:1440', 'rgba', 'encode:1440x720:1000:3'])
    expect(p.gif).toMatchObject({
      status: 'ready',
      width: 1440,
      height: 720,
      bytes: 3,
      frameDurationMs: 1000,
      outputLongEdge: 1440,
      stale: false
    })
    expect(p.gif.file?.path).toBe('exports/gif-1.gif')
    expect(p.gif.error).toBeUndefined()
    expect(t.gifProgress).toContainEqual({ done: 0, total: 3 })
    expect(t.gifProgress[t.gifProgress.length - 1]).toBeNull()
  })

  it('fails with a readable error when encoding fails and keeps compositor state', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    t.setEncodeGifBytes(async () => {
      throw new Error('GIF 编码线程异常')
    })
    await t.controller.encodeGif()
    const p = t.store.getState().currentProject!
    expect(p.gif.status).toBe('failed')
    expect(p.gif.error).toBe('GIF 编码线程异常')
    expect(p.groups.every((g) => g.status === 'ready')).toBe(true)
  })

  it('fails without rendering when preconditions are not met (e.g. aspect mismatch)', async () => {
    const state = composableState()
    state.templates[1] = {
      ...state.templates[1],
      media: { ...state.templates[1].media!, width: 100, height: 300 }
    }
    const t = setup(state)
    await openProject(t.store)
    t.setRenderGifFrames(async () => {
      throw new Error('模板宽高比不一致')
    })
    await t.controller.encodeGif()
    const p = t.store.getState().currentProject!
    expect(p.gif.status).toBe('failed')
    expect(p.gif.error).toBeTruthy()
  })

  it('cancelGif aborts encoding, marks failed 已取消, and ignores late results', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    let release!: (v: Uint8Array) => void
    let aborted = false
    t.setEncodeGifBytes(
      (input) =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
          input.signal?.addEventListener('abort', () => {
            aborted = true
          })
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    expect(t.store.getState().currentProject!.gif.status).toBe('encoding')
    await t.controller.cancelGif()
    expect(aborted).toBe(true)
    expect(t.store.getState().currentProject!.gif).toMatchObject({
      status: 'failed',
      error: '已取消'
    })
    release(new Uint8Array([1, 2, 3]))
    await running
    await tick(5)
    expect(t.store.getState().currentProject!.gif.status).toBe('failed')
    expect(t.store.getState().currentProject!.gif.file).toBeUndefined()
  })

  it('does not write gif results after switching project while encoding', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    let release!: (v: Uint8Array) => void
    t.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    await t.store.getState().closeProject()
    release(new Uint8Array([1, 2, 3]))
    await running
    await tick(5)
    expect(t.store.getState().currentProject).toBeNull()
    expect(t.projects.get('p1')?.gif.status).not.toBe('ready')
  })
})

describe('workspace controller: provider resolution', () => {
  const textA: PublicProviderConfig = {
    id: 'text-a',
    kind: 'text',
    protocol: 'openai-chat',
    name: '文本 A',
    baseUrl: 'https://a.example/v1',
    model: 'm',
    supportsImages: false,
    hasApiKey: true
  }
  const textB: PublicProviderConfig = { ...textA, id: 'text-b', name: '文本 B' }
  const imageA: PublicProviderConfig = {
    id: 'img-a',
    kind: 'image',
    protocol: 'openai-images',
    name: '图片 A',
    baseUrl: 'https://a.example/v1',
    model: 'm',
    defaultSize: '1024x1024',
    hasApiKey: true
  }
  const imageB: PublicProviderConfig = { ...imageA, id: 'img-b', name: '图片 B' }

  function withoutProjectProviders(): ProjectState {
    const s = projectWithPrompts()
    s.settings = {}
    return s
  }

  it('generates prompts with the first text provider when no project setting or default is configured', async () => {
    const t = setup(withoutProjectProviders(), { providers: [imageA, textA, textB] })
    await openProject(t.store)
    await t.controller.generatePrompts()
    expect(t.promptCalls).toHaveLength(1)
    expect(t.promptCalls[0].providerId).toBe('text-a')
    expect(t.store.getState().currentProject!.promptRun).toEqual({ status: 'idle' })
  })

  it('generates images with the first image provider when no project setting or default is configured', async () => {
    const t = setup(withoutProjectProviders(), { providers: [textA, imageA, imageB] })
    await openProject(t.store)
    const res = await t.controller.generateImages()
    expect(res).toEqual({})
    expect(t.imageCalls.map((c) => c.providerId)).toEqual(['img-a', 'img-a', 'img-a'])
    expect(t.store.getState().currentProject!.groups.every((g) => g.status === 'ready')).toBe(true)
  })

  it('ignores project settings that reference deleted providers', async () => {
    const s = projectWithPrompts()
    s.settings = { textProviderId: 'deleted-text', imageProviderId: 'deleted-image' }
    const t = setup(s, { providers: [textA, imageA] })
    await openProject(t.store)
    await t.controller.generatePrompts()
    await t.controller.generateImages()
    expect(t.promptCalls[0].providerId).toBe('text-a')
    expect(t.imageCalls.map((c) => c.providerId)).toEqual(['img-a', 'img-a', 'img-a'])
  })

  it('prefers an explicit project setting, then the default, then the first provider', async () => {
    const s = projectWithPrompts()
    s.settings = { textProviderId: 'deleted-text' }
    const t = setup(s, { defaultTextProviderId: 'text-b', providers: [textA, textB] })
    await openProject(t.store)
    await t.controller.generatePrompts()
    expect(t.promptCalls[0].providerId).toBe('text-b')
    t.store
      .getState()
      .updateState((p) => ({ ...p, settings: { ...p.settings, textProviderId: 'text-a' } }))
    await t.controller.generatePrompts()
    expect(t.promptCalls[1].providerId).toBe('text-a')
  })
})

describe('workspace controller: gif stale flag while encoding', () => {
  function withExistingGif(state: ProjectState, stale: boolean): ProjectState {
    state.gif = { ...state.gif, status: 'ready', file: asset('old-gif', 'exports/old.gif'), stale }
    return state
  }

  it('marks the new gif stale when content changes while encoding', async () => {
    const t = setup(withExistingGif(composableState(), false))
    await openProject(t.store)
    let release!: (v: Uint8Array) => void
    t.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    expect(t.store.getState().currentProject!.gif.status).toBe('encoding')
    // 编码进行中修改了选图内容
    expect(t.controller.toggleTile(0, 0)).toEqual({ ok: true })
    expect(t.store.getState().currentProject!.gif.stale).toBe(true)

    release(new Uint8Array([0x47, 0x49, 0x46]))
    await running
    const gif = t.store.getState().currentProject!.gif
    expect(gif.status).toBe('ready')
    expect(gif.file?.path).toBe('exports/gif-1.gif')
    expect(gif.stale).toBe(true)
  })

  it('marks the new gif stale when content changes while the first encode (no previous file) is running', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    expect(t.store.getState().currentProject!.gif.file).toBeUndefined()
    let release!: (v: Uint8Array) => void
    t.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    expect(t.controller.toggleTile(1, 2)).toEqual({ ok: true })
    release(new Uint8Array([0x47, 0x49, 0x46]))
    await running
    const gif = t.store.getState().currentProject!.gif
    expect(gif.status).toBe('ready')
    expect(gif.stale).toBe(true)
  })

  it('keeps the stale flag when re-encoding an outdated gif fails', async () => {
    const t = setup(withExistingGif(composableState(), true))
    await openProject(t.store)
    t.setEncodeGifBytes(async () => {
      throw new Error('编码失败')
    })
    await t.controller.encodeGif()
    const gif = t.store.getState().currentProject!.gif
    expect(gif.status).toBe('failed')
    expect(gif.error).toBe('编码失败')
    expect(gif.file?.path).toBe('exports/old.gif')
    expect(gif.stale).toBe(true)
  })

  it('keeps the stale flag when re-encoding an outdated gif is cancelled', async () => {
    const t = setup(withExistingGif(composableState(), true))
    await openProject(t.store)
    let release!: (v: Uint8Array) => void
    t.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    await t.controller.cancelGif()
    release(new Uint8Array([0x47, 0x49, 0x46]))
    await running
    await tick(5)
    const gif = t.store.getState().currentProject!.gif
    expect(gif.status).toBe('failed')
    expect(gif.error).toBe('已取消')
    expect(gif.stale).toBe(true)
  })

  it('clears the stale flag after successfully re-encoding an outdated gif', async () => {
    const t = setup(withExistingGif(composableState(), true))
    await openProject(t.store)
    await t.controller.encodeGif()
    const gif = t.store.getState().currentProject!.gif
    expect(gif.status).toBe('ready')
    expect(gif.file?.path).toBe('exports/gif-1.gif')
    expect(gif.stale).toBe(false)
  })
})

describe('workspace controller: per-prompt taglines', () => {
  it('updatePrompt stores a tagline on that prompt only and marks an existing gif stale; prompt text alone does not', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    t.store.getState().updateState((p) => ({
      ...p,
      gif: { ...p.gif, status: 'ready', file: asset('gif', 'exports/a.gif'), stale: false }
    }))
    // 只改提示词正文 / 场景 / 人物不影响画面，不标记过期
    t.controller.updatePrompt(1, { text: '新的提示词正文' })
    t.controller.updatePrompt(1, { scene: '新场景', person: '新人物' })
    let p = t.store.getState().currentProject!
    expect(p.prompts[1].text).toBe('新的提示词正文')
    expect(p.gif.stale).toBe(false)

    // 修改第 2 份提示词的推荐语 → 只改这一份，并让已有 GIF 过期
    t.controller.updatePrompt(1, { tagline: '春夏秋冬东南西北\n上下左右春夏秋冬' })
    p = t.store.getState().currentProject!
    expect(p.prompts.map((x) => x.tagline)).toEqual([
      '原木风客厅实拍图\n这款沙发坐着太舒服',
      '春夏秋冬东南西北\n上下左右春夏秋冬',
      '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
    ])
    expect(p.gif.stale).toBe(true)
  })

  it('marks the gif stale when a prompt tagline is edited while encoding', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    let release!: (v: Uint8Array) => void
    t.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    t.controller.updatePrompt(0, { tagline: '春夏秋冬东南西北\n上下左右春夏秋冬' })
    release(new Uint8Array([0x47, 0x49, 0x46]))
    await running
    const p = t.store.getState().currentProject!
    expect(p.gif.status).toBe('ready')
    expect(p.gif.stale).toBe(true)
  })

  it('marks the gif stale when only a template text mask differs from the encoded snapshot', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    let release!: (v: Uint8Array) => void
    t.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    // 编码期间文字蒙版被移动
    t.store.getState().updateState((p) => {
      const templates = [...p.templates] as ProjectState['templates']
      templates[0] = {
        ...templates[0],
        textMask: { x: 0.1, y: 0.6, width: 0.8, height: 0.2, radius: 0.2 }
      }
      return { ...p, templates }
    })
    release(new Uint8Array([0x47, 0x49, 0x46]))
    await running
    expect(t.store.getState().currentProject!.gif.stale).toBe(true)
  })

  it('generatePrompts writes 3 taglines with the prompts and invalidates an existing gif', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    t.store.getState().updateState((p) => ({
      ...p,
      gif: { ...p.gif, status: 'ready', file: asset('gif', 'exports/a.gif'), stale: false }
    }))
    await t.controller.generatePrompts()
    const p = t.store.getState().currentProject!
    expect(p.prompts.map((x) => x.tagline)).toEqual([
      '新推荐语一呀\n新推荐语二呀',
      '新推荐语三呀\n新推荐语四呀',
      '新推荐语五呀\n新推荐语六呀'
    ])
    expect(p.prompts.map((x) => x.text)).toEqual(['新提示词1', '新提示词2', '新提示词3'])
    expect(p.gif.stale).toBe(true)
  })
})

describe('createControllerHandle (React StrictMode lifecycle)', () => {
  it('keeps the returned controller working after mount → unmount → mount and disposes each instance once', () => {
    const log: string[] = []
    let seq = 0
    const handle = createControllerHandle(() => {
      const id = ++seq
      const own = {
        toggleTile: () => {
          log.push(`toggle:${id}`)
          return { ok: true }
        },
        dispose: () => {
          log.push(`dispose:${id}`)
        }
      }
      return new Proxy(own as unknown as WorkspaceController, {
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver)
          return () => {
            log.push(`${String(prop)}:${id}`)
            return undefined
          }
        }
      })
    })

    handle.mount()
    handle.unmount() // StrictMode 模拟卸载
    handle.mount() // StrictMode 再次挂载
    expect(handle.controller.toggleTile(0, 1)).toEqual({ ok: true })
    handle.unmount()

    expect(log).toEqual(['dispose:1', 'toggle:2', 'dispose:2'])
  })

  it('is a safe no-op before mount and after unmount', async () => {
    const log: string[] = []
    const handle = createControllerHandle(() => {
      log.push('create')
      return new Proxy({} as WorkspaceController, {
        get: (_target, prop) => () => {
          log.push(String(prop))
          return undefined
        }
      })
    })
    await expect(handle.controller.generatePrompts()).resolves.toBeUndefined()
    expect(handle.controller.toggleTile(0, 1)).toEqual({ ok: false })
    expect(log).toEqual([])
    handle.mount()
    handle.unmount()
    expect(log).toEqual(['create', 'dispose'])
  })
})

describe('workspace controller: gif auto-save, clear round & history', () => {
  async function withReadyGif() {
    const t = setup(composableState())
    await openProject(t.store)
    await t.controller.encodeGif()
    return t
  }

  it('auto-saves the finished gif to history as soon as encoding completes', async () => {
    const t = await withReadyGif()
    const p = t.store.getState().currentProject!
    expect(p.gifHistory).toHaveLength(1)
    expect(p.gifHistory[0]).toMatchObject({
      label: '',
      file: { id: 'gif-1', path: 'exports/gif-1.gif' },
      width: 100,
      height: 50,
      frameDurationMs: 1000,
      outputLongEdge: 1440
    })
    expect(p.gifHistory[0].id).toBeTruthy()
    expect(p.gifHistory[0].savedAt).toBeTruthy()
  })

  it('adds one history card per successful encode (newest first) and none for failed or cancelled encodes', async () => {
    const t = setup(composableState())
    await openProject(t.store)
    t.setEncodeGifBytes(async () => {
      throw new Error('编码失败')
    })
    await t.controller.encodeGif()
    expect(t.store.getState().currentProject!.gifHistory).toEqual([])

    let release!: (v: Uint8Array) => void
    t.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          release = resolve
        })
    )
    const running = t.controller.encodeGif()
    await tick(5)
    await t.controller.cancelGif()
    release(new Uint8Array([1, 2, 3]))
    await running
    await tick(5)
    expect(t.store.getState().currentProject!.gifHistory).toEqual([])

    t.setEncodeGifBytes(async () => new Uint8Array([0x47, 0x49, 0x46]))
    await t.controller.encodeGif()
    expect(t.store.getState().currentProject!.gifHistory.map((h) => h.file.id)).toEqual(['gif-1'])

    t.setSaveGif(async (input) => ({
      id: 'gif-2',
      path: 'exports/gif-2.gif',
      name: 'gif-2.gif',
      mimeType: 'image/gif',
      width: input.width,
      height: input.height,
      bytes: input.bytes.length
    }))
    await t.controller.encodeGif()
    const p = t.store.getState().currentProject!
    expect(p.gifHistory.map((h) => h.file.id)).toEqual(['gif-2', 'gif-1'])
    expect(p.gifHistory.map((h) => h.file.path)).toEqual(['exports/gif-2.gif', 'exports/gif-1.gif'])
  })

  it('clearRound resets the round, keeps templates/settings/history, and lets the next product reuse the template', async () => {
    const t = await withReadyGif()
    const before = t.store.getState().currentProject!
    expect(before.gifHistory).toHaveLength(1)
    expect(t.controller.clearRound()).toEqual({})
    let p = t.store.getState().currentProject!
    expect(p.productRefs).toEqual([])
    expect(p.prompts).toEqual([])
    expect(
      p.groups.every(
        (g) =>
          g.status === 'idle' &&
          g.tiles === undefined &&
          g.result === undefined &&
          g.selected.length === 0
      )
    ).toBe(true)
    expect(p.gif.status).toBe('idle')
    expect(p.gif.file).toBeUndefined()
    // 推荐语随提示词属于本轮商品内容，清空后一并清除；模板与文字蒙版保留
    expect(p.prompts).toEqual([])
    expect(p.gifHistory).toEqual(before.gifHistory)
    expect(p.templates).toEqual(before.templates)
    expect(p.settings).toEqual(before.settings)

    // 下一个商品：同一模板直接继续生成，完成后自动保存第二条历史
    t.store
      .getState()
      .updateState((s) => ({ ...s, productRefs: [{ ...asset('ref-next'), order: 1 }] }))
    await t.controller.generatePrompts()
    expect(await t.controller.generateImages()).toEqual({})
    t.setSaveGif(async (input) => ({
      id: 'gif-next',
      path: 'exports/gif-next.gif',
      name: 'gif-next.gif',
      mimeType: 'image/gif',
      width: input.width,
      height: input.height,
      bytes: input.bytes.length
    }))
    await t.controller.encodeGif()
    p = t.store.getState().currentProject!
    expect(p.gif.status).toBe('ready')
    expect(p.gif.file?.id).toBe('gif-next')
    expect(p.gifHistory.map((h) => h.file.id)).toEqual(['gif-next', 'gif-1'])
  })

  it('clearRound refuses while prompts, images or gif encoding are running', async () => {
    // 提示词生成中
    const t1 = setup(composableState())
    await openProject(t1.store)
    let releasePrompt!: (v: GeneratePromptsResult) => void
    t1.setGeneratePrompts(
      () =>
        new Promise((resolve) => {
          releasePrompt = resolve
        })
    )
    const pRun = t1.controller.generatePrompts()
    await tick(5)
    expect(t1.controller.clearRound().error).toBeTruthy()
    expect(t1.store.getState().currentProject!.productRefs.length).toBeGreaterThan(0)
    const three = [
      { scene: 'a', person: 'b', prompt: 'c', tagline: '第一行八个字呀呀\n第二行八个字呀呀' },
      { scene: 'a', person: 'b', prompt: 'd', tagline: '第一行八个字呀呀\n第二行八个字呀呀' },
      { scene: 'a', person: 'b', prompt: 'e', tagline: '第一行八个字呀呀\n第二行八个字呀呀' }
    ]
    releasePrompt(three)
    await pRun
    expect(t1.controller.clearRound()).toEqual({})

    // 出图中
    const t2 = setup(composableState())
    await openProject(t2.store)
    const releases: Array<(v: MediaAsset) => void> = []
    t2.setGenerateImage(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        })
    )
    const iRun = t2.controller.generateImages()
    await tick(5)
    expect(t2.controller.clearRound().error).toBeTruthy()
    expect(releases).toHaveLength(3)
    releases.forEach((release, i) => release(asset(`late-result-${i}`)))
    await iRun
    expect(t2.controller.clearRound()).toEqual({})

    // GIF 编码中
    const t3 = setup(composableState())
    await openProject(t3.store)
    let releaseGif!: (v: Uint8Array) => void
    t3.setEncodeGifBytes(
      () =>
        new Promise<Uint8Array>((resolve) => {
          releaseGif = resolve
        })
    )
    const gRun = t3.controller.encodeGif()
    await tick(5)
    expect(t3.controller.clearRound().error).toBeTruthy()
    expect(t3.store.getState().currentProject!.groups[0].status).toBe('ready')
    releaseGif(new Uint8Array([1, 2, 3]))
    await gRun
    expect(t3.controller.clearRound()).toEqual({})
  })
})

describe('workspace controller: delete gif history entry', () => {
  async function withTwoSaved() {
    const t = setup(composableState())
    await openProject(t.store)
    await t.controller.encodeGif()
    t.setSaveGif(async (input) => ({
      id: 'gif-2',
      path: 'exports/gif-2.gif',
      name: 'gif-2.gif',
      mimeType: 'image/gif',
      width: input.width,
      height: input.height,
      bytes: input.bytes.length
    }))
    await t.controller.encodeGif()
    return t
  }

  it('removes a single card and keeps the others', async () => {
    const t = await withTwoSaved()
    let p = t.store.getState().currentProject!
    expect(p.gifHistory.map((h) => h.file.id)).toEqual(['gif-2', 'gif-1'])
    const olderId = p.gifHistory[1].id

    expect(t.controller.deleteGifHistoryEntry(olderId)).toEqual({})
    p = t.store.getState().currentProject!
    expect(p.gifHistory.map((h) => h.file.id)).toEqual(['gif-2'])

    expect(t.controller.deleteGifHistoryEntry(p.gifHistory[0].id)).toEqual({})
    p = t.store.getState().currentProject!
    expect(p.gifHistory).toEqual([])
  })

  it('returns an error for unknown entries and leaves history untouched', async () => {
    const t = await withTwoSaved()
    const before = t.store.getState().currentProject!.gifHistory
    expect(t.controller.deleteGifHistoryEntry('not-exist').error).toBeTruthy()
    expect(t.store.getState().currentProject!.gifHistory).toEqual(before)
  })
})

describe('workspace controller: regenerate a single prompt', () => {
  it('replaces only the requested prompt and passes the existing prompts for avoidance', async () => {
    const t = setup()
    await openProject(t.store)
    await t.controller.generatePrompts()
    const before = t.store.getState().currentProject!.prompts
    t.setGeneratePrompts(async () => [
      {
        scene: '新单份场景',
        person: '无人出镜',
        prompt: '新单份提示词',
        tagline: '重新生成的推荐语\n两行都写得很顺口'
      }
    ])
    await t.controller.regeneratePrompt(1)
    const p = t.store.getState().currentProject!
    expect(p.promptRun).toEqual({ status: 'idle' })
    expect(p.prompts[0]).toEqual(before[0])
    expect(p.prompts[2]).toEqual(before[2])
    expect(p.prompts[1].text).toBe('新单份提示词')
    expect(p.prompts[1].person).toBe('无人出镜')
    expect(p.prompts[1].tagline).toBe('重新生成的推荐语\n两行都写得很顺口')
    expect(p.prompts[1].id).toBe(before[1].id)
    expect(t.promptCalls).toHaveLength(2)
    const call = t.promptCalls[1]
    expect(call.regenerateIndex).toBe(1)
    expect(call.existingPrompts).toHaveLength(3)
    expect(call.existingPrompts![0]).toMatchObject({ prompt: before[0].text })
  })

  it('keeps existing prompts and records failure when single regeneration fails', async () => {
    const t = setup()
    await openProject(t.store)
    await t.controller.generatePrompts()
    const before = t.store.getState().currentProject!.prompts
    t.setGeneratePrompts(async () => {
      throw new Error('单份生成失败')
    })
    await t.controller.regeneratePrompt(0)
    const p = t.store.getState().currentProject!
    expect(p.prompts).toEqual(before)
    expect(p.promptRun).toEqual({ status: 'failed', error: '单份生成失败' })
  })
})

describe('workspace controller: upload mode group images', () => {
  it('sets 3 uploaded images as ready tiles with the first three selected', async () => {
    const t = setup()
    await openProject(t.store)
    const assets = [asset('u1'), asset('u2'), asset('u3')]
    expect(t.controller.setGroupImages(1, assets)).toEqual({})
    const g = t.store.getState().currentProject!.groups[1]
    expect(g.status).toBe('ready')
    expect(g.tiles?.map((x) => [x.index, x.media.id])).toEqual([
      [0, 'u1'],
      [1, 'u2'],
      [2, 'u3']
    ])
    expect(g.selected).toEqual([0, 1, 2])
    expect(g.result).toBeUndefined()
  })

  it('accepts 4 uploaded images and rejects fewer than 3 or more than 4', async () => {
    const t = setup()
    await openProject(t.store)
    expect(
      t.controller.setGroupImages(0, [asset('a'), asset('b'), asset('c'), asset('d')])
    ).toEqual({})
    expect(t.store.getState().currentProject!.groups[0].tiles).toHaveLength(4)
    expect(t.controller.setGroupImages(0, [asset('a'), asset('b')]).error).toMatch(/至少/)
    expect(
      t.controller.setGroupImages(
        0,
        ['a', 'b', 'c', 'd', 'e'].map((id) => asset(id))
      ).error
    ).toMatch(/最多/)
  })
})

describe('workspace controller: upload mode group tagline', () => {
  it('updates the group tagline and marks an existing gif stale', async () => {
    const t = setup()
    await openProject(t.store)
    const file = asset('gif-1', 'exports/gif-1.gif')
    t.store.getState().updateState((p) => ({
      ...p,
      mode: 'upload',
      gif: { ...p.gif, status: 'ready', file, stale: false }
    }))
    t.controller.updateGroupTagline(2, '第一行八个字呀呀\n第二行八个字呀呀')
    const p = t.store.getState().currentProject!
    expect(p.groups[2].tagline).toBe('第一行八个字呀呀\n第二行八个字呀呀')
    expect(p.gif.stale).toBe(true)
    expect(p.groups[0].tagline).toBeUndefined()
  })
})
