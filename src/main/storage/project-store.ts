import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createDefaultProjectState,
  normalizeProjectState,
  type ProjectState
} from '@shared/contracts'
import { readJsonFile, writeJsonAtomic } from './atomic-json'

export type ProjectSummary = {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  /** 相对项目目录的封面路径 */
  coverPath?: string
}

type ProjectsIndex = { projects: ProjectSummary[] }

export type ProjectStore = {
  list(): Promise<ProjectSummary[]>
  create(name: string): Promise<ProjectState>
  open(id: string): Promise<ProjectState>
  save(id: string, state: ProjectState): Promise<void>
  rename(id: string, name: string): Promise<ProjectState>
  remove(id: string): Promise<void>
  projectDir(id: string): string
}

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

function isValidProjectId(id: string): boolean {
  return typeof id === 'string' && PROJECT_ID_RE.test(id)
}

function coverPathOf(state: ProjectState): string | undefined {
  return state.productRefs[0]?.path ?? state.templates.find((t) => t.media)?.media?.path
}

export function createProjectStore(baseDir: string): ProjectStore {
  const projectsRoot = join(baseDir, 'projects')
  const indexPath = join(projectsRoot, 'index.json')

  // 串行队列：所有写操作依次执行，避免并发保存互相覆盖
  let tail: Promise<unknown> = Promise.resolve()
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task)
    tail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  function projectDir(id: string): string {
    return join(projectsRoot, id)
  }

  function projectFile(id: string): string {
    return join(projectDir(id), 'project.json')
  }

  async function readIndex(): Promise<ProjectSummary[]> {
    const raw = await readJsonFile<ProjectsIndex>(indexPath)
    if (!raw || !Array.isArray(raw.projects)) return []
    return raw.projects.filter(
      (p): p is ProjectSummary =>
        !!p && typeof p.id === 'string' && typeof p.name === 'string' && isValidProjectId(p.id)
    )
  }

  async function writeIndex(projects: ProjectSummary[]): Promise<void> {
    await writeJsonAtomic(indexPath, { projects } satisfies ProjectsIndex)
  }

  async function upsertSummary(state: ProjectState): Promise<void> {
    const projects = await readIndex()
    const summary: ProjectSummary = {
      id: state.id,
      name: state.name,
      createdAt: state.createdAt,
      updatedAt: state.updatedAt
    }
    const cover = coverPathOf(state)
    if (cover) summary.coverPath = cover
    const idx = projects.findIndex((p) => p.id === state.id)
    if (idx >= 0) projects[idx] = summary
    else projects.push(summary)
    await writeIndex(projects)
  }

  async function readProject(id: string): Promise<ProjectState> {
    if (!isValidProjectId(id)) throw new Error('项目不存在')
    let raw: unknown
    try {
      raw = await readJsonFile(projectFile(id))
    } catch {
      throw new Error(`项目文件损坏，无法读取：${id}`)
    }
    if (raw === null) throw new Error('项目不存在')
    const state = normalizeProjectState(raw)
    state.id = id
    return state
  }

  async function writeProject(state: ProjectState): Promise<ProjectState> {
    const next: ProjectState = {
      ...normalizeProjectState(state),
      id: state.id,
      schemaVersion: 1,
      updatedAt: new Date().toISOString()
    }
    await mkdir(join(projectDir(next.id), 'assets'), { recursive: true })
    await mkdir(join(projectDir(next.id), 'exports'), { recursive: true })
    await writeJsonAtomic(projectFile(next.id), next)
    await upsertSummary(next)
    return next
  }

  /** 等待进行中的写操作完成，保证读操作看到一致状态。 */
  async function settled(): Promise<void> {
    await tail
  }

  return {
    projectDir,

    async list(): Promise<ProjectSummary[]> {
      await settled()
      const projects = await readIndex()
      return projects.sort((a, b) =>
        a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0
      )
    },

    create(name: string): Promise<ProjectState> {
      return enqueue(async () => {
        const id = randomUUID()
        const trimmed = (name ?? '').trim() || '未命名项目'
        const state = createDefaultProjectState(trimmed, id)
        await mkdir(join(projectDir(id), 'assets'), { recursive: true })
        await mkdir(join(projectDir(id), 'exports'), { recursive: true })
        await writeJsonAtomic(projectFile(id), state)
        await upsertSummary(state)
        return state
      })
    },

    async open(id: string): Promise<ProjectState> {
      await settled()
      return readProject(id)
    },

    save(id: string, state: ProjectState): Promise<void> {
      return enqueue(async () => {
        if (!isValidProjectId(id)) throw new Error('项目不存在')
        const raw = await readJsonFile(projectFile(id)).catch(() => {
          throw new Error(`项目文件损坏，无法读取：${id}`)
        })
        if (raw === null) throw new Error('项目不存在')
        await writeProject({ ...state, id })
      })
    },

    rename(id: string, name: string): Promise<ProjectState> {
      return enqueue(async () => {
        const state = await readProject(id)
        const trimmed = (name ?? '').trim()
        if (!trimmed) throw new Error('项目名不能为空')
        return writeProject({ ...state, name: trimmed })
      })
    },

    remove(id: string): Promise<void> {
      return enqueue(async () => {
        if (!isValidProjectId(id)) throw new Error('项目不存在')
        await rm(projectDir(id), { recursive: true, force: true })
        const projects = await readIndex()
        await writeIndex(projects.filter((p) => p.id !== id))
      })
    }
  }
}
