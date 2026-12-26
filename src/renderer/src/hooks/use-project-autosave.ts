import { useEffect } from 'react'
import { getProjectStore } from '../stores/project-store'

/**
 * 自动保存的生命周期钩子：
 * - 状态变更由 store 内部 300ms 防抖落盘；
 * - 窗口关闭前尽力 flush 一次；
 * - 任务状态变化（组状态 / GIF 状态）由控制器以 immediate 方式立即 flush。
 */
export function useProjectAutosave(): void {
  useEffect(() => {
    const store = getProjectStore()
    const onBeforeUnload = (): void => {
      void store.getState().flushSave()
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') void store.getState().flushSave()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
}
