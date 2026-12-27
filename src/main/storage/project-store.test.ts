import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createProjectStore, type ProjectStore } from './project-store'

let dir: string
let store: ProjectStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wb-projects-'))
  store = createProjectStore(dir)
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('project-store', () => {
  it('creates a project with assets/exports dirs and lists its summary', async () => {
    const state = await store.create('第一个项目')
    expect(state.id).toBeTruthy()
    expect(state.name).toBe('第一个项目')
    expect(state.schemaVersion).toBe(1)

    const summary = await store.list()
    expect(summary).toHaveLength(1)
    expect(summary[0]).toMatchObject({
      id: state.id,
      name: '第一个项目',
      updatedAt: state.updatedAt
    })

    const opened = await store.open(state.id)
    expect(opened.id).toBe(state.id)
    expect(opened.name).toBe('第一个项目')
    expect(opened.templates).toHaveLength(3)
    expect(opened.groups).toHaveLength(3)

    const { access } = await import('node:fs/promises')
    await expect(access(join(store.projectDir(state.id), 'assets'))).resolves.toBeUndefined()
    await expect(access(join(store.projectDir(state.id), 'exports'))).resolves.toBeUndefined()
  })

  it('persists saves, updates updatedAt and listing order', async () => {
    const a = await store.create('A')
    const b = await store.create('B')
    await new Promise((r) => setTimeout(r, 5))
    const saved = { ...a, name: 'A2', updatedAt: '2000-01-01T00:00:00.000Z' }
    await store.save(a.id, saved)
    const opened = await store.open(a.id)
    expect(opened.name).toBe('A2')
    expect(opened.updatedAt).not.toBe('2000-01-01T00:00:00.000Z')
    expect(Date.parse(opened.updatedAt)).toBeGreaterThan(Date.parse(a.updatedAt) - 1)

    const list = await store.list()
    expect(list[0].id).toBe(a.id)
    expect(list[0].name).toBe('A2')
    expect(list).toHaveLength(2)
    expect(list.map((p) => p.id)).toContain(b.id)
  })

  it('normalizes state before writing and records cover path', async () => {
    const p = await store.create('封面')
    await store.save(p.id, {
      ...p,
      productRefs: [
        {
          id: 'x',
          path: 'assets/x.png',
          name: 'x.png',
          mimeType: 'image/png',
          width: 10,
          height: 10,
          bytes: 100,
          order: 1
        }
      ]
    })
    const list = await store.list()
    expect(list[0].coverPath).toBe('assets/x.png')
    // 非法字段被 normalize 丢弃
    await store.save(p.id, { ...p, groups: 'broken' } as never)
    const opened = await store.open(p.id)
    expect(opened.groups).toHaveLength(3)
  })

  it('records the latest generated gif as the template cover summary', async () => {
    const p = await store.create('动图封面')
    const gif = (id: string) => ({
      id,
      path: `exports/${id}.gif`,
      name: `${id}.gif`,
      mimeType: 'image/gif',
      width: 750,
      height: 1190,
      bytes: 100
    })
    const historyEntry = (id: string, savedAt: string) => ({
      id: `hist-${id}`,
      label: '',
      savedAt,
      file: gif(id),
      width: 750,
      height: 1190,
      frameDurationMs: 2000 as const,
      outputLongEdge: 1600 as const
    })

    // 没有 GIF 时没有动图封面
    expect((await store.list())[0].gifCover).toBeUndefined()

    // 历史记录最新在前：取第一张（最后一次生成）作为封面
    await store.save(p.id, {
      ...p,
      gif: { ...p.gif, status: 'ready', file: gif('g2'), width: 750, height: 1190 },
      gifHistory: [
        historyEntry('g2', '2026-01-02T00:00:00.000Z'),
        historyEntry('g1', '2026-01-01T00:00:00.000Z')
      ]
    })
    expect((await store.list())[0].gifCover).toEqual({
      path: 'exports/g2.gif',
      width: 750,
      height: 1190,
      version: 'g2'
    })

    // 清空本轮后 gif 文件清空但历史保留，封面仍是最后一次生成的那张
    await store.save(p.id, {
      ...p,
      gif: { ...p.gif, status: 'idle', file: undefined },
      gifHistory: [historyEntry('g2', '2026-01-02T00:00:00.000Z')]
    })
    expect((await store.list())[0].gifCover?.path).toBe('exports/g2.gif')

    // 旧数据没有历史记录时退回当前合成的 GIF 文件
    await store.save(p.id, {
      ...p,
      gif: { ...p.gif, status: 'ready', file: gif('legacy'), width: 480, height: 640 },
      gifHistory: []
    })
    expect((await store.list())[0].gifCover).toEqual({
      path: 'exports/legacy.gif',
      width: 480,
      height: 640,
      version: 'legacy'
    })
  })

  it('hydrates gifCover from project.json for legacy index entries', async () => {
    const p = await store.create('旧索引')
    const file = {
      id: 'g-old',
      path: 'exports/g-old.gif',
      name: 'g-old.gif',
      mimeType: 'image/gif',
      width: 750,
      height: 1190,
      bytes: 100
    }
    await store.save(p.id, {
      ...p,
      gif: { ...p.gif, status: 'ready', file, width: 750, height: 1190 },
      gifHistory: []
    })
    // 模拟旧版本写出的 index.json：没有 gifCover 字段
    const indexPath = join(dir, 'projects', 'index.json')
    const index = JSON.parse(await readFile(indexPath, 'utf8')) as {
      projects: Array<Record<string, unknown>>
    }
    for (const item of index.projects) delete item.gifCover
    await writeFile(indexPath, JSON.stringify(index), 'utf8')

    const list = await store.list()
    expect(list[0].gifCover).toEqual({
      path: 'exports/g-old.gif',
      width: 750,
      height: 1190,
      version: 'g-old'
    })
  })

  it('serializes concurrent saves so the last one wins', async () => {
    const p = await store.create('并发')
    const saves = Array.from({ length: 15 }, (_, i) =>
      store.save(p.id, { ...p, settings: { extraInstruction: `v${i}` } })
    )
    await Promise.all(saves)
    const opened = await store.open(p.id)
    expect(opened.settings.extraInstruction).toBe('v14')
  })

  it('renames a project in project.json and index', async () => {
    const p = await store.create('旧名')
    const renamed = await store.rename(p.id, '新名')
    expect(renamed.name).toBe('新名')
    expect((await store.open(p.id)).name).toBe('新名')
    expect((await store.list())[0].name).toBe('新名')
  })

  it('removes a project directory and its index entry', async () => {
    const p = await store.create('待删')
    const keep = await store.create('保留')
    await store.remove(p.id)
    expect(await store.list()).toHaveLength(1)
    expect((await store.list())[0].id).toBe(keep.id)
    await expect(store.open(p.id)).rejects.toThrow(/项目不存在/)
    await expect(store.open(p.id)).rejects.toThrow(/项目不存在/)
  })

  it('rejects path-like ids and corrupt project files with readable errors', async () => {
    await expect(store.open('../evil')).rejects.toThrow(/项目不存在/)
    const p = await store.create('损坏')
    await writeFile(join(store.projectDir(p.id), 'project.json'), '{ broken', 'utf8')
    await expect(store.open(p.id)).rejects.toThrow(/损坏/)
    expect(await store.list()).toHaveLength(1)
  })

  it('returns an empty list when there is no index yet', async () => {
    expect(await store.list()).toEqual([])
  })
})
