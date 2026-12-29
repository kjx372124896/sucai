import { z } from 'zod'
import { isValidMask } from './contracts'
import type {
  MediaAsset,
  ProjectState,
  PromptDraftInput,
  ProviderSaveInput,
  PublicProviderConfig,
  TemplateMask
} from './contracts'
import { zodSchemas } from './schemas'

/** IPC 通道名常量（主进程与 preload 共用）。 */
export const IPC = {
  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsOpen: 'projects:open',
  projectsSave: 'projects:save',
  projectsRename: 'projects:rename',
  projectsDelete: 'projects:delete',
  assetsImportImages: 'assets:importImages',
  assetsSaveBytes: 'assets:saveBytes',
  templatesFindByHash: 'templates:findByHash',
  templatesUpsert: 'templates:upsert',
  templatesSaveMasks: 'templates:saveMasks',
  templatesList: 'templates:list',
  templatesRemove: 'templates:remove',
  providersGeneratePrompts: 'providers:generatePrompts',
  providersGenerateImage: 'providers:generateImage',
  providersCancelTask: 'providers:cancelTask',
  settingsGetPublic: 'settings:getPublic',
  settingsSave: 'settings:save',
  filesRevealInFolder: 'files:revealInFolder',
  filesSaveAs: 'files:saveAs'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

/** 主进程 → 渲染进程的任务状态推送事件名 */
export const TASK_UPDATE_EVENT = 'task:update'

export type TaskStatus = 'running' | 'done' | 'error' | 'cancelled'

export type TaskUpdate = {
  taskId: string
  status: TaskStatus
  error?: string
  code?: string
}

/* ------------------------------------------------------------------ */
/* 跨进程共享的传输类型                                                   */
/* ------------------------------------------------------------------ */

/** 模板最新一次生成的成品 GIF，用于首页模板卡片的动图封面。 */
export type ProjectGifCover = {
  /** 相对项目目录的路径（exports/xxx.gif） */
  path: string
  width: number
  height: number
  /** 用于绕过图片缓存（GIF 文件 id） */
  version: string
}

export type ProjectSummary = {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  coverPath?: string
  /** 最后一次生成的成品 GIF；模板还没有生成过 GIF 时缺省 */
  gifCover?: ProjectGifCover
}

export type ImportedImage = { asset: MediaAsset; sha256: string }

export type ImportImagesResult = {
  imported: ImportedImage[]
  errors: Array<{ path: string; error: string }>
}

export type TemplateLibraryEntry = {
  id: string
  hash: string
  name: string
  imageFile: string
  width: number
  height: number
  masks: TemplateMask[]
  /** 文字蒙版区域（旧版本条目可能没有） */
  textMask?: TemplateMask
  updatedAt: string
}

export type PublicSettings = {
  providers: PublicProviderConfig[]
  defaultTextProviderId?: string
  defaultImageProviderId?: string
}

export type SaveBytesInput = {
  projectId: string
  bytes: ArrayBuffer | Uint8Array
  ext: 'png' | 'gif' | 'jpg' | 'webp'
  dest: 'assets' | 'exports'
  name?: string
}

export type SettingsSaveInput = ProviderSaveInput

export type ExistingPromptSummary = { scene: string; person: string; prompt: string }

export type GeneratePromptsRequest = {
  projectId: string
  providerId: string
  taskId?: string
  extraInstruction?: string
  /** 单份重新生成时指定要替换的提示词序号；缺省表示整批生成 3 份 */
  regenerateIndex?: 0 | 1 | 2
  /** 已有提示词（单份重新生成时用于避让场景、人物、角度与推荐语） */
  existingPrompts?: ExistingPromptSummary[]
}

export type GeneratePromptsResult = PromptDraftInput[]

export type GenerateImageRequest = {
  projectId: string
  providerId: string
  taskId: string
  prompt: string
  referencePaths: string[]
  size?: string
}

export type GenerateImageResult = MediaAsset

export type SaveAsResult = { saved: boolean; path?: string }

/* ------------------------------------------------------------------ */
/* 入参 schema                                                          */
/* ------------------------------------------------------------------ */

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/

const projectIdSchema = z.string().regex(PROJECT_ID_RE, '项目 ID 不合法')
const providerIdSchema = z.string().regex(ID_RE, '供应商 ID 不合法')
const taskIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/, '任务 ID 不合法')
const hashSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, '哈希不合法')
const entryIdSchema = z.string().regex(ID_RE, '条目 ID 不合法')

/** 安全的项目内相对路径：拒绝 `..`、`.`、空段、反斜杠、绝对路径与编码绕过。 */
export function isSafeRelativePath(p: string): boolean {
  if (typeof p !== 'string' || p.length === 0 || p.length > 300) return false
  if (p.includes('\\') || p.includes('\0') || p.startsWith('/') || /^[a-zA-Z]:/.test(p))
    return false
  const segments = p.split('/')
  return segments.every((seg) => {
    if (seg === '' || seg === '.' || seg === '..') return false
    let decoded: string
    try {
      decoded = decodeURIComponent(seg)
    } catch {
      return false
    }
    return (
      decoded !== '' &&
      decoded !== '.' &&
      decoded !== '..' &&
      !decoded.includes('/') &&
      !decoded.includes('\\') &&
      !decoded.includes('\0') &&
      !decoded.includes('%')
    )
  })
}

const relPathSchema = z.string().refine(isSafeRelativePath, '文件路径不合法')

const projectStateIpcSchema = z.looseObject({
  schemaVersion: z.literal(1),
  id: projectIdSchema,
  name: z.string().trim().min(1).max(200),
  templates: z.array(z.unknown()).length(3),
  groups: z.array(z.unknown()).length(3)
})

const bytesSchema = z.union([z.instanceof(ArrayBuffer), z.instanceof(Uint8Array)])

const noInputSchema = z.unknown().transform(() => undefined)

export const ipcInputSchemas = {
  [IPC.projectsList]: noInputSchema,
  [IPC.projectsCreate]: z.object({
    name: z.string().trim().min(1, '项目名不能为空').max(120, '项目名不能超过 120 字符')
  }),
  [IPC.projectsOpen]: z.object({ id: projectIdSchema }),
  [IPC.projectsSave]: z.object({ id: projectIdSchema, state: projectStateIpcSchema }),
  [IPC.projectsRename]: z.object({
    id: projectIdSchema,
    name: z.string().trim().min(1, '项目名不能为空').max(120, '项目名不能超过 120 字符')
  }),
  [IPC.projectsDelete]: z.object({ id: projectIdSchema }),

  [IPC.assetsImportImages]: z.discriminatedUnion('source', [
    z.object({
      projectId: projectIdSchema,
      role: z.enum(['product', 'template', 'group']),
      source: z.literal('dialog'),
      paths: z.array(z.string().min(1)).max(50).optional()
    }),
    z.object({
      projectId: projectIdSchema,
      role: z.enum(['product', 'template', 'group']),
      source: z.literal('drop'),
      paths: z.array(z.string().min(1)).min(1, '缺少拖入的文件路径').max(50)
    })
  ]),
  [IPC.assetsSaveBytes]: z.object({
    projectId: projectIdSchema,
    bytes: bytesSchema,
    ext: z.enum(['png', 'gif', 'jpg', 'webp']),
    dest: z.enum(['assets', 'exports']),
    name: z.string().min(1).max(120).optional()
  }),

  [IPC.templatesFindByHash]: z.object({ hash: hashSchema }),
  [IPC.templatesUpsert]: z.object({
    projectId: projectIdSchema,
    assetPath: relPathSchema,
    masks: zodSchemas.validMasks,
    textMask: zodSchemas.templateMask.refine(isValidMask, '文字蒙版位置或尺寸不合法').optional()
  }),
  [IPC.templatesSaveMasks]: z.object({ hash: hashSchema, masks: zodSchemas.validMasks }),
  [IPC.templatesList]: noInputSchema,
  [IPC.templatesRemove]: z.object({ id: entryIdSchema }),

  [IPC.providersGeneratePrompts]: z.object({
    projectId: projectIdSchema,
    providerId: providerIdSchema,
    taskId: taskIdSchema.optional(),
    extraInstruction: z.string().max(2000, '补充要求不能超过 2000 字符').optional(),
    regenerateIndex: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    existingPrompts: z
      .array(
        z.object({
          scene: z.string().max(500),
          person: z.string().max(500),
          prompt: z.string().max(4000)
        })
      )
      .max(3)
      .optional()
  }),
  [IPC.providersGenerateImage]: z.object({
    projectId: projectIdSchema,
    providerId: providerIdSchema,
    taskId: taskIdSchema,
    prompt: z.string().trim().min(1, '提示词不能为空').max(8000, '提示词过长'),
    referencePaths: z.array(relPathSchema).max(10, '参考图过多'),
    size: zodSchemas.squareSize.optional()
  }),
  [IPC.providersCancelTask]: z.object({ taskId: taskIdSchema }),

  [IPC.settingsGetPublic]: noInputSchema,
  [IPC.settingsSave]: zodSchemas.providerSaveInput,

  [IPC.filesRevealInFolder]: z.object({ projectId: projectIdSchema, relativePath: relPathSchema }),
  [IPC.filesSaveAs]: z.object({
    projectId: projectIdSchema,
    relativePath: relPathSchema,
    suggestedName: z.string().min(1).max(120).optional()
  })
} as const

/**
 * 校验 IPC 入参并返回解析后的数据；未知通道或校验失败抛出「IPC 参数无效…」。
 */
export function validateIpcInput<T = unknown>(channel: string, payload: unknown): T {
  const schema = (ipcInputSchemas as Record<string, z.ZodType>)[channel]
  if (!schema) throw new Error(`IPC 参数无效：未知通道 ${channel}`)
  const res = schema.safeParse(payload)
  if (!res.success) {
    const detail = res.error.issues
      .slice(0, 3)
      .map((issue) =>
        issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message
      )
      .join('；')
    throw new Error(`IPC 参数无效（${channel}）：${detail || '格式不符合要求'}`)
  }
  return res.data as T
}

/* ------------------------------------------------------------------ */
/* preload 暴露给渲染进程的 window.workbench API 类型                      */
/* ------------------------------------------------------------------ */

export type WorkbenchApi = {
  projects: {
    list(): Promise<ProjectSummary[]>
    create(name: string): Promise<ProjectState>
    open(id: string): Promise<ProjectState>
    saveState(id: string, state: ProjectState): Promise<void>
    rename(id: string, name: string): Promise<ProjectState>
    delete(id: string): Promise<void>
  }
  assets: {
    importImages(
      projectId: string,
      role: 'product' | 'template' | 'group',
      source: 'dialog' | 'drop',
      paths?: string[]
    ): Promise<ImportImagesResult>
    saveBytes(
      projectId: string,
      bytes: ArrayBuffer | Uint8Array,
      ext: SaveBytesInput['ext'],
      dest: SaveBytesInput['dest'],
      name?: string
    ): Promise<MediaAsset>
    getMediaUrl(projectId: string, relativePath: string): string
    getFilePath(file: File): string
  }
  templates: {
    findByHash(hash: string): Promise<TemplateLibraryEntry | null>
    upsert(input: {
      projectId: string
      assetPath: string
      masks: TemplateMask[]
      textMask?: TemplateMask
    }): Promise<TemplateLibraryEntry>
    saveMasks(hash: string, masks: TemplateMask[]): Promise<void>
    list(): Promise<TemplateLibraryEntry[]>
    remove(id: string): Promise<void>
    getImageUrl(imageFile: string): string
  }
  providers: {
    generatePrompts(input: GeneratePromptsRequest): Promise<GeneratePromptsResult>
    generateImage(input: GenerateImageRequest): Promise<GenerateImageResult>
    cancelTask(taskId: string): Promise<boolean>
  }
  settings: {
    getPublic(): Promise<PublicSettings>
    save(input: SettingsSaveInput): Promise<void>
  }
  files: {
    revealInFolder(projectId: string, relativePath: string): Promise<void>
    saveAs(projectId: string, relativePath: string, suggestedName?: string): Promise<SaveAsResult>
  }
  onTaskUpdate(cb: (update: TaskUpdate) => void): () => void
}
