import { useEffect, useRef } from 'react'
import type { StoreApi } from 'zustand/vanilla'
import {
  invalidateGif,
  moveSelectedTile,
  nextTileSelection,
  defaultSlotTransforms,
  type BuyerShowGroup,
  type BuyerShowTile,
  type MediaAsset,
  type ProjectState,
  type PromptDraft
} from '@shared/contracts'
import type { TaskUpdate, WorkbenchApi } from '@shared/ipc-contract'
import { getBridge, ipcErrorMessage } from '../lib/bridge'
import { mediaUrl } from '../lib/media'
import { splitImageToTiles } from '../services/image-split'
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
  /** 项目未显式选择供应商时的默认值（来自设置） */
  getDefaults?: () => { defaultTextProviderId?: string; defaultImageProviderId?: string }
}

export type WorkspaceController = {
  generatePrompts(): Promise<void>
  cancelPrompts(): Promise<void>
  generateImages(): Promise<ActionResult>
  cancelImages(): Promise<void>
  retryGroup(index: GroupIndex): Promise<ActionResult>
  retrySplit(index: GroupIndex): Promise<void>
  toggleTile(groupIndex: number, tileIndex: number): { ok: boolean; error?: string }
  moveTile(groupIndex: number, from: number, to: number): void
  updatePrompt(index: number, patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text'>>): void
  dispose(): void
}

type RunHandle = { taskId: string; cancelled: boolean }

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

  function resolveTextProviderId(project: ProjectState): string | undefined {
    return project.settings.textProviderId ?? options.getDefaults?.().defaultTextProviderId
  }

  function resolveImageProviderId(project: ProjectState): string | undefined {
    return project.settings.imageProviderId ?? options.getDefaults?.().defaultImageProviderId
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
      updateProject(
        projectId,
        (p) => ({
          ...p,
          prompts: result.slice(0, 3).map((r, i) => ({
            id: p.prompts[i]?.id ?? `${makeTaskId('prompt')}-${i}`,
            index: i as 0 | 1 | 2,
            scene: r.scene,
            person: r.person,
            text: r.prompt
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
    patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text'>>
  ): void {
    const project = store.getState().currentProject
    if (!project || index < 0 || index > 2) return
    updateProject(project.id, (p) => ({
      ...p,
      prompts: p.prompts.map((pr, i) => (i === index ? { ...pr, ...patch } : pr))
    }))
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    unsubscribe?.()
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
    cancelPrompts,
    generateImages,
    cancelImages,
    retryGroup,
    retrySplit,
    toggleTile,
    moveTile,
    updatePrompt,
    dispose
  }
}

/** React 钩子：在 Workspace 生命周期内创建唯一控制器，卸载时释放订阅并取消进行中的任务。 */
export function useWorkspaceController(): WorkspaceController {
  const ref = useRef<WorkspaceController | null>(null)
  if (!ref.current) {
    ref.current = createWorkspaceController({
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
      getDefaults: () => {
        const s = useSettingsStore.getState().settings
        return {
          defaultTextProviderId: s.defaultTextProviderId,
          defaultImageProviderId: s.defaultImageProviderId
        }
      }
    })
  }
  useEffect(() => {
    return () => {
      ref.current?.dispose()
    }
  }, [])
  return ref.current
}
