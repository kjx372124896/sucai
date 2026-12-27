import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isValidMask, type TemplateMask } from '@shared/contracts'
import { readJsonFile, writeJsonAtomic } from './atomic-json'
import { resolveWithinRoot } from './media-path'

export type TemplateLibraryEntry = {
  id: string
  hash: string
  name: string
  imageFile: string
  width: number
  height: number
  masks: TemplateMask[]
  textMask?: TemplateMask
  updatedAt: string
}

export type UpsertTemplateInput = {
  hash: string
  name: string
  imageBytes: Uint8Array
  ext: 'png' | 'jpg' | 'jpeg' | 'webp'
  width: number
  height: number
}

export type TemplateLibrary = {
  findByHash(hash: string): Promise<TemplateLibraryEntry | null>
  upsertFromImage(input: UpsertTemplateInput): Promise<TemplateLibraryEntry>
  saveMasks(hash: string, masks: TemplateMask[], textMask?: TemplateMask): Promise<void>
  list(): Promise<TemplateLibraryEntry[]>
  remove(id: string): Promise<void>
  imagePath(entry: TemplateLibraryEntry): string
}

type TemplateIndex = { entries: TemplateLibraryEntry[] }

const ALLOWED_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp'])

function cloneEntry(entry: TemplateLibraryEntry): TemplateLibraryEntry {
  const clone: TemplateLibraryEntry = { ...entry, masks: entry.masks.map((m) => ({ ...m })) }
  if (entry.textMask) clone.textMask = { ...entry.textMask }
  return clone
}

function validateTextMask(textMask: unknown): TemplateMask {
  if (typeof textMask !== 'object' || textMask === null || !isValidMask(textMask as TemplateMask)) {
    throw new Error('保存模板库蒙版失败：文字蒙版数据不合法')
  }
  const mask = textMask as TemplateMask
  return { x: mask.x, y: mask.y, width: mask.width, height: mask.height, radius: mask.radius }
}

function validateMasks(masks: unknown): TemplateMask[] {
  if (!Array.isArray(masks) || masks.length !== 3) {
    throw new Error('保存模板库蒙版失败：需要恰好 3 个蒙版')
  }
  const out: TemplateMask[] = []
  for (const m of masks) {
    if (typeof m !== 'object' || m === null) {
      throw new Error('保存模板库蒙版失败：蒙版数据不合法')
    }
    const mask = m as TemplateMask
    if (!isValidMask(mask)) throw new Error('保存模板库蒙版失败：蒙版数据不合法')
    out.push({
      x: mask.x,
      y: mask.y,
      width: mask.width,
      height: mask.height,
      radius: mask.radius
    })
  }
  return out
}

export function createTemplateLibrary(baseDir: string): TemplateLibrary {
  const indexPath = join(baseDir, 'index.json')

  let tail: Promise<unknown> = Promise.resolve()
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task)
    tail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  async function readEntries(): Promise<TemplateLibraryEntry[]> {
    const raw = await readJsonFile<TemplateIndex>(indexPath)
    if (!raw || !Array.isArray(raw.entries)) return []
    return raw.entries.filter(
      (e): e is TemplateLibraryEntry =>
        !!e &&
        typeof e.id === 'string' &&
        typeof e.hash === 'string' &&
        typeof e.imageFile === 'string'
    )
  }

  async function writeEntries(entries: TemplateLibraryEntry[]): Promise<void> {
    await writeJsonAtomic(indexPath, { entries } satisfies TemplateIndex)
  }

  function imagePath(entry: TemplateLibraryEntry): string {
    const full = resolveWithinRoot(baseDir, entry.imageFile)
    if (!full) throw new Error('非法的模板文件路径')
    return full
  }

  return {
    imagePath,

    async findByHash(hash: string): Promise<TemplateLibraryEntry | null> {
      await tail
      const entries = await readEntries()
      const found = entries.find((e) => e.hash === hash)
      return found ? cloneEntry(found) : null
    },

    upsertFromImage(input: UpsertTemplateInput): Promise<TemplateLibraryEntry> {
      return enqueue(async () => {
        if (!input.hash) throw new Error('保存模板库失败：缺少图片哈希')
        if (!ALLOWED_EXTS.has(input.ext)) throw new Error('保存模板库失败：不支持的图片格式')
        if (!(input.imageBytes instanceof Uint8Array) || input.imageBytes.length === 0) {
          throw new Error('保存模板库失败：图片内容为空')
        }
        const entries = await readEntries()
        const existing = entries.find((e) => e.hash === input.hash)
        if (existing) return cloneEntry(existing)

        const id = randomUUID()
        const imageFile = `${id}.${input.ext}`
        await mkdir(baseDir, { recursive: true })
        await writeFile(join(baseDir, imageFile), input.imageBytes)

        const entry: TemplateLibraryEntry = {
          id,
          hash: input.hash,
          name: input.name || imageFile,
          imageFile,
          width: input.width,
          height: input.height,
          masks: [],
          updatedAt: new Date().toISOString()
        }
        entries.push(entry)
        await writeEntries(entries)
        return cloneEntry(entry)
      })
    },

    saveMasks(hash: string, masks: TemplateMask[], textMask?: TemplateMask): Promise<void> {
      return enqueue(async () => {
        const valid = validateMasks(masks)
        const validText = textMask === undefined ? undefined : validateTextMask(textMask)
        const entries = await readEntries()
        const idx = entries.findIndex((e) => e.hash === hash)
        if (idx < 0) throw new Error('模板库中不存在该模板，无法保存蒙版')
        entries[idx] = {
          ...entries[idx],
          masks: valid,
          ...(validText ? { textMask: validText } : {}),
          updatedAt: new Date().toISOString()
        }
        await writeEntries(entries)
      })
    },

    async list(): Promise<TemplateLibraryEntry[]> {
      await tail
      const entries = await readEntries()
      return entries
        .map(cloneEntry)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
    },

    remove(id: string): Promise<void> {
      return enqueue(async () => {
        const entries = await readEntries()
        const entry = entries.find((e) => e.id === id)
        if (!entry) return
        try {
          await rm(imagePath(entry), { force: true })
        } catch {
          // 图片已不在时仍移除索引
        }
        await writeEntries(entries.filter((e) => e.id !== id))
      })
    }
  }
}
