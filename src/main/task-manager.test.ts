import { describe, expect, it } from 'vitest'
import { createTaskManager, type TaskUpdate } from './task-manager'
import { ProviderError, type GenerateImageInput } from './providers/types'

const INPUT: GenerateImageInput = { prompt: 'p', referenceImages: [], size: '1024x1024' }

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup() {
  const updates: TaskUpdate[] = []
  const calls: Array<{ providerId: string; taskId: string; signal: AbortSignal }> = []
  const deferreds = new Map<
    string,
    ReturnType<typeof deferred<{ bytes: Uint8Array; mimeType: string }>>
  >()
  const tm = createTaskManager({
    generateImage: (providerId, taskId, _input, signal) => {
      calls.push({ providerId, taskId, signal })
      const d = deferred<{ bytes: Uint8Array; mimeType: string }>()
      deferreds.set(taskId, d)
      signal.addEventListener('abort', () => {
        d.reject(new ProviderError('cancelled', '请求已取消'))
      })
      return d.promise
    },
    notify: (u) => updates.push(u)
  })
  return { tm, updates, calls, deferreds }
}

const ok = { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }

describe('task-manager', () => {
  it('runs 3 image tasks concurrently and reports running/done', async () => {
    const { tm, updates, calls, deferreds } = setup()
    const p1 = tm.startImageTask('t1', 'prov1', INPUT)
    const p2 = tm.startImageTask('t2', 'prov1', INPUT)
    const p3 = tm.startImageTask('t3', 'prov2', INPUT)

    // 第一个任务 resolve 之前，3 个都已发起
    expect(calls.map((c) => c.taskId)).toEqual(['t1', 't2', 't3'])
    expect(calls.map((c) => c.providerId)).toEqual(['prov1', 'prov1', 'prov2'])
    expect(tm.activeCount()).toBe(3)
    expect(updates.filter((u) => u.status === 'running').map((u) => u.taskId)).toEqual([
      't1',
      't2',
      't3'
    ])

    deferreds.get('t2')!.resolve(ok)
    deferreds.get('t1')!.resolve(ok)
    deferreds.get('t3')!.resolve(ok)
    const results = await Promise.all([p1, p2, p3])
    expect(results.every((r) => r.bytes.length === 3)).toBe(true)
    expect(tm.activeCount()).toBe(0)
    expect(
      updates
        .filter((u) => u.status === 'done')
        .map((u) => u.taskId)
        .sort()
    ).toEqual(['t1', 't2', 't3'])
  })

  it('cancelTask aborts one task with a cancelled error while others continue', async () => {
    const { tm, updates, calls, deferreds } = setup()
    const p1 = tm.startImageTask('t1', 'prov1', INPUT)
    const p2 = tm.startImageTask('t2', 'prov1', INPUT)
    const p3 = tm.startImageTask('t3', 'prov1', INPUT)

    expect(tm.cancelTask('t2')).toBe(true)
    expect(calls[1].signal.aborted).toBe(true)
    const err = await p2.catch((e) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect(err.code).toBe('cancelled')
    expect(updates.some((u) => u.taskId === 't2' && u.status === 'cancelled')).toBe(true)

    deferreds.get('t1')!.resolve(ok)
    deferreds.get('t3')!.resolve(ok)
    await expect(p1).resolves.toEqual(ok)
    await expect(p3).resolves.toEqual(ok)
    expect(tm.activeCount()).toBe(0)
    expect(tm.cancelTask('t2')).toBe(false)
    expect(tm.cancelTask('unknown')).toBe(false)
  })

  it('resolves cancel as cancelled even if the underlying generator resolves later', async () => {
    const updates: TaskUpdate[] = []
    let release!: (v: { bytes: Uint8Array; mimeType: string }) => void
    const tm = createTaskManager({
      generateImage: () => new Promise((res) => (release = res)),
      notify: (u) => updates.push(u)
    })
    const p = tm.startImageTask('slow', 'prov1', INPUT)
    expect(tm.cancelTask('slow')).toBe(true)
    const err = await p.catch((e) => e)
    expect(err.code).toBe('cancelled')
    release(ok)
    await new Promise((r) => setTimeout(r, 10))
    expect(updates.filter((u) => u.taskId === 'slow').map((u) => u.status)).toEqual([
      'running',
      'cancelled'
    ])
  })

  it('notifies error with message and code on failure and rejects', async () => {
    const updates: TaskUpdate[] = []
    const tm = createTaskManager({
      generateImage: async (_p, taskId) => {
        if (taskId === 'rate') throw new ProviderError('rate_limit', '请求过于频繁（HTTP 429）')
        throw new Error('boom')
      },
      notify: (u) => updates.push(u)
    })
    const e1 = await tm.startImageTask('rate', 'prov1', INPUT).catch((e) => e)
    expect(e1.message).toContain('429')
    const e2 = await tm.startImageTask('plain', 'prov1', INPUT).catch((e) => e)
    expect(e2.message).toBe('boom')
    expect(updates).toContainEqual(
      expect.objectContaining({ taskId: 'rate', status: 'error', code: 'rate_limit' })
    )
    expect(updates).toContainEqual(
      expect.objectContaining({ taskId: 'plain', status: 'error', error: 'boom' })
    )
    expect(tm.activeCount()).toBe(0)
  })

  it('rejects duplicate active taskId but allows reuse after completion', async () => {
    const { tm, deferreds } = setup()
    const p1 = tm.startImageTask('same', 'prov1', INPUT)
    await expect(tm.startImageTask('same', 'prov1', INPUT)).rejects.toThrow(/已在进行中/)
    deferreds.get('same')!.resolve(ok)
    await p1
    const p2 = tm.startImageTask('same', 'prov1', INPUT)
    deferreds.get('same')!.resolve(ok)
    await expect(p2).resolves.toEqual(ok)
  })

  it('supports generic text tasks through the same cancel mechanism', async () => {
    const updates: TaskUpdate[] = []
    let aborted = false
    const tm = createTaskManager({
      generateImage: async () => ok,
      notify: (u) => updates.push(u)
    })
    const p = tm.startTask('txt', 'prov1', 'text', (signal) => {
      return new Promise<string>((resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true
          reject(new ProviderError('cancelled', '请求已取消'))
        })
        setTimeout(() => resolve('done'), 200)
      })
    })
    expect(tm.activeCount()).toBe(1)
    tm.cancelTask('txt')
    const err = await p.catch((e) => e)
    expect(err.code).toBe('cancelled')
    expect(aborted).toBe(true)
    expect(updates.map((u) => u.status)).toEqual(['running', 'cancelled'])
  })
})
