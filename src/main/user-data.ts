import { cpSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'

/** 改名前的应用数据目录名（`%APPDATA%\图片工作台`）。 */
export const LEGACY_APP_DIR_NAME = '图片工作台'
/** 改名后的应用数据目录名（与 productName「素材工作台」一致）。 */
export const APP_DIR_NAME = '素材工作台'

export type MigrateDeps = {
  /** 可注入，便于测试「旧目录被占用导致重命名失败」的回退分支 */
  rename?: (from: string, to: string) => void
}

/**
 * 应用改名为「素材工作台」后的数据目录迁移：
 * 新目录不存在而旧目录存在时，优先整体重命名旧目录；
 * 若旧版本仍在运行占用目录导致重命名失败，则至少复制配置、项目与模板库等关键数据。
 * 返回是否执行了迁移。任何失败都不抛出，避免阻塞应用启动。
 */
export function migrateLegacyUserData(appDataDir: string, deps: MigrateDeps = {}): boolean {
  const current = join(appDataDir, APP_DIR_NAME)
  const legacy = join(appDataDir, LEGACY_APP_DIR_NAME)
  if (current === legacy || existsSync(current) || !existsSync(legacy)) return false
  try {
    ;(deps.rename ?? renameSync)(legacy, current)
    return true
  } catch {
    // 旧目录被占用（例如旧版应用仍在运行）时退回复制关键数据
  }
  try {
    mkdirSync(current, { recursive: true })
    for (const entry of ['config.json', 'secrets.bin', 'projects', 'templates']) {
      const src = join(legacy, entry)
      if (existsSync(src)) cpSync(src, join(current, entry), { recursive: true })
    }
    return true
  } catch {
    return false
  }
}
