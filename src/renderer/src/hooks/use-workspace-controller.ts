import { useEffect, useRef } from 'react'
import type { StoreApi } from 'zustand/vanilla'
import {
  GIF_FRAME_DURATIONS_MS,
  GIF_OUTPUT_LONG_EDGES,
  canOpenCompositor,
  clearRoundState,
  defaultSlotTransforms,
  effectiveTagline,
  invalidateGif,
  moveSelectedTile,
  nextTileSelection,
  recordGifHistory,
  type BuyerShowGroup,
  type BuyerShowTile,
  type GifFrameDurationMs,
  type GifOutputLongEdge,
  type GifState,
  type MediaAsset,
  type ProjectState,
  type PromptDraft,
  type PromptDraftInput,
  type PublicProviderConfig,
  type SlotTransform
} from '@shared/contracts'
import type { TaskUpdate, WorkbenchApi } from '@shared/ipc-contract'
import { getBridge, ipcErrorMessage } from '../lib/bridge'
import { mediaUrl } from '../lib/media'
import { resolveProviderId } from '../lib/provider-resolution'
import {
  blobToRgbaFrames,
  buildGifFramesFromState,
  encodeFramesInWorker,
  saveGifToProject
} from '../services/gif-export'
import { splitImageToTiles } from '../services/image-split'
import { loadImageBitmap } from '../lib/composite-renderer'
import { getProjectStore, type ProjectStoreState } from '../stores/project-store'
import { useSettingsStore } from '../stores/settings-store'

export type GroupIndex = 0 | 1 | 2
export type ActionResult = { error?: string }

export type WorkspaceControllerOptions = {
  bridge: WorkbenchApi
  store: StoreApi<ProjectStoreState>
  /** 切图实现（默认渲染进程 Canvas 切图，测试注入 fake） */
  splitTiles: (input: { projectId: string; result: MediaAsset }) => Promise<BuyerShowTile[]>
  makeTaskId?: (prefix: string) => string
  subscribeTaskUpdates?: (cb: (update: TaskUpdate) => void) => () => void
  /** 设置中的供应商信息（项目未显式选择时的默认值，以及用于校验的完整供应商列表） */
  getDefaults?: () => {
    defaultTextProviderId?: string
    defaultImageProviderId?: string
    providers?: PublicProviderConfig[]
  }
  /** GIF 编码依赖（默认实现见文件底部 useWorkspaceController） */
  renderGifFrames?: (input: {
    state: ProjectState
  }) => Promise<{ width: number; height: number; frames: Blob[] }>
  blobsToRgba?: (blobs: Blob[], width: number, height: number) => Promise<Uint8Array[]>
  encodeGifBytes?: (input: {
    width: number
    height: number
    delayMs: number
    frames: Uint8Array[]
    signal?: AbortSignal
  }) => Promise<Uint8Array>
  saveGif?: (input: {
    projectId: string
    bytes: Uint8Array
    width: number
    height: number
    frameDurationMs: GifFrameDurationMs
  }) => Promise<MediaAsset>
  onGifProgress?: (progress: { done: number; total: number } | null) => void
}

export type WorkspaceController = {
  generatePrompts(): Promise<void>
  /** 只重新生成某一份提示词（保留其余两份，并避开已有场景/人物/角度/推荐语） */
  regeneratePrompt(index: 0 | 1 | 2): Promise<void>
  cancelPrompts(): Promise<void>
  generateImages(): Promise<ActionResult>
  cancelImages(): Promise<void>
  retryGroup(index: GroupIndex): Promise<ActionResult>
  /** 上传模式：把手动选择的 3–4 张图片设为该组图片（默认选中前三张） */
  setGroupImages(index: GroupIndex, assets: MediaAsset[]): ActionResult
  retrySplit(index: GroupIndex): Promise<void>
  toggleTile(groupIndex: number, tileIndex: number): { ok: boolean; error?: string }
  moveTile(groupIndex: number, from: number, to: number): void
  /** 编辑提示词卡片字段；patch 含 tagline（推荐语）时会让已有 GIF 变为过期 */
  updatePrompt(
    index: number,
    patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text' | 'tagline'>>
  ): void
  /** 上传模式：编辑某一组的推荐语（会渲染进该帧文字蒙版，并使已有 GIF 过期） */
  updateGroupTagline(index: GroupIndex, tagline: string): void
  updateSlotTransform(groupIndex: GroupIndex, slotIndex: 0 | 1 | 2, transform: SlotTransform): void
  setGifFrameDuration(ms: GifFrameDurationMs): void
  setGifOutputLongEdge(px: GifOutputLongEdge): void
  encodeGif(): Promise<void>
  cancelGif(): Promise<void>
  /** 删除一条历史记录卡片（只删除记录，不删除 exports 目录里的 GIF 文件） */
  deleteGifHistoryEntry(id: string): ActionResult
  /** 清空本轮商品数据，保留模板、蒙版、供应商设置、GIF 偏好与历史记录 */
  clearRound(): ActionResult
  dispose(): void
}

type RunHandle = { taskId: string; cancelled: boolean }
type GifRun = {
  aborter: AbortController
  cancelled: boolean
  staleBefore: boolean
  contentKey: string
}

/**
 * 校验主进程返回的提示词结果。IPC 数据来自另一个进程，运行时结构可能与类型不一致
 * （例如开发时主进程仍是旧版本）；这里在写入状态前拦截，避免错误进入 store updater 后被静默吞掉。
 */
function toPromptDrafts(result: unknown, expectedCount = 3): PromptDraftInput[] {
  const want = expectedCount === 1 ? 1 : 3
  if (!Array.isArray(result) || result.length < want) {
    throw new Error(`提示词生成结果格式无效：未返回 ${want} 份提示词`)
  }
  if (want === 3 && result.length !== 3) {
    throw new Error('提示词生成结果格式无效：未返回 3 份提示词')
  }
  return result.slice(0, want).map((item, i) => {
    const r = item as Record<string, unknown> | null | undefined
    if (
      !r ||
      typeof r !== 'object' ||
      typeof r.scene !== 'string' ||
      typeof r.person !== 'string' ||
      typeof r.prompt !== 'string' ||
      typeof r.tagline !== 'string'
    ) {
      throw new Error(`提示词生成结果格式无效：第 ${i + 1} 份提示词字段不完整`)
    }
    return { scene: r.scene, person: r.person, prompt: r.prompt, tagline: r.tagline }
  })
}

function defaultMakeTaskId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function replaceGroup(
  state: ProjectState,
  index: GroupIndex,
  group: BuyerShowGroup
): ProjectState['groups'] {
  const groups = [...state.groups] as ProjectState['groups']
  groups[index] = group
  return groups
}

function patchGroup(
  state: ProjectState,
  index: GroupIndex,
  patch: Partial<BuyerShowGroup>
): ProjectState {
  return { ...state, groups: replaceGroup(state, index, { ...state.groups[index], ...patch }) }
}

/**
 * GIF 内容指纹：只包含会影响合成画面的状态（模板与蒙版、文字蒙版与推荐语、分组结果/切图/选图/变换、输出参数）。
 * 合成开始与结束时各取一次；若不同，说明编码期间内容发生了变化，新文件相对当前内容已过期。
 */
function gifContentKey(state: ProjectState): string {
  return JSON.stringify({
    templates: state.templates.map((t) => ({
      media: t.media ? [t.media.id, t.media.width, t.media.height] : null,
      masks: t.masks,
      masksConfigured: t.masksConfigured,
      textMask: t.textMask ?? null
    })),
    // 每帧渲染对应提示词的推荐语；只有推荐语会影响画面，提示词正文不会
    taglines: [0, 1, 2].map((i) => effectiveTagline(state, i as 0 | 1 | 2)),
    groups: state.groups.map((g) => ({
      result: g.result?.id ?? null,
      tiles: g.tiles?.map((t) => [t.index, t.media.id]) ?? null,
      selected: g.selected,
      transforms: g.transforms
    })),
    frameDurationMs: state.gif.frameDurationMs,
    outputLongEdge: state.gif.outputLongEdge
  })
}

/**
 * 工作流控制器（与 React 解耦，可注入 fake bridge 单测）：
 * 提示词生成/取消、3 组图片并发生成与切图、单组重试、切图重试、选图与槽位顺序。
 * 所有异步结果写入前都用项目 ID + run 句柄守卫，切换/关闭项目或取消后迟到结果直接丢弃。
 */
export function createWorkspaceController(
  options: WorkspaceControllerOptions
): WorkspaceController {
  const { bridge, store } = options
  const splitTiles = options.splitTiles
  const makeTaskId = options.makeTaskId ?? defaultMakeTaskId

  let disposed = false
  let promptRun: RunHandle | null = null
  let gifRun: GifRun | null = null
  const groupRuns = new Map<GroupIndex, RunHandle>()

  const unsubscribe = options.subscribeTaskUpdates?.((update) => {
    if (disposed) return
    if (update.status !== 'error' && update.status !== 'cancelled') return
    const project = store.getState().currentProject
    if (!project) return
    const idx = project.groups.findIndex(
      (g) => g.taskId === update.taskId && g.status === 'generating'
    )
    if (idx < 0) return
    // 任务已被主进程判定失败/取消：让对应的本地 run 失效，避免迟到结果覆盖此状态
    const run = groupRuns.get(idx as GroupIndex)
    if (run && run.taskId === update.taskId) {
      run.cancelled = true
      groupRuns.delete(idx as GroupIndex)
    }
    const error = update.status === 'cancelled' ? '已取消' : (update.error ?? '生成失败')
    updateProject(
      project.id,
      (p) =>
        patchGroup(p, idx as GroupIndex, {
          status: 'failed',
          error,
          taskId: undefined
        }),
      true
    )
  })

  function isActive(projectId: string): boolean {
    return !disposed && store.getState().currentProject?.id === projectId
  }

  function updateProject(
    projectId: string,
    updater: (p: ProjectState) => ProjectState,
    immediate = false
  ): void {
    if (!isActive(projectId)) return
    store.getState().updateState(updater, { immediate })
  }

  // 与 PromptPanel/GroupsPanel 共用同一解析规则：项目选择 → 默认 → 同类型第一个供应商
  function resolveTextProviderId(project: ProjectState): string | undefined {
    return resolveProviderId('text', project.settings.textProviderId, options.getDefaults?.() ?? {})
  }

  function resolveImageProviderId(project: ProjectState): string | undefined {
    return resolveProviderId(
      'image',
      project.settings.imageProviderId,
      options.getDefaults?.() ?? {}
    )
  }

  function validateImageRun(project: ProjectState): string | undefined {
    if (project.prompts.length !== 3 || project.prompts.some((p) => !p.text.trim())) {
      return '请先生成或填写 3 份提示词'
    }
    if (project.productRefs.length === 0) return '请先导入至少 1 张商品参考图'
    if (!resolveImageProviderId(project)) return '请先在设置中配置图片模型'
    return undefined
  }

  async function generatePrompts(): Promise<void> {
    const project = store.getState().currentProject
    if (!project || promptRun) return
    const projectId = project.id
    const fail = (error: string): void => {
      updateProject(projectId, (p) => ({ ...p, promptRun: { status: 'failed', error } }), true)
    }
    const providerId = resolveTextProviderId(project)
    if (!providerId) {
      fail('请先在设置中配置文本模型')
      return
    }
    if (project.productRefs.length === 0) {
      fail('请先导入至少 1 张商品参考图')
      return
    }

    const run: RunHandle = { taskId: makeTaskId('prompt'), cancelled: false }
    promptRun = run
    updateProject(projectId, (p) => ({ ...p, promptRun: { status: 'generating' } }), true)

    try {
      const result = await bridge.providers.generatePrompts({
        projectId,
        providerId,
        taskId: run.taskId,
        ...(project.settings.extraInstruction
          ? { extraInstruction: project.settings.extraInstruction }
          : {})
      })
      if (run.cancelled || !isActive(projectId)) return
      // 先校验结果再更新状态：updateState 会静默吞掉 updater 抛出的异常，
      // 若在 updater 内访问错误结构，promptRun 会永远停在 generating。
      const drafts = toPromptDrafts(result)
      updateProject(
        projectId,
        (p) =>
          invalidateGif({
            ...p,
            prompts: drafts.map((r, i) => ({
              id: p.prompts[i]?.id ?? `${makeTaskId('prompt')}-${i}`,
              index: i as 0 | 1 | 2,
              scene: r.scene,
              person: r.person,
              text: r.prompt,
              // 每份提示词各带一条推荐语，与提示词一同生成；推荐语会渲染进 GIF，已有 GIF 因此变为过期
              tagline: r.tagline
            })),
            promptRun: { status: 'idle' }
          }),
        true
      )
    } catch (err) {
      if (run.cancelled || !isActive(projectId)) return
      fail(ipcErrorMessage(err))
    } finally {
      if (promptRun === run) promptRun = null
    }
  }

  async function regeneratePrompt(index: 0 | 1 | 2): Promise<void> {
    const project = store.getState().currentProject
    if (!project || promptRun) return
    // 还没有完整 3 份提示词时，单份重新生成退化为整批生成
    if (project.prompts.length !== 3 || !project.prompts[index]) {
      await generatePrompts()
      return
    }
    const projectId = project.id
    const fail = (error: string): void => {
      updateProject(projectId, (p) => ({ ...p, promptRun: { status: 'failed', error } }), true)
    }
    const providerId = resolveTextProviderId(project)
    if (!providerId) {
      fail('请先在设置中配置文本模型')
      return
    }
    if (project.productRefs.length === 0) {
      fail('请先导入至少 1 张商品参考图')
      return
    }

    const run: RunHandle = { taskId: makeTaskId('prompt'), cancelled: false }
    promptRun = run
    updateProject(projectId, (p) => ({ ...p, promptRun: { status: 'generating', index } }), true)

    try {
      const result = await bridge.providers.generatePrompts({
        projectId,
        providerId,
        taskId: run.taskId,
        regenerateIndex: index,
        existingPrompts: project.prompts.map((p) => ({
          scene: p.scene,
          person: p.person,
          prompt: p.text
        })),
        ...(project.settings.extraInstruction
          ? { extraInstruction: project.settings.extraInstruction }
          : {})
      })
      if (run.cancelled || !isActive(projectId)) return
      const drafts = toPromptDrafts(result, 1)
      const draft = drafts[0]
      updateProject(
        projectId,
        (p) => {
          if (p.prompts.length !== 3) return p
          const prev = p.prompts[index]
          const prompts = p.prompts.map((pr, i) =>
            i === index
              ? {
                  id: prev?.id ?? `${makeTaskId('prompt')}-${index}`,
                  index,
                  scene: draft.scene,
                  person: draft.person,
                  text: draft.prompt,
                  tagline: draft.tagline
                }
              : pr
          )
          return invalidateGif({ ...p, prompts, promptRun: { status: 'idle' } })
        },
        true
      )
    } catch (err) {
      if (run.cancelled || !isActive(projectId)) return
      fail(ipcErrorMessage(err))
    } finally {
      if (promptRun === run) promptRun = null
    }
  }

  async function cancelPrompts(): Promise<void> {
    const project = store.getState().currentProject
    const run = promptRun
    if (!project || !run) return
    run.cancelled = true
    promptRun = null
    updateProject(
      project.id,
      (p) =>
        p.promptRun.status === 'generating'
          ? { ...p, promptRun: { status: 'failed', error: '已取消' } }
          : p,
      true
    )
    try {
      await bridge.providers.cancelTask(run.taskId)
    } catch {
      // 取消失败不影响本地状态
    }
  }

  async function runGroup(projectId: string, index: GroupIndex): Promise<void> {
    const project = store.getState().currentProject
    if (!project || project.id !== projectId) return
    const promptText = project.prompts[index]?.text.trim() ?? ''
    const providerId = resolveImageProviderId(project)
    if (!promptText || !providerId) return
    if (groupRuns.has(index)) return

    const referencePaths = project.productRefs.map((r) => r.path)
    const run: RunHandle = { taskId: makeTaskId(`img${index + 1}`), cancelled: false }
    groupRuns.set(index, run)
    const isCurrentRun = (): boolean =>
      !run.cancelled && groupRuns.get(index) === run && isActive(projectId)

    // 重试期间保留旧 result / tiles / selected / transforms
    updateProject(
      projectId,
      (p) => patchGroup(p, index, { status: 'generating', taskId: run.taskId, error: undefined }),
      true
    )

    try {
      const result = await bridge.providers.generateImage({
        projectId,
        providerId,
        taskId: run.taskId,
        prompt: promptText,
        referencePaths
      })
      if (!isCurrentRun()) return

      updateProject(
        projectId,
        (p) => patchGroup(p, index, { status: 'splitting', result, error: undefined }),
        true
      )

      let tiles: BuyerShowTile[]
      try {
        tiles = await splitTiles({ projectId, result })
      } catch (err) {
        if (!isCurrentRun()) return
        updateProject(
          projectId,
          (p) =>
            patchGroup(p, index, {
              status: 'failed',
              error: `切图失败：${ipcErrorMessage(err)}（可重试切图）`,
              result,
              taskId: undefined
            }),
          true
        )
        return
      }
      if (!isCurrentRun()) return

      updateProject(
        projectId,
        (p) =>
          invalidateGif({
            ...p,
            groups: replaceGroup(p, index, {
              ...p.groups[index],
              status: 'ready',
              taskId: undefined,
              error: undefined,
              result,
              tiles,
              selected: [0, 1, 2],
              transforms: defaultSlotTransforms()
            })
          }),
        true
      )
    } catch (err) {
      if (run.cancelled || groupRuns.get(index) !== run || !isActive(projectId)) return
      updateProject(
        projectId,
        (p) =>
          patchGroup(p, index, {
            status: 'failed',
            error: ipcErrorMessage(err),
            taskId: undefined
          }),
        true
      )
    } finally {
      if (groupRuns.get(index) === run) groupRuns.delete(index)
    }
  }

  async function generateImages(): Promise<ActionResult> {
    const project = store.getState().currentProject
    if (!project) return { error: '没有打开的项目' }
    const invalid = validateImageRun(project)
    if (invalid) return { error: invalid }
    const projectId = project.id
    // 3 组同时发起，互不阻塞
    await Promise.allSettled([
      runGroup(projectId, 0),
      runGroup(projectId, 1),
      runGroup(projectId, 2)
    ])
    return {}
  }

  async function retryGroup(index: GroupIndex): Promise<ActionResult> {
    const project = store.getState().currentProject
    if (!project) return { error: '没有打开的项目' }
    const invalid = validateImageRun(project)
    if (invalid) return { error: invalid }
    await runGroup(project.id, index)
    return {}
  }

  function setGroupImages(index: GroupIndex, assets: MediaAsset[]): ActionResult {
    const project = store.getState().currentProject
    if (!project) return { error: '没有打开的项目' }
    if (index < 0 || index > 2) return { error: '分组不存在' }
    if (assets.length < 3) return { error: '每组至少需要上传 3 张图片' }
    if (assets.length > 4) return { error: '每组最多上传 4 张图片' }
    const tiles: BuyerShowTile[] = assets.map((media, i) => ({
      index: i as 0 | 1 | 2 | 3,
      media
    }))
    updateProject(
      project.id,
      (p) =>
        invalidateGif({
          ...p,
          groups: replaceGroup(p, index, {
            ...p.groups[index],
            status: 'ready',
            taskId: undefined,
            error: undefined,
            result: undefined,
            tiles,
            selected: [0, 1, 2],
            transforms: defaultSlotTransforms()
          })
        }),
      true
    )
    return {}
  }

  async function retrySplit(index: GroupIndex): Promise<void> {
    const project = store.getState().currentProject
    if (!project) return
    const group = project.groups[index]
    if (!group.result) return
    const projectId = project.id
    const result = group.result
    updateProject(
      projectId,
      (p) => patchGroup(p, index, { status: 'splitting', error: undefined }),
      true
    )
    try {
      const tiles = await splitTiles({ projectId, result })
      if (!isActive(projectId)) return
      updateProject(
        projectId,
        (p) => {
          if (p.groups[index].result?.id !== result.id) return p
          return invalidateGif({
            ...p,
            groups: replaceGroup(p, index, {
              ...p.groups[index],
              status: 'ready',
              error: undefined,
              tiles,
              selected: [0, 1, 2],
              transforms: defaultSlotTransforms()
            })
          })
        },
        true
      )
    } catch (err) {
      if (!isActive(projectId)) return
      updateProject(
        projectId,
        (p) =>
          patchGroup(p, index, {
            status: 'failed',
            error: `切图失败：${ipcErrorMessage(err)}（可重试切图）`
          }),
        true
      )
    }
  }

  async function cancelImages(): Promise<void> {
    const project = store.getState().currentProject
    if (!project) return
    const runs = [...groupRuns.entries()]
    groupRuns.clear()
    for (const [, run] of runs) {
      run.cancelled = true
      void bridge.providers.cancelTask(run.taskId).catch(() => undefined)
    }
    const cancelledIndices = new Set(runs.map(([index]) => index))
    updateProject(
      project.id,
      (p) => {
        let changed = false
        const groups = p.groups.map((g, i) => {
          if (
            cancelledIndices.has(i as GroupIndex) &&
            (g.status === 'generating' || g.status === 'splitting')
          ) {
            changed = true
            return { ...g, status: 'failed' as const, error: '已取消', taskId: undefined }
          }
          return g
        }) as ProjectState['groups']
        return changed ? { ...p, groups } : p
      },
      true
    )
  }

  function toggleTile(groupIndex: number, tileIndex: number): { ok: boolean; error?: string } {
    const project = store.getState().currentProject
    if (!project || groupIndex < 0 || groupIndex > 2) return { ok: false, error: '没有打开的项目' }
    const group = project.groups[groupIndex as GroupIndex]
    if (!group) return { ok: false, error: '分组不存在' }
    const res = nextTileSelection(group.selected, tileIndex)
    if (res.error) return { ok: false, error: res.error }
    updateProject(project.id, (p) =>
      invalidateGif({
        ...p,
        groups: replaceGroup(p, groupIndex as GroupIndex, {
          ...p.groups[groupIndex as GroupIndex],
          selected: res.selected
        })
      })
    )
    return { ok: true }
  }

  function moveTile(groupIndex: number, from: number, to: number): void {
    const project = store.getState().currentProject
    if (!project || groupIndex < 0 || groupIndex > 2) return
    const group = project.groups[groupIndex as GroupIndex]
    if (!group) return
    const next = moveSelectedTile(group.selected, from, to)
    if (next.every((v, i) => v === group.selected[i])) return
    updateProject(project.id, (p) =>
      invalidateGif({
        ...p,
        groups: replaceGroup(p, groupIndex as GroupIndex, {
          ...p.groups[groupIndex as GroupIndex],
          selected: next
        })
      })
    )
  }

  function updatePrompt(
    index: number,
    patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text' | 'tagline'>>
  ): void {
    const project = store.getState().currentProject
    if (!project || index < 0 || index > 2) return
    const clean: Partial<PromptDraft> = { ...patch }
    if (typeof clean.tagline === 'string') clean.tagline = clean.tagline.slice(0, 200)
    updateProject(project.id, (p) => {
      const next: ProjectState = {
        ...p,
        prompts: p.prompts.map((pr, i) => (i === index ? { ...pr, ...clean } : pr))
      }
      // 只有推荐语会渲染进 GIF；仅改场景/人物/正文不影响已有 GIF
      return 'tagline' in clean ? invalidateGif(next) : next
    })
  }

  function updateGroupTagline(index: GroupIndex, tagline: string): void {
    const project = store.getState().currentProject
    if (!project || index < 0 || index > 2) return
    const value = tagline.slice(0, 200)
    if ((project.groups[index].tagline ?? '') === value) return
    updateProject(project.id, (p) =>
      invalidateGif({
        ...p,
        groups: replaceGroup(p, index, { ...p.groups[index], tagline: value })
      })
    )
  }

  function updateSlotTransform(
    groupIndex: GroupIndex,
    slotIndex: 0 | 1 | 2,
    transform: SlotTransform
  ): void {
    const project = store.getState().currentProject
    if (!project || groupIndex < 0 || groupIndex > 2) return
    const group = project.groups[groupIndex]
    if (!group) return
    const current = group.transforms[slotIndex]
    const scale = Number.isFinite(transform.scale) ? Math.min(4, Math.max(1, transform.scale)) : 1
    const next: SlotTransform = {
      offsetX: Number.isFinite(transform.offsetX) ? transform.offsetX : 0,
      offsetY: Number.isFinite(transform.offsetY) ? transform.offsetY : 0,
      scale
    }
    if (
      current &&
      current.offsetX === next.offsetX &&
      current.offsetY === next.offsetY &&
      current.scale === next.scale
    ) {
      return
    }
    updateProject(project.id, (p) => {
      const transforms = [...p.groups[groupIndex].transforms] as BuyerShowGroup['transforms']
      transforms[slotIndex] = next
      return invalidateGif({
        ...p,
        groups: replaceGroup(p, groupIndex, { ...p.groups[groupIndex], transforms })
      })
    })
  }

  function setGifFrameDuration(ms: GifFrameDurationMs): void {
    if (!(GIF_FRAME_DURATIONS_MS as readonly number[]).includes(ms)) return
    const project = store.getState().currentProject
    if (!project || project.gif.frameDurationMs === ms) return
    updateProject(
      project.id,
      (p) => invalidateGif({ ...p, gif: { ...p.gif, frameDurationMs: ms } }),
      true
    )
  }

  function setGifOutputLongEdge(px: GifOutputLongEdge): void {
    if (!(GIF_OUTPUT_LONG_EDGES as readonly number[]).includes(px)) return
    const project = store.getState().currentProject
    if (!project || project.gif.outputLongEdge === px) return
    updateProject(
      project.id,
      (p) => invalidateGif({ ...p, gif: { ...p.gif, outputLongEdge: px } }),
      true
    )
  }

  async function encodeGif(): Promise<void> {
    const project = store.getState().currentProject
    if (!project || gifRun) return
    const projectId = project.id
    const frameDurationMs = project.gif.frameDurationMs
    const outputLongEdge = project.gif.outputLongEdge

    const check = canOpenCompositor(project)
    if (!check.ok) {
      updateProject(
        projectId,
        (p) => ({
          ...p,
          gif: { ...p.gif, status: 'failed', error: check.reason ?? '尚未满足合成条件' }
        }),
        true
      )
      return
    }
    if (!options.renderGifFrames) {
      updateProject(
        projectId,
        (p) => ({ ...p, gif: { ...p.gif, status: 'failed', error: 'GIF 编码组件未初始化' } }),
        true
      )
      return
    }

    // 开始合成时记录内容指纹并把旧文件的 stale 清零；结束/失败/取消时对比指纹与编码前的 stale，
    // 以判断新文件（或保留下来的旧文件）相对当前内容是否仍然过期。
    const staleBefore = project.gif.stale === true
    const contentKey = gifContentKey(project)
    const run: GifRun = {
      aborter: new AbortController(),
      cancelled: false,
      staleBefore,
      contentKey
    }
    gifRun = run
    updateProject(
      projectId,
      (p) => ({
        ...p,
        gif: {
          ...p.gif,
          status: 'encoding',
          stale: false,
          error: undefined,
          frameDurationMs,
          outputLongEdge
        }
      }),
      true
    )
    options.onGifProgress?.({ done: 0, total: 3 })

    try {
      const built = await options.renderGifFrames({ state: project })
      if (run.cancelled || !isActive(projectId)) return
      options.onGifProgress?.({ done: 1, total: 3 })

      const rgba = options.blobsToRgba
        ? await options.blobsToRgba(built.frames, built.width, built.height)
        : []
      if (run.cancelled || !isActive(projectId)) return
      if (!options.encodeGifBytes || rgba.length !== 3) {
        throw new Error('GIF 帧数据不完整，请重新合成')
      }
      options.onGifProgress?.({ done: 2, total: 3 })

      const bytes = await options.encodeGifBytes({
        width: built.width,
        height: built.height,
        delayMs: frameDurationMs,
        frames: rgba,
        signal: run.aborter.signal
      })
      if (run.cancelled || !isActive(projectId)) return
      if (!options.saveGif) throw new Error('GIF 保存组件未初始化')
      options.onGifProgress?.({ done: 3, total: 3 })

      const file = await options.saveGif({
        projectId,
        bytes,
        width: built.width,
        height: built.height,
        frameDurationMs
      })
      if (run.cancelled || !isActive(projectId)) return

      // 合成成功即自动记入历史记录（每张卡片对应一次生成的 GIF），但不跳转到历史步骤
      updateProject(
        projectId,
        (p) => {
          const nextGif: GifState = {
            status: 'ready',
            file,
            width: file.width,
            height: file.height,
            bytes: file.bytes,
            frameDurationMs,
            outputLongEdge,
            // 新 GIF 渲染自开始合成时的内容快照；若编码期间内容又变了，相对当前内容仍是过期的。
            stale: gifContentKey(p) !== contentKey || p.gif.stale === true
          }
          return {
            ...p,
            gif: nextGif,
            gifHistory: recordGifHistory(
              p.gifHistory,
              nextGif,
              '',
              new Date().toISOString(),
              makeTaskId('gifhist')
            )
          }
        },
        true
      )
    } catch (err) {
      if (run.cancelled || !isActive(projectId)) return
      const cancelled = err instanceof Error && err.message === '已取消'
      updateProject(
        projectId,
        (p) => ({
          ...p,
          gif: {
            ...p.gif,
            status: 'failed',
            error: cancelled ? '已取消' : ipcErrorMessage(err),
            stale: gifContentKey(p) !== contentKey || p.gif.stale === true || staleBefore
          }
        }),
        true
      )
    } finally {
      if (gifRun === run) gifRun = null
      options.onGifProgress?.(null)
    }
  }

  async function cancelGif(): Promise<void> {
    const run = gifRun
    const project = store.getState().currentProject
    if (!run || !project) return
    run.cancelled = true
    gifRun = null
    run.aborter.abort()
    options.onGifProgress?.(null)
    updateProject(
      project.id,
      (p) =>
        p.gif.status === 'encoding'
          ? {
              ...p,
              gif: {
                ...p.gif,
                status: 'failed',
                error: '已取消',
                stale:
                  gifContentKey(p) !== run.contentKey || p.gif.stale === true || run.staleBefore
              }
            }
          : p,
      true
    )
  }

  function deleteGifHistoryEntry(id: string): ActionResult {
    const project = store.getState().currentProject
    if (!project) return { error: '没有打开的项目' }
    if (!project.gifHistory.some((h) => h.id === id)) return { error: '历史记录不存在' }
    updateProject(
      project.id,
      (p) => ({ ...p, gifHistory: p.gifHistory.filter((h) => h.id !== id) }),
      true
    )
    return {}
  }

  function clearRound(): ActionResult {
    const project = store.getState().currentProject
    if (!project) return { error: '没有打开的项目' }
    const promptGenerating = promptRun !== null || project.promptRun.status === 'generating'
    const imagesRunning =
      groupRuns.size > 0 ||
      project.groups.some((g) => g.status === 'generating' || g.status === 'splitting')
    if (promptGenerating || imagesRunning || gifRun) {
      return { error: '仍有任务在进行，请先取消或等待完成后再清空' }
    }
    updateProject(project.id, (p) => clearRoundState(p, new Date().toISOString()), true)
    return {}
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    unsubscribe?.()
    if (gifRun) {
      gifRun.cancelled = true
      gifRun.aborter.abort()
      gifRun = null
      options.onGifProgress?.(null)
    }
    if (promptRun) {
      const run = promptRun
      promptRun = null
      run.cancelled = true
      void bridge.providers.cancelTask(run.taskId).catch(() => undefined)
    }
    for (const [, run] of groupRuns) {
      run.cancelled = true
      void bridge.providers.cancelTask(run.taskId).catch(() => undefined)
    }
    groupRuns.clear()
  }

  return {
    generatePrompts,
    regeneratePrompt,
    cancelPrompts,
    generateImages,
    cancelImages,
    retryGroup,
    setGroupImages,
    retrySplit,
    toggleTile,
    moveTile,
    updatePrompt,
    updateGroupTagline,
    updateSlotTransform,
    setGifFrameDuration,
    setGifOutputLongEdge,
    encodeGif,
    cancelGif,
    deleteGifHistoryEntry,
    clearRound,
    dispose
  }
}

export type ControllerHandle = {
  /** 稳定句柄：始终委托到当前挂载的控制器实例 */
  controller: WorkspaceController
  mount(): void
  unmount(): void
}

/**
 * 控制器生命周期句柄。React 19 StrictMode 开发模式会执行 挂载 → 清理 → 再挂载：
 * 若只在 ref 里创建一次并在清理时 dispose，再挂载后所有调用都会落到已释放的实例上（写入变成空操作）。
 * 这里每次 mount 都确保有新的可用实例，unmount 释放当前实例；对外的 controller 只做委托。
 */
export function createControllerHandle(factory: () => WorkspaceController): ControllerHandle {
  let current: WorkspaceController | null = null
  const controller: WorkspaceController = {
    generatePrompts: async () => {
      await current?.generatePrompts()
    },
    regeneratePrompt: async (index) => {
      await current?.regeneratePrompt(index)
    },
    cancelPrompts: async () => {
      await current?.cancelPrompts()
    },
    generateImages: async () => (current ? current.generateImages() : { error: '工作区尚未就绪' }),
    cancelImages: async () => {
      await current?.cancelImages()
    },
    retryGroup: async (index) =>
      current ? current.retryGroup(index) : { error: '工作区尚未就绪' },
    setGroupImages: (index, assets) =>
      current ? current.setGroupImages(index, assets) : { error: '工作区尚未就绪' },
    retrySplit: async (index) => {
      await current?.retrySplit(index)
    },
    toggleTile: (groupIndex, tileIndex) =>
      current ? current.toggleTile(groupIndex, tileIndex) : { ok: false },
    moveTile: (groupIndex, from, to) => {
      current?.moveTile(groupIndex, from, to)
    },
    updatePrompt: (index, patch) => {
      current?.updatePrompt(index, patch)
    },
    updateGroupTagline: (index, tagline) => {
      current?.updateGroupTagline(index, tagline)
    },
    updateSlotTransform: (groupIndex, slotIndex, transform) => {
      current?.updateSlotTransform(groupIndex, slotIndex, transform)
    },
    setGifFrameDuration: (ms) => {
      current?.setGifFrameDuration(ms)
    },
    setGifOutputLongEdge: (px) => {
      current?.setGifOutputLongEdge(px)
    },
    encodeGif: async () => {
      await current?.encodeGif()
    },
    cancelGif: async () => {
      await current?.cancelGif()
    },
    deleteGifHistoryEntry: (id) =>
      current ? current.deleteGifHistoryEntry(id) : { error: '工作区尚未就绪' },
    clearRound: () => (current ? current.clearRound() : { error: '工作区尚未就绪' }),
    dispose: () => {
      const c = current
      current = null
      c?.dispose()
    }
  }
  return {
    controller,
    mount() {
      if (!current) current = factory()
    },
    unmount() {
      const c = current
      current = null
      c?.dispose()
    }
  }
}

/** React 钩子：在 Workspace 生命周期内持有控制器句柄，卸载时释放订阅并取消进行中的任务。 */
export function useWorkspaceController(
  hooks: {
    onGifProgress?: (progress: { done: number; total: number } | null) => void
  } = {}
): WorkspaceController {
  const progressRef = useRef(hooks.onGifProgress)
  progressRef.current = hooks.onGifProgress

  const handleRef = useRef<ControllerHandle | null>(null)
  if (!handleRef.current) {
    handleRef.current = createControllerHandle(() =>
      createWorkspaceController({
        bridge: getBridge(),
        store: getProjectStore(),
        splitTiles: async ({ projectId, result }) => {
          const stem = result.name.replace(/\.[^.]+$/, '') || result.id
          const tiles = await splitImageToTiles(
            { sourcePath: mediaUrl(projectId, result.path) },
            {
              saveTile: (bytes, index) =>
                getBridge().assets.saveBytes(
                  projectId,
                  bytes,
                  'png',
                  'assets',
                  `${stem}-tile${index + 1}.png`
                )
            }
          )
          return tiles
        },
        subscribeTaskUpdates: (cb) => getBridge().onTaskUpdate(cb),
        renderGifFrames: ({ state }) =>
          buildGifFramesFromState(
            { state, loadBitmap: (url) => loadImageBitmap(url) as Promise<CanvasImageSource> },
            { mediaUrl }
          ),
        blobsToRgba: (blobs, width, height) => blobToRgbaFrames(blobs, width, height),
        encodeGifBytes: (input) =>
          encodeFramesInWorker({
            width: input.width,
            height: input.height,
            delayMs: input.delayMs,
            frames: input.frames,
            signal: input.signal
          }),
        saveGif: (input) => saveGifToProject(input),
        onGifProgress: (progress) => progressRef.current?.(progress),
        getDefaults: () => useSettingsStore.getState().settings
      })
    )
  }
  const handle = handleRef.current

  useEffect(() => {
    handle.mount()
    return () => handle.unmount()
  }, [handle])

  return handle.controller
}
