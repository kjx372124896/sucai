import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { markInterruptedTasks, type ProjectState } from '@shared/contracts'
import type { ProjectSummary, WorkbenchApi } from '@shared/ipc-contract'
import { getBridge, ipcErrorMessage } from '../lib/bridge'

export type SaveStatus = 'saved' | 'saving' | 'error'
/** launcher = 图标首页；home = 动图模板列表/创建页；workspace = 模板操作页 */
export type ProjectView = 'launcher' | 'home' | 'workspace'

export type ProjectStoreState = {
  currentProject: ProjectState | null
  projects: ProjectSummary[]
  saveStatus: SaveStatus
  saveError?: string
  view: ProjectView
  busy: boolean
  error?: string

  loadProjects(): Promise<void>
  /** 从图标首页进入「动图」：切到模板列表页并刷新列表 */
  showTemplateList(): Promise<void>
  /** 返回图标首页 */
  showLauncher(): void
  createProject(name: string): Promise<void>
  openProject(id: string): Promise<void>
  closeProject(): Promise<void>
  renameProject(name: string): Promise<void>
  deleteProject(id: string): Promise<void>
  updateState(
    updater: (state: ProjectState) => ProjectState,
    options?: { immediate?: boolean }
  ): void
  setSaveStatus(status: SaveStatus, error?: string): void
  flushSave(): Promise<void>
  retrySave(): Promise<void>
}

/**
 * 创建项目状态仓库（与 React 解耦，便于在 Node 中注入 fake bridge 测试）。
 * 状态变更后 300ms 防抖落盘；任务状态变化可立即 flush。
 */
export function createProjectStore(
  bridge: WorkbenchApi,
  options: { debounceMs?: number } = {}
): StoreApi<ProjectStoreState> {
  const debounceMs = options.debounceMs ?? 300
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let savingPromise: Promise<void> | null = null
  let saveAgain = false
  let dirty = false

  return createStore<ProjectStoreState>((set, get) => {
    function clearTimer(): void {
      if (saveTimer) {
        clearTimeout(saveTimer)
        saveTimer = null
      }
    }

    function scheduleSave(immediate: boolean): void {
      if (!get().currentProject) return
      clearTimer()
      // immediate 也放到下一个宏任务：同一轮里连续发生的多次状态变化（如 3 组同时开始生成）
      // 会合并为一次保存，避免只落盘了中间快照
      saveTimer = setTimeout(
        () => {
          saveTimer = null
          void flushSave()
        },
        immediate ? 0 : debounceMs
      )
    }

    async function flushSave(): Promise<void> {
      clearTimer()
      if (savingPromise) {
        saveAgain = true
        return savingPromise
      }
      const project = get().currentProject
      if (!project || !dirty) return
      dirty = false

      set({ saveStatus: 'saving', saveError: undefined })
      const run = (async () => {
        try {
          await bridge.projects.saveState(project.id, project)
        } catch (err) {
          savingPromise = null
          dirty = true
          if (get().currentProject?.id === project.id) {
            set({ saveStatus: 'error', saveError: ipcErrorMessage(err) })
          }
          return
        }
        savingPromise = null
        const latest = get().currentProject
        if (latest && latest !== project) {
          dirty = true
          saveAgain = true
        }
        if (latest?.id === project.id) {
          set({ saveStatus: saveAgain ? 'saving' : 'saved', saveError: undefined })
        }
        if (latest === null) dirty = false
        if (saveAgain) {
          saveAgain = false
          await flushSave()
        }
      })()
      savingPromise = run
      return run
    }

    return {
      currentProject: null,
      projects: [],
      saveStatus: 'saved',
      saveError: undefined,
      view: 'launcher',
      busy: false,
      error: undefined,

      async loadProjects(): Promise<void> {
        try {
          const projects = await bridge.projects.list()
          set({ projects })
        } catch (err) {
          set({ error: ipcErrorMessage(err) })
        }
      },

      async showTemplateList(): Promise<void> {
        set({ view: 'home', error: undefined })
        await get().loadProjects()
      },

      showLauncher(): void {
        set({ view: 'launcher' })
      },

      async createProject(name: string): Promise<void> {
        set({ busy: true, error: undefined })
        try {
          const created = await bridge.projects.create(name)
          dirty = false
          set({
            currentProject: created,
            view: 'workspace',
            saveStatus: 'saved',
            saveError: undefined,
            busy: false
          })
          await get().loadProjects()
        } catch (err) {
          set({ busy: false, error: ipcErrorMessage(err) })
        }
      },

      async openProject(id: string): Promise<void> {
        set({ busy: true, error: undefined })
        try {
          if (get().currentProject) await flushSave()
          const raw = await bridge.projects.open(id)
          const restored = markInterruptedTasks(raw)
          if (restored !== raw) {
            try {
              await bridge.projects.saveState(id, restored)
            } catch {
              // 中断标记回写失败不阻断打开，仍按 interrupted 展示
            }
          }
          dirty = false
          set({
            currentProject: restored,
            view: 'workspace',
            saveStatus: 'saved',
            saveError: undefined,
            busy: false
          })
          const items = get().projects
          if (items.some((p) => p.id === restored.id)) {
            set({
              projects: items.map((p) =>
                p.id === restored.id
                  ? { ...p, name: restored.name, updatedAt: restored.updatedAt }
                  : p
              )
            })
          }
        } catch (err) {
          set({ busy: false, error: ipcErrorMessage(err) })
        }
      },

      async closeProject(): Promise<void> {
        await flushSave()
        clearTimer()
        set({ currentProject: null, view: 'home', saveStatus: 'saved', saveError: undefined })
        await get().loadProjects()
      },

      async renameProject(name: string): Promise<void> {
        const cur = get().currentProject
        const trimmed = name.trim()
        if (!cur || !trimmed || trimmed === cur.name) return
        try {
          await flushSave()
          const renamed = await bridge.projects.rename(cur.id, trimmed)
          const latest = get().currentProject
          if (latest?.id === cur.id) {
            set({ currentProject: { ...latest, name: renamed.name, updatedAt: renamed.updatedAt } })
          }
          await get().loadProjects()
        } catch (err) {
          set({ error: ipcErrorMessage(err) })
        }
      },

      async deleteProject(id: string): Promise<void> {
        try {
          if (get().currentProject?.id === id) clearTimer()
          await bridge.projects.delete(id)
          if (get().currentProject?.id === id) {
            set({ currentProject: null, view: 'home' })
          }
          await get().loadProjects()
        } catch (err) {
          set({ error: ipcErrorMessage(err) })
        }
      },

      updateState(updater, updateOptions): void {
        const cur = get().currentProject
        if (!cur) return
        let next: ProjectState
        try {
          next = updater(cur)
        } catch {
          return
        }
        if (!next || next === cur) return
        dirty = true
        set({ currentProject: next })
        scheduleSave(updateOptions?.immediate === true)
      },

      setSaveStatus(status: SaveStatus, error?: string): void {
        set({ saveStatus: status, saveError: error })
      },

      flushSave,

      async retrySave(): Promise<void> {
        await flushSave()
      }
    }
  })
}

let browserStore: StoreApi<ProjectStoreState> | null = null

/** 渲染进程中唯一的项目仓库（首次访问时绑定 window.workbench）。 */
export function getProjectStore(): StoreApi<ProjectStoreState> {
  if (!browserStore) browserStore = createProjectStore(getBridge(), { debounceMs: 300 })
  return browserStore
}

export function useProjectStore<T>(selector: (state: ProjectStoreState) => T): T {
  return useStore(getProjectStore(), selector)
}
