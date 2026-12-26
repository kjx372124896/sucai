import { realpathSync } from 'node:fs'
import { resolve, relative, isAbsolute, sep } from 'node:path'

const DECODE_SAFE = (seg: string): string | null => {
  try {
    return decodeURIComponent(seg)
  } catch {
    return null
  }
}

/**
 * 将安全的相对路径解析到 root 之内；拒绝绝对路径、反斜杠、空段、`.`/`..`（含 URL 编码形式）、
 * NUL 字符以及已存在目标的符号链接逃逸。非法返回 null。
 */
export function resolveWithinRoot(root: string, relPath: string): string | null {
  if (typeof relPath !== 'string' || relPath.length === 0) return null
  if (relPath.includes('\0') || relPath.includes('\\')) return null
  if (relPath.startsWith('/') || /^[a-zA-Z]:/.test(relPath)) return null

  const segments = relPath.split('/')
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') return null
    const decoded = DECODE_SAFE(seg)
    if (decoded === null) return null
    if (
      decoded === '' ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      decoded.includes('\0') ||
      decoded.includes('%')
    ) {
      return null
    }
  }

  const rootAbs = resolve(root)
  const full = resolve(rootAbs, ...segments)
  const rel = relative(rootAbs, full)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null
  if (rel.split(sep).includes('..')) return null

  // 目标已存在时检查符号链接逃逸（不存在的路径交由调用方处理 404）
  try {
    const realRoot = realpathSync(rootAbs)
    const realFull = realpathSync(full)
    const realRel = relative(realRoot, realFull)
    if (realRel === '' || realRel.startsWith('..') || isAbsolute(realRel)) return null
  } catch {
    // ENOENT 等：保持词法解析结果
  }
  return full
}

/**
 * 解析自定义协议路径：`project/<path>` → allowedRoots[0]，`template/<path>` → allowedRoots[1]。
 * 任何越权、未知前缀或缺失根目录返回 null。
 */
export function resolveMediaPath(allowedRoots: string[], urlPath: string): string | null {
  if (typeof urlPath !== 'string' || urlPath.length === 0) return null
  if (urlPath.includes('\0') || urlPath.includes('\\') || urlPath.startsWith('/')) return null
  if (/^[a-zA-Z]:/.test(urlPath)) return null

  const slash = urlPath.indexOf('/')
  if (slash <= 0 || slash === urlPath.length - 1) return null
  const prefix = urlPath.slice(0, slash)
  const rest = urlPath.slice(slash + 1)

  let root: string | undefined
  if (prefix === 'project') root = allowedRoots[0]
  else if (prefix === 'template') root = allowedRoots[1]
  else return null
  if (!root) return null

  return resolveWithinRoot(root, rest)
}
