type EventTargetLike = Pick<Window, 'addEventListener' | 'removeEventListener'>

/**
 * 阻止窗口级拖放默认行为：把文件拖到页面任意位置（而非导入拖放区）时，
 * Chromium 默认会导航到被拖入的文件，导致工作台界面被替换、预加载桥暴露给外部文档。
 * 拖放区自身的 onDrop 仍先于冒泡到此处的监听器执行，导入流程不受影响。
 */
export function installWindowDropGuard(target: EventTargetLike): () => void {
  const prevent = (event: Event): void => {
    event.preventDefault()
  }
  target.addEventListener('dragover', prevent)
  target.addEventListener('drop', prevent)
  return () => {
    target.removeEventListener('dragover', prevent)
    target.removeEventListener('drop', prevent)
  }
}
