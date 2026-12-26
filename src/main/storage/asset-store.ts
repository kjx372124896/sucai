import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { imageSize } from 'image-size'
import type { MediaAsset } from '@shared/contracts'
import { resolveWithinRoot } from './media-path'
import type { ProjectStore } from './project-store'

export type ImportImageOptions = {
  role?: 'product' | 'template'
  /** 覆盖单文件大小上限（字节），测试与内部使用 */
  maxBytes?: number
}

export type ImportedImage = { asset: MediaAsset; sha256: string }

export type AssetStore = {
  importImage(
    projectId: string,
    sourcePath: string,
    options?: ImportImageOptions
  ): Promise<ImportedImage>
  saveBytes(
    projectId: string,
    bytes: Uint8Array,
    ext: 'png' | 'gif' | 'jpg' | 'webp',
    dest: 'assets' | 'exports',
    name?: string
  ): Promise<MediaAsset>
  readFileBytes(projectId: string, relativePath: string): Promise<Uint8Array>
}

export const DEFAULT_MAX_IMPORT_BYTES = 50 * 1024 * 1024

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
}

const SAVE_EXT_MIME: Record<'png' | 'gif' | 'jpg' | 'webp', string> = {
  png: 'image/png',
  gif: 'image/gif',
  jpg: 'image/jpeg',
  webp: 'image/webp'
}

const ALLOWED_DETECTED_TYPES = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])
const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const SAFE_FILE_NAME_RE = /^[A-Za-z0-9._\-\u4e00-\u9fa5 ]+$/

function detectImage(bytes: Uint8Array): { width: number; height: number; type: string } {
  try {
    const info = imageSize(bytes)
    const width = info.width ?? 0
    const height = info.height ?? 0
    const type = (info.type ?? '').toLowerCase()
    if (width > 0 && height > 0 && ALLOWED_DETECTED_TYPES.has(type)) {
      return { width, height, type }
    }
  } catch {
    // 落到统一错误
  }
  throw new Error('无法识别的图片文件：仅支持 PNG、JPG、WebP 图片')
}

export function createAssetStore(_baseDir: string, projectStore: ProjectStore): AssetStore {
  async function ensureProjectDir(projectId: string): Promise<string> {
    if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) {
      throw new Error('项目不存在')
    }
    const dir = projectStore.projectDir(projectId)
    try {
      await access(join(dir, 'project.json'))
    } catch {
      throw new Error('项目不存在')
    }
    return dir
  }

  return {
    async importImage(projectId, sourcePath, options) {
      const projectDir = await ensureProjectDir(projectId)
      const ext = extname(sourcePath).slice(1).toLowerCase()
      const mimeType = MIME_BY_EXT[ext]
      if (!mimeType || !['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
        throw new Error('不支持的图片格式：仅支持 PNG、JPG、WebP')
      }
      let info
      try {
        info = await stat(sourcePath)
      } catch {
        throw new Error('图片文件不存在或无法读取')
      }
      if (!info.isFile()) throw new Error('图片文件不存在或无法读取')
      const maxBytes = options?.maxBytes ?? DEFAULT_MAX_IMPORT_BYTES
      if (info.size > maxBytes) {
        throw new Error(
          `图片文件超过大小上限（最大 ${Math.max(1, Math.round(maxBytes / 1024 / 1024))} MB）`
        )
      }
      const bytes = new Uint8Array(await readFile(sourcePath))
      if (bytes.length === 0) throw new Error('无法识别的图片文件：文件内容为空')
      const { width, height, type } = detectImage(bytes)
      if (type === 'gif') throw new Error('不支持的图片格式：仅支持 PNG、JPG、WebP')

      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const id = randomUUID()
      const relPath = `assets/${id}.${ext}`
      await mkdir(join(projectDir, 'assets'), { recursive: true })
      await writeFile(join(projectDir, relPath), bytes)

      const asset: MediaAsset = {
        id,
        path: relPath,
        name: basename(sourcePath),
        mimeType,
        width,
        height,
        bytes: bytes.length,
        sha256
      }
      return { asset, sha256 }
    },

    async saveBytes(projectId, bytes, ext, dest, name) {
      const projectDir = await ensureProjectDir(projectId)
      if (ext !== 'png' && ext !== 'gif' && ext !== 'jpg' && ext !== 'webp') {
        throw new Error('不支持的文件类型：仅支持 png / gif / jpg / webp')
      }
      if (dest !== 'assets' && dest !== 'exports') {
        throw new Error('非法的保存位置')
      }
      if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
        throw new Error('无法识别的图片数据：内容为空')
      }
      const { width, height } = detectImage(bytes)
      const id = randomUUID()

      let fileName: string
      if (name !== undefined && name !== '') {
        if (
          typeof name !== 'string' ||
          name.length > 120 ||
          name.includes('/') ||
          name.includes('\\') ||
          name.includes('..') ||
          !SAFE_FILE_NAME_RE.test(name)
        ) {
          throw new Error('非法的文件名')
        }
        fileName = name.toLowerCase().endsWith(`.${ext}`) ? name : `${name}.${ext}`
      } else {
        fileName = `${id}.${ext}`
      }

      const dir = join(projectDir, dest)
      await mkdir(dir, { recursive: true })
      // 避免覆盖同名文件
      let candidate = fileName
      const stem = fileName.slice(0, fileName.length - ext.length - 1)
      for (let n = 1; n < 1000; n++) {
        try {
          await access(join(dir, candidate))
          candidate = `${stem}-${n}.${ext}`
        } catch {
          break
        }
      }
      const relPath = `${dest}/${candidate}`
      await writeFile(join(dir, candidate), bytes)

      return {
        id,
        path: relPath,
        name: candidate,
        mimeType: SAVE_EXT_MIME[ext],
        width,
        height,
        bytes: bytes.length
      }
    },

    async readFileBytes(projectId, relativePath) {
      const projectDir = await ensureProjectDir(projectId)
      const full = resolveWithinRoot(projectDir, relativePath)
      if (!full) throw new Error('非法的文件路径')
      try {
        return new Uint8Array(await readFile(full))
      } catch {
        throw new Error(`素材文件缺失：${relativePath}`)
      }
    }
  }
}
