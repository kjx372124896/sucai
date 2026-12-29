import { dirname, join } from 'node:path'
import { readJsonFile, writeJsonAtomic } from './storage/atomic-json'

export type DialogPathKey = 'product' | 'template' | 'group'

export type DialogPathStore = {
  /** 上一次在该用途下选择文件所在目录；没有记录时返回 undefined */
  getLastDir(key: DialogPathKey): Promise<string | undefined>
  /** 记住本次所选文件所在目录（持久化到用户数据目录） */
  rememberFile(key: DialogPathKey, filePath: string): Promise<void>
}

/** 记住「导入参考图 / 选择模板 / 上传本组图片」文件对话框上一次选择的目录。 */
export function createDialogPathStore(baseDir: string): DialogPathStore {
  const storePath = join(baseDir, 'dialog-paths.json')
  let cache: Record<string, string> | null = null
  let tail: Promise<unknown> = Promise.resolve()

  async function load(): Promise<Record<string, string>> {
    if (cache) return cache
    const out: Record<string, string> = {}
    try {
      const data = await readJsonFile<unknown>(storePath)
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
          if (typeof v === 'string' && v.length > 0) out[k] = v
        }
      }
    } catch {
      // 文件损坏时视为没有记录
    }
    cache = out
    return out
  }

  return {
    async getLastDir(key) {
      const data = await load()
      return data[key]
    },

    rememberFile(key, filePath) {
      if (!filePath) return Promise.resolve()
      const dir = dirname(filePath)
      const run = tail.then(async () => {
        const data = await load()
        if (data[key] === dir) return
        data[key] = dir
        try {
          await writeJsonAtomic(storePath, data)
        } catch {
          // 记住路径失败不影响导入流程
        }
      })
      tail = run
      return run
    }
  }
}
