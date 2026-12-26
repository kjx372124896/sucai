import type { WorkbenchApi } from '@shared/ipc-contract'

/** 获取 preload 暴露的类型化桌面桥接。 */
export function getBridge(): WorkbenchApi {
  const wb = typeof window !== 'undefined' ? window.workbench : undefined
  if (!wb) throw new Error('桌面桥接不可用：请通过桌面应用启动')
  return wb
}

/** 去掉 Electron IPC 包装前缀，得到主进程抛出的可读消息。 */
export function ipcErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const cleaned = raw
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
    .trim()
  return cleaned || '操作失败'
}
