import { describe, expect, it } from 'vitest'
import { createDefaultProjectState, type MediaAsset, type ProjectState } from '@shared/contracts'
import type { ProjectSummary, WorkbenchApi } from '@shared/ipc-contract'
import { createProjectStore } from './project-store'

function asset(id: string, path = `assets/${id}.png`): MediaAsset {
  return { id, path, name: `${id}.png`, mimeType: 'image/png', width: 100, height: 100, bytes: 10 }
}

function readyState(id = 'p1'): ProjectState {
  const s = createDefaultProjectState('测试项目', id, '2026-01-01T00:00:00.000Z')
  s.groups = s.groups.map((g, i) => ({
    ...g,
    status: 'ready' as const,
    result: asset(`r${i}`),
    tiles: [0, 1, 2, 3].map((n) => ({ index: n as 0 | 1 | 2 | 3, media: asset(`r${i}-${n}`) })),
    selected: [0, 1, 2]
  })) as ProjectState['groups']
  return s
}

type FakeBridge = {
  bridge: WorkbenchApi
  projects: Map<string, ProjectState>
  saves: Array<{ id: string; state: ProjectState }>
  saveImpl: (id: string, state: ProjectState) => Promise<void>
}

function createFakeBridge(initial: ProjectState[] = []): FakeBridge {
  const projects = new Map<string, ProjectState>(initial.map((p) => [p.id, structuredClone(p)]))
  const saves: FakeBridge['saves'] = []
  let saveImpl: FakeBridge['saveImpl'] = async (id, state) => {
    projects.set(id, structuredClone(state))
  }
  const summary = (p: ProjectState): ProjectSummary => ({
    id: p.id,
    name: p.name,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt
  })
  const bridge = {
    projects: {
      list: async () => [...projects.values()].map(summary),
      create: async (name: string) => {
        const p = createDefaultProjectState(name, `p${projects.size + 1}`)
        projects.set(p.id, structuredClone(p))
        return structuredClone(p)
      },
      open: async (id: string) => {
        const p = projects.get(id)
        if (!p) throw new Error('项目不存在')
        return structuredClone(p)
      },
      saveState: async (id: string, state: ProjectState) => {
        saves.push({ id, state: structuredClone(state) })
        await saveImpl(id, state)
      },
      rename: async (id: string, name: string) => {
        const p = projects.get(id)!
        p.name = name
        return structuredClone(p)
      },
      delete: async (id: string) => {
        projects.delete(id)
      }
    }
  } as unknown as WorkbenchApi
  return {
    bridge,
    projects,
    saves,
    saveImpl: (id, state) => saveImpl(id, state),
    setSaveImpl(impl: FakeBridge['saveImpl']) {
      saveImpl = impl
    }
  } as FakeBridge & { setSaveImpl(impl: FakeBridge['saveImpl']): void }
}

const tick = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('renderer project store', () => {
  it('openProject marks generating/splitting groups interrupted and saves back while keeping old data', async () => {
    const state = readyState()
    state.groups[0] = { ...state.groups[0], status: 'generating', taskId: 't0' }
    state.groups[1] = { ...state.groups[1], status: 'splitting' }
    state.gif = { ...state.gif, status: 'encoding' }
    const fake = createFakeBridge([state])
    const store = createProjectStore(fake.bridge, { debounceMs: 5 })

    await store.getState().openProject('p1')
    const s = store.getState()
    expect(s.view).toBe('workspace')
    expect(s.currentProject?.id).toBe('p1')
    expect(s.currentProject?.groups[0].status).toBe('interrupted')
    expect(s.currentProject?.groups[1].status).toBe('interrupted')
    expect(s.currentProject?.groups[0].tiles).toHaveLength(4)
    expect(s.currentProject?.groups[0].selected).toEqual([0, 1, 2])
    expect(s.currentProject?.groups[0].result?.id).toBe('r0')
    expect(s.currentProject?.groups[2].status).toBe('ready')
    expect(s.currentProject?.gif.status).toBe('failed')
    // 已保存回盘
    expect(fake.saves).toHaveLength(1)
    expect(fake.projects.get('p1')?.groups[0].status).toBe('interrupted')
  })

  it('does not re-save when opening a clean project', async () => {
    const fake = createFakeBridge([readyState()])
    const store = createProjectStore(fake.bridge, { debounceMs: 5 })
    await store.getState().openProject('p1')
    expect(fake.saves).toHaveLength(0)
  })

  it('updateState applies functional updates without losing concurrent fields', async () => {
    const fake = createFakeBridge([readyState()])
    const store = createProjectStore(fake.bridge, { debounceMs: 5 })
    await store.getState().openProject('p1')

    store.getState().updateState((p) => ({ ...p, name: '改名' }))
    store
      .getState()
      .updateState((p) => ({ ...p, settings: { ...p.settings, extraInstruction: '补充' } }))
    store.getState().updateState((p) => ({
      ...p,
      settings: { ...p.settings, extraInstruction: (p.settings.extraInstruction ?? '') + '2' }
    }))

    const cur = store.getState().currentProject!
    expect(cur.name).toBe('改名')
    expect(cur.settings.extraInstruction).toBe('补充2')
  })

  it('debounces saves and transitions saveStatus saving → saved', async () => {
    const fake = createFakeBridge([readyState()])
    const store = createProjectStore(fake.bridge, { debounceMs: 20 })
    await store.getState().openProject('p1')
    await tick(10)

    store.getState().updateState((p) => ({ ...p, name: 'A' }))
    store.getState().updateState((p) => ({ ...p, name: 'AB' }))
    expect(fake.saves).toHaveLength(0)
    await tick(45)
    expect(fake.saves).toHaveLength(1)
    expect(fake.saves[0].state.name).toBe('AB')
    expect(store.getState().saveStatus).toBe('saved')
  })

  it('immediate update flushes right away and shows saving while in flight, then saved', async () => {
    const fake = createFakeBridge([readyState()]) as FakeBridge & {
      setSaveImpl(impl: FakeBridge['saveImpl']): void
    }
    let release!: () => void
    fake.setSaveImpl(
      (id, state) =>
        new Promise<void>((resolve) => {
          release = () => {
            fake.projects.set(id, structuredClone(state))
            resolve()
          }
        })
    )
    const store = createProjectStore(fake.bridge, { debounceMs: 10_000 })
    await store.getState().openProject('p1')

    store.getState().updateState((p) => ({ ...p, name: '立即' }), { immediate: true })
    await tick(0)
    expect(store.getState().saveStatus).toBe('saving')
    expect(fake.saves).toHaveLength(1)
    release()
    await tick(0)
    expect(store.getState().saveStatus).toBe('saved')
    expect(fake.projects.get('p1')?.name).toBe('立即')
  })

  it('sets saveStatus error on failure and recovers on retrySave', async () => {
    const fake = createFakeBridge([readyState()]) as FakeBridge & {
      setSaveImpl(impl: FakeBridge['saveImpl']): void
    }
    let fail = true
    fake.setSaveImpl(async (id, state) => {
      if (fail) throw new Error("Error invoking remote method 'projects:save': Error: 磁盘已满")
      fake.projects.set(id, structuredClone(state))
    })
    const store = createProjectStore(fake.bridge, { debounceMs: 5 })
    await store.getState().openProject('p1')
    store.getState().updateState((p) => ({ ...p, name: '会失败' }), { immediate: true })
    await tick(5)
    expect(store.getState().saveStatus).toBe('error')
    expect(store.getState().saveError).toContain('磁盘已满')
    expect(store.getState().saveError).not.toContain('remote method')

    fail = false
    await store.getState().retrySave()
    expect(store.getState().saveStatus).toBe('saved')
    expect(fake.projects.get('p1')?.name).toBe('会失败')
  })

  it('saves again if state changed while a save was in flight', async () => {
    const fake = createFakeBridge([readyState()]) as FakeBridge & {
      setSaveImpl(impl: FakeBridge['saveImpl']): void
    }
    const releases: Array<() => void> = []
    fake.setSaveImpl(
      (id, state) =>
        new Promise<void>((resolve) => {
          releases.push(() => {
            fake.projects.set(id, structuredClone(state))
            resolve()
          })
        })
    )
    const store = createProjectStore(fake.bridge, { debounceMs: 10_000 })
    await store.getState().openProject('p1')
    store.getState().updateState((p) => ({ ...p, name: 'v1' }), { immediate: true })
    await tick(0)
    store.getState().updateState((p) => ({ ...p, name: 'v2' }), { immediate: true })
    await tick(0)
    expect(releases).toHaveLength(1)
    releases[0]()
    await tick(5)
    expect(releases).toHaveLength(2)
    releases[1]()
    await tick(5)
    expect(fake.projects.get('p1')?.name).toBe('v2')
    expect(store.getState().saveStatus).toBe('saved')
  })

  it('createProject, renameProject, closeProject and deleteProject update state and list', async () => {
    const fake = createFakeBridge([readyState('p9')])
    const store = createProjectStore(fake.bridge, { debounceMs: 5 })
    await store.getState().loadProjects()
    expect(store.getState().projects.map((p) => p.id)).toEqual(['p9'])

    await store.getState().createProject('新项目')
    expect(store.getState().view).toBe('workspace')
    expect(store.getState().currentProject?.name).toBe('新项目')
    const id = store.getState().currentProject!.id

    await store.getState().renameProject('重命名')
    expect(store.getState().currentProject?.name).toBe('重命名')
    expect(store.getState().projects.find((p) => p.id === id)?.name).toBe('重命名')

    await store.getState().closeProject()
    expect(store.getState().view).toBe('home')
    expect(store.getState().currentProject).toBeNull()

    await store.getState().deleteProject(id)
    expect(store.getState().projects.some((p) => p.id === id)).toBe(false)
    expect(store.getState().projects.some((p) => p.id === 'p9')).toBe(true)
  })

  it('ignores late updateState after the project was closed', async () => {
    const fake = createFakeBridge([readyState()])
    const store = createProjectStore(fake.bridge, { debounceMs: 5 })
    await store.getState().openProject('p1')
    await store.getState().closeProject()
    store.getState().updateState((p) => ({ ...p, name: '迟到' }))
    expect(store.getState().currentProject).toBeNull()
    await tick(20)
    expect(fake.saves).toHaveLength(0)
  })
  it('coalesces synchronous immediate updates into one save with the latest state', async () => {
    const fake = createFakeBridge([readyState()])
    const store = createProjectStore(fake.bridge, { debounceMs: 10_000 })
    await store.getState().openProject('p1')
    for (const i of [0, 1, 2]) {
      store.getState().updateState(
        (p) => ({
          ...p,
          groups: p.groups.map((g, gi) =>
            gi === i ? { ...g, status: 'generating' as const } : g
          ) as ProjectState['groups']
        }),
        { immediate: true }
      )
    }
    await tick(5)
    expect(fake.saves).toHaveLength(1)
    expect(fake.saves[0].state.groups.map((g) => g.status)).toEqual([
      'generating',
      'generating',
      'generating'
    ])
  })

  it('starts at the launcher home and moves between launcher, template list and workspace', async () => {
    const fake = createFakeBridge([readyState()])
    const store = createProjectStore(fake.bridge, { debounceMs: 5 })
    expect(store.getState().view).toBe('launcher')

    await store.getState().showTemplateList()
    expect(store.getState().view).toBe('home')
    expect(store.getState().projects.map((p) => p.id)).toEqual(['p1'])

    store.getState().showLauncher()
    expect(store.getState().view).toBe('launcher')

    await store.getState().openProject('p1')
    expect(store.getState().view).toBe('workspace')

    await store.getState().closeProject()
    expect(store.getState().view).toBe('home')
  })
})
