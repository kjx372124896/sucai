import { ProviderError, type GenerateImageInput } from './providers/types'
import type { TaskStatus, TaskUpdate } from '@shared/ipc-contract'

export type { TaskUpdate }

export type TaskType = 'image' | 'text'

export type ImageGenerationFn = (
  providerId: string,
  taskId: string,
  input: GenerateImageInput,
  signal: AbortSignal
) => Promise<{ bytes: Uint8Array; mimeType: string }>

export type TaskManagerDeps = {
  generateImage: ImageGenerationFn
  notify: (update: TaskUpdate) => void
}

export type TaskManager = {
  startImageTask(
    taskId: string,
    providerId: string,
    input: GenerateImageInput
  ): Promise<{ bytes: Uint8Array; mimeType: string }>
  /** 通用任务（文本提示词等），与图片任务共用取消与通知机制 */
  startTask<T>(
    taskId: string,
    providerId: string,
    type: TaskType,
    run: (signal: AbortSignal, taskId: string) => Promise<T>
  ): Promise<T>
  cancelTask(taskId: string): boolean
  activeCount(): number
}

type ActiveTask = {
  providerId: string
  type: TaskType
  aborter: AbortController
}

function cancelledError(): ProviderError {
  return new ProviderError('cancelled', '请求已取消')
}

export function createTaskManager(deps: TaskManagerDeps): TaskManager {
  const tasks = new Map<string, ActiveTask>()

  async function run<T>(
    taskId: string,
    providerId: string,
    type: TaskType,
    run: (signal: AbortSignal, taskId: string) => Promise<T>
  ): Promise<T> {
    if (tasks.has(taskId)) {
      throw new Error('该任务已在进行中，请勿重复提交')
    }
    const aborter = new AbortController()
    tasks.set(taskId, { providerId, type, aborter })
    deps.notify({ taskId, status: 'running' })

    // 取消时立即以 cancelled 拒绝，不等待底层请求收尾
    let onAbort: (() => void) | undefined
    const cancelPromise = new Promise<never>((_, reject) => {
      onAbort = () => reject(cancelledError())
      if (aborter.signal.aborted) onAbort()
      else aborter.signal.addEventListener('abort', onAbort, { once: true })
    })
    cancelPromise.catch(() => undefined)

    try {
      const work = run(aborter.signal, taskId)
      // 避免取消后底层 promise 的迟到拒绝变成未处理异常
      work.catch(() => undefined)
      const result = await Promise.race([work, cancelPromise])
      deps.notify({ taskId, status: 'done' })
      return result
    } catch (err) {
      if (aborter.signal.aborted || (err instanceof ProviderError && err.code === 'cancelled')) {
        deps.notify({ taskId, status: 'cancelled', error: '请求已取消', code: 'cancelled' })
        throw err instanceof ProviderError && err.code === 'cancelled' ? err : cancelledError()
      }
      const code = err instanceof ProviderError ? err.code : undefined
      const message = err instanceof Error && err.message ? err.message : '任务执行失败'
      const update: TaskUpdate = { taskId, status: 'error', error: message }
      if (code) update.code = code
      deps.notify(update)
      throw err
    } finally {
      if (onAbort) aborter.signal.removeEventListener('abort', onAbort)
      const current = tasks.get(taskId)
      if (current && current.aborter === aborter) tasks.delete(taskId)
    }
  }

  return {
    startImageTask(taskId, providerId, input) {
      return run(taskId, providerId, 'image', (signal) =>
        deps.generateImage(providerId, taskId, input, signal)
      )
    },

    startTask(taskId, providerId, type, fn) {
      return run(taskId, providerId, type, (signal) => fn(signal, taskId))
    },

    cancelTask(taskId: string): boolean {
      const task = tasks.get(taskId)
      if (!task) return false
      task.aborter.abort()
      return true
    },

    activeCount(): number {
      return tasks.size
    }
  }
}

export type TaskStatusName = TaskStatus
