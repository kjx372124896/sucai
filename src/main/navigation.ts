export type NavigationPolicy = {
  /** 打包/生产入口文件的 file:// URL */
  appFileUrl: string
  /** 开发模式 Vite dev server 地址；存在时只允许导航到它 */
  devUrl?: string
}

function normalizePathname(pathname: string): string {
  let decoded = pathname
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    // 非法转义时保留原始 pathname
  }
  return process.platform === 'win32' ? decoded.toLowerCase() : decoded
}

function sameEntry(target: URL, allowed: URL, ignorePathCase: boolean): boolean {
  if (target.protocol !== allowed.protocol || target.host !== allowed.host) return false
  if (target.search !== allowed.search) return false
  const a = ignorePathCase ? normalizePathname(target.pathname) : target.pathname
  const b = ignorePathCase ? normalizePathname(allowed.pathname) : allowed.pathname
  return a === b
}

/**
 * 仅允许顶层导航到应用自身入口：
 * - 开发模式（给出 devUrl）：只允许同源、同入口路径的 dev server 地址；
 * - 否则只允许精确的打包入口 index.html（忽略 hash，Windows 下路径不区分大小写并统一解码）。
 * 其余一律拒绝，避免任意 file:// 页面替换主窗口并拿到预加载 API。
 */
export function isAllowedNavigationUrl(rawUrl: string, policy: NavigationPolicy): boolean {
  let target: URL
  try {
    target = new URL(rawUrl)
  } catch {
    return false
  }
  if (policy.devUrl) {
    try {
      return sameEntry(target, new URL(policy.devUrl), false)
    } catch {
      return false
    }
  }
  try {
    const app = new URL(policy.appFileUrl)
    if (app.protocol !== 'file:' || target.protocol !== 'file:') return false
    return sameEntry(target, app, process.platform === 'win32')
  } catch {
    return false
  }
}
