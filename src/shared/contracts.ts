import { z } from 'zod'

/* ------------------------------------------------------------------ */
/* 常量                                                                 */
/* ------------------------------------------------------------------ */

export const GIF_FRAME_DURATIONS_MS = [1000, 2000, 3000] as const
export const GIF_OUTPUT_LONG_EDGES = [1080, 1440, 1600] as const
export const SELECTED_TILE_COUNT = 3
export const SELECTION_LIMIT_ERROR = '每组只能选择 3 张，请先取消一张'
export const TEMPLATE_ASPECT_ERROR = '3 张模板图的宽高比例需一致，请更换同比例模板'
export const GIF_STALE_MESSAGE = '内容已变更，请重新合成'
export const GIF_INTERRUPTED_MESSAGE = 'GIF 编码被中断，请重新合成'

/** 推荐语约束：两行，每行 8–12 个字，共 16–24 个字（按非空白字符计数）。 */
export const TAGLINE_LINES = 2
export const TAGLINE_LINE_MIN_CHARS = 8
export const TAGLINE_LINE_MAX_CHARS = 12
export const TAGLINE_MIN_CHARS = 16
export const TAGLINE_MAX_CHARS = 24
export const TAGLINE_FORMAT_ERROR = '推荐语需分两行，每行 8–12 个字（共 16–24 个字）'

export type GifFrameDurationMs = (typeof GIF_FRAME_DURATIONS_MS)[number]
export type GifOutputLongEdge = (typeof GIF_OUTPUT_LONG_EDGES)[number]

/* ------------------------------------------------------------------ */
/* 类型                                                                 */
/* ------------------------------------------------------------------ */

export type MediaAsset = {
  id: string
  path: string
  name: string
  mimeType: string
  width: number
  height: number
  bytes: number
  sha256?: string
}

export type ProductRef = MediaAsset & { order: number }

export type TemplateMask = {
  x: number
  y: number
  width: number
  height: number
  /** 相对蒙版短边的圆角半径 0..0.5 */
  radius: number
}

export type TemplateSlot = {
  index: 0 | 1 | 2
  media?: MediaAsset
  masks: TemplateMask[]
  masksConfigured: boolean
  /** 文字蒙版区域：推荐语渲染在这块圆角区域内（缺省时使用默认位置） */
  textMask?: TemplateMask
  libraryEntryId?: string
}

export type SlotTransform = { offsetX: number; offsetY: number; scale: number }

export type GroupStatus = 'idle' | 'generating' | 'splitting' | 'ready' | 'failed' | 'interrupted'

export type BuyerShowTile = { index: 0 | 1 | 2 | 3; media: MediaAsset }

export type BuyerShowGroup = {
  index: 0 | 1 | 2
  status: GroupStatus
  /** 上传模式下手动编辑的推荐语（AI 模式使用 prompts[i].tagline） */
  tagline?: string
  taskId?: string
  error?: string
  /** 未切分的 2×2 四宫格原图 */
  result?: MediaAsset
  tiles?: BuyerShowTile[]
  /** 选中的切图 index，长度必须为 3，顺序 = 蒙版槽位 1→3 */
  selected: number[]
  transforms: [SlotTransform, SlotTransform, SlotTransform]
}

export type PromptDraft = {
  id: string
  index: 0 | 1 | 2
  scene: string
  person: string
  text: string
  /** 本份提示词对应的推荐语：两行文本（\n 分行），渲染在模板 i 的文字蒙版区域内 */
  tagline: string
}

export type PromptDraftInput = { scene: string; person: string; prompt: string; tagline: string }

export type GifState = {
  status: 'idle' | 'encoding' | 'ready' | 'failed'
  file?: MediaAsset
  width?: number
  height?: number
  bytes?: number
  frameDurationMs: GifFrameDurationMs
  outputLongEdge: GifOutputLongEdge
  stale: boolean
  error?: string
}

/** 历史记录：每个商品完成后保存的 GIF（文件保留在模板项目的 exports 目录，清空本轮不会删除）。 */
export type GifHistoryEntry = {
  id: string
  /** 商品名称/备注，可为空字符串 */
  label: string
  /** 首次保存时间（ISO） */
  savedAt: string
  file: MediaAsset
  width: number
  height: number
  frameDurationMs: GifFrameDurationMs
  outputLongEdge: GifOutputLongEdge
}

export type PromptRunState = {
  status: 'idle' | 'generating' | 'failed'
  error?: string
  /** 正在单独重新生成的提示词序号（0–2）；整批生成时缺省 */
  index?: 0 | 1 | 2
}

export type ProjectSettings = {
  textProviderId?: string
  imageProviderId?: string
  extraInstruction?: string
}

/** 工作模式：ai = 提示词 + AI 出图；upload = 手动为每组拖入图片 */
export type WorkspaceMode = 'ai' | 'upload'

export type ProjectState = {
  schemaVersion: 1
  id: string
  mode: WorkspaceMode
  name: string
  createdAt: string
  updatedAt: string
  productRefs: ProductRef[]
  templates: [TemplateSlot, TemplateSlot, TemplateSlot]
  prompts: PromptDraft[]
  promptRun: PromptRunState
  groups: [BuyerShowGroup, BuyerShowGroup, BuyerShowGroup]
  gif: GifState
  /** 已保存到模板下的商品 GIF 历史，最新在前；清空本轮后仍保留 */
  gifHistory: GifHistoryEntry[]
  settings: ProjectSettings
}

export type ProviderProtocol = 'openai-chat' | 'openai-images' | 'openai-chat-image'

type ProviderCommon = {
  id: string
  name: string
  baseUrl: string
  model: string
  apiKeyRef: string
  headers?: Record<string, string>
  params?: Record<string, unknown>
}

export type TextProviderConfig = ProviderCommon & {
  kind: 'text'
  protocol: 'openai-chat'
  supportsImages: boolean
}

export type OpenAiImagesProviderConfig = ProviderCommon & {
  kind: 'image'
  protocol: 'openai-images'
  defaultSize: string
}

export type OpenAiChatImageProviderConfig = ProviderCommon & {
  kind: 'image'
  protocol: 'openai-chat-image'
  supportsReferences: boolean
}

export type ImageProviderConfig = OpenAiImagesProviderConfig | OpenAiChatImageProviderConfig

export type ProviderConfig = TextProviderConfig | ImageProviderConfig

type WithoutApiKeyRef<T> = T extends unknown ? Omit<T, 'apiKeyRef'> : never
export type PublicProviderConfig = WithoutApiKeyRef<ProviderConfig> & { hasApiKey: boolean }

/** 保存供应商时的输入（apiKey 为明文只经 IPC 单向进入主进程；undefined 表示保持原密钥） */
export type ProviderInput = {
  id?: string
  kind: 'text' | 'image'
  protocol: ProviderProtocol
  name: string
  baseUrl: string
  model: string
  apiKey?: string | null
  supportsImages?: boolean
  supportsReferences?: boolean
  defaultSize?: string
  headers?: Record<string, string>
  params?: Record<string, unknown>
}

export type ProviderSaveInput = {
  providers: ProviderInput[]
  defaultTextProviderId?: string
  defaultImageProviderId?: string
}

/* ------------------------------------------------------------------ */
/* 基础 Zod schema（容错解析与 IPC 共用，由 schemas.ts 再导出）            */
/* ------------------------------------------------------------------ */

export const mediaAssetSchema = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  name: z.string(),
  mimeType: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().optional()
})

export const templateMaskSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite(),
  height: z.number().finite(),
  radius: z.number().finite()
})

export const slotTransformSchema = z.object({
  offsetX: z.number().finite(),
  offsetY: z.number().finite(),
  scale: z.number().finite().min(1).max(4)
})

export const groupStatusSchema = z.enum([
  'idle',
  'generating',
  'splitting',
  'ready',
  'failed',
  'interrupted'
])

export const gifFrameDurationSchema = z.union([z.literal(1000), z.literal(2000), z.literal(3000)])
export const gifOutputLongEdgeSchema = z.union([z.literal(1080), z.literal(1440), z.literal(1600)])

/* ------------------------------------------------------------------ */
/* 默认值 & 容错归一化                                                    */
/* ------------------------------------------------------------------ */

const DEFAULT_SLOT_TRANSFORM: SlotTransform = { offsetX: 0, offsetY: 0, scale: 1 }

/** 默认文字蒙版：模板底部的一条圆角横幅（不遮挡默认的 3 个图片蒙版）。 */
export const DEFAULT_TEXT_MASK: TemplateMask = {
  x: 0.06,
  y: 0.8,
  width: 0.88,
  height: 0.16,
  radius: 0.25
}

export function createDefaultTextMask(): TemplateMask {
  return { ...DEFAULT_TEXT_MASK }
}

export function defaultSlotTransforms(): [SlotTransform, SlotTransform, SlotTransform] {
  return [
    { ...DEFAULT_SLOT_TRANSFORM },
    { ...DEFAULT_SLOT_TRANSFORM },
    { ...DEFAULT_SLOT_TRANSFORM }
  ]
}

export function createDefaultProjectState(
  name: string,
  id: string,
  now: string = new Date().toISOString()
): ProjectState {
  return {
    schemaVersion: 1,
    id,
    mode: 'ai',
    name,
    createdAt: now,
    updatedAt: now,
    productRefs: [],
    templates: [
      { index: 0, masks: [], masksConfigured: false, textMask: createDefaultTextMask() },
      { index: 1, masks: [], masksConfigured: false, textMask: createDefaultTextMask() },
      { index: 2, masks: [], masksConfigured: false, textMask: createDefaultTextMask() }
    ],
    prompts: [],
    promptRun: { status: 'idle' },
    groups: [
      { index: 0, status: 'idle', selected: [], transforms: defaultSlotTransforms() },
      { index: 1, status: 'idle', selected: [], transforms: defaultSlotTransforms() },
      { index: 2, status: 'idle', selected: [], transforms: defaultSlotTransforms() }
    ],
    gif: {
      status: 'idle',
      frameDurationMs: 2000,
      outputLongEdge: 1600,
      stale: false
    },
    gifHistory: [],
    settings: {}
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function parseOr<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  if (value === undefined) return undefined
  const res = schema.safeParse(value)
  return res.success ? res.data : undefined
}

function optString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function normalizeMedia(value: unknown): MediaAsset | undefined {
  return parseOr(mediaAssetSchema, value)
}

function normalizeProductRefs(raw: unknown): ProductRef[] {
  if (!Array.isArray(raw)) return []
  const refs: ProductRef[] = []
  for (const item of raw) {
    const media = normalizeMedia(item)
    if (!media) continue
    const orderRaw = isPlainObject(item) ? item.order : undefined
    const order =
      typeof orderRaw === 'number' && Number.isFinite(orderRaw) ? orderRaw : Number.MAX_SAFE_INTEGER
    refs.push({ ...media, order })
  }
  refs.sort((a, b) => a.order - b.order)
  return refs.map((r, i) => ({ ...r, order: i + 1 }))
}

function normalizeTemplate(raw: unknown, index: 0 | 1 | 2): TemplateSlot {
  const r = isPlainObject(raw) ? raw : {}
  const media = normalizeMedia(r.media)
  const masksRaw = Array.isArray(r.masks) ? r.masks : []
  const masks: TemplateMask[] = []
  for (const m of masksRaw) {
    const parsed = parseOr(templateMaskSchema, m)
    if (parsed) masks.push(parsed)
  }
  const limited = masks.slice(0, 3)
  const configured =
    r.masksConfigured === true && limited.length === 3 && limited.every((m) => isValidMask(m))
  const slot: TemplateSlot = {
    index,
    masks: limited,
    masksConfigured: configured,
    textMask: normalizeTextMask(r.textMask)
  }
  if (media) slot.media = media
  const libraryEntryId = optString(r.libraryEntryId)
  if (libraryEntryId) slot.libraryEntryId = libraryEntryId
  return slot
}

function normalizeTextMask(raw: unknown): TemplateMask {
  const parsed = parseOr(templateMaskSchema, raw)
  if (parsed && isValidMask(parsed)) {
    return {
      x: parsed.x,
      y: parsed.y,
      width: parsed.width,
      height: parsed.height,
      radius: parsed.radius
    }
  }
  return createDefaultTextMask()
}

function normalizeGroup(raw: unknown, index: 0 | 1 | 2): BuyerShowGroup {
  const r = isPlainObject(raw) ? raw : {}
  const status = parseOr(groupStatusSchema, r.status) ?? 'idle'
  const group: BuyerShowGroup = {
    index,
    status,
    selected: [],
    transforms: defaultSlotTransforms()
  }
  if (typeof r.tagline === 'string' && r.tagline.length > 0) {
    group.tagline = r.tagline.slice(0, 200)
  }
  const taskId = optString(r.taskId)
  if (taskId) group.taskId = taskId
  const error = typeof r.error === 'string' && r.error.length > 0 ? r.error : undefined
  if (error) group.error = error
  const result = normalizeMedia(r.result)
  if (result) group.result = result

  if (Array.isArray(r.tiles)) {
    const byIndex = new Map<0 | 1 | 2 | 3, BuyerShowTile>()
    for (const item of r.tiles) {
      if (!isPlainObject(item)) continue
      const idx = item.index
      if (idx !== 0 && idx !== 1 && idx !== 2 && idx !== 3) continue
      const media = normalizeMedia(item.media)
      if (!media || byIndex.has(idx)) continue
      byIndex.set(idx, { index: idx, media })
    }
    if (byIndex.size > 0) {
      group.tiles = [...byIndex.values()].sort((a, b) => a.index - b.index)
    }
  }

  if (Array.isArray(r.selected)) {
    const selected: number[] = []
    for (const v of r.selected) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 3) continue
      if (selected.includes(v)) continue
      selected.push(v)
      if (selected.length >= SELECTED_TILE_COUNT) break
    }
    group.selected = selected
  }

  if (Array.isArray(r.transforms)) {
    const transforms = defaultSlotTransforms()
    for (let i = 0; i < 3; i++) {
      const parsed = parseOr(slotTransformSchema, r.transforms[i])
      if (parsed) transforms[i] = parsed
    }
    group.transforms = transforms
  }
  return group
}

function normalizePrompt(raw: unknown, index: 0 | 1 | 2): PromptDraft | null {
  if (!isPlainObject(raw) || typeof raw.text !== 'string') return null
  return {
    id: optString(raw.id) ?? `prompt-${index}`,
    index,
    scene: typeof raw.scene === 'string' ? raw.scene : '',
    person: typeof raw.person === 'string' ? raw.person : '',
    text: raw.text,
    tagline: typeof raw.tagline === 'string' ? raw.tagline.slice(0, 200) : ''
  }
}

function normalizeGif(raw: unknown): GifState {
  const r = isPlainObject(raw) ? raw : {}
  const status = parseOr(z.enum(['idle', 'encoding', 'ready', 'failed']), r.status) ?? 'idle'
  const gif: GifState = {
    status,
    frameDurationMs: parseOr(gifFrameDurationSchema, r.frameDurationMs) ?? 2000,
    outputLongEdge: parseOr(gifOutputLongEdgeSchema, r.outputLongEdge) ?? 1600,
    stale: r.stale === true
  }
  const file = normalizeMedia(r.file)
  if (file) gif.file = file
  const posInt = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined
  const width = posInt(r.width)
  const height = posInt(r.height)
  const bytes = posInt(r.bytes)
  if (width) gif.width = width
  if (height) gif.height = height
  if (bytes) gif.bytes = bytes
  const error = optString(r.error)
  if (error) gif.error = error
  return gif
}

function normalizeGifHistory(raw: unknown): GifHistoryEntry[] {
  if (!Array.isArray(raw)) return []
  const out: GifHistoryEntry[] = []
  const posInt = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    const file = normalizeMedia(item.file)
    if (!file) continue
    out.push({
      id: optString(item.id) ?? fallbackId(),
      label: typeof item.label === 'string' ? item.label : '',
      savedAt: optString(item.savedAt) ?? '',
      file,
      width: posInt(item.width) ?? file.width,
      height: posInt(item.height) ?? file.height,
      frameDurationMs: parseOr(gifFrameDurationSchema, item.frameDurationMs) ?? 2000,
      outputLongEdge: parseOr(gifOutputLongEdgeSchema, item.outputLongEdge) ?? 1600
    })
  }
  return out
}

function normalizeSettings(raw: unknown): ProjectSettings {
  const r = isPlainObject(raw) ? raw : {}
  const out: ProjectSettings = {}
  const textProviderId = optString(r.textProviderId)
  const imageProviderId = optString(r.imageProviderId)
  const extraInstruction = typeof r.extraInstruction === 'string' ? r.extraInstruction : undefined
  if (textProviderId) out.textProviderId = textProviderId
  if (imageProviderId) out.imageProviderId = imageProviderId
  if (extraInstruction !== undefined) out.extraInstruction = extraInstruction
  return out
}

function fallbackId(): string {
  return `restored-${Math.random().toString(36).slice(2, 10)}`
}

/** 读取 project.json 时的容错归一化：非法/缺失字段回退默认值，保留合法部分，永不抛错。 */
export function normalizeProjectState(raw: unknown): ProjectState {
  const r = isPlainObject(raw) ? raw : {}
  const now =
    typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : new Date().toISOString()
  const base = createDefaultProjectState(
    typeof r.name === 'string' && r.name ? r.name : '未命名项目',
    typeof r.id === 'string' && r.id ? r.id : fallbackId(),
    now
  )

  const templatesRaw = Array.isArray(r.templates) ? r.templates : []
  const templates = [0, 1, 2].map((i) => normalizeTemplate(templatesRaw[i], i as 0 | 1 | 2))

  const groupsRaw = Array.isArray(r.groups) ? r.groups : []
  const groups = [0, 1, 2].map((i) => normalizeGroup(groupsRaw[i], i as 0 | 1 | 2))

  const promptsRaw = Array.isArray(r.prompts) ? r.prompts.slice(0, 3) : []
  const prompts = promptsRaw
    .map((p, i) => normalizePrompt(p, i as 0 | 1 | 2))
    .filter((p): p is PromptDraft => p !== null)
    .map((p, i) => ({ ...p, index: i as 0 | 1 | 2 }))

  const promptRunRaw = isPlainObject(r.promptRun) ? r.promptRun : {}
  const promptRunStatus =
    parseOr(z.enum(['idle', 'generating', 'failed']), promptRunRaw.status) ?? 'idle'
  const promptRun: PromptRunState = { status: promptRunStatus }
  const promptRunError = optString(promptRunRaw.error)
  if (promptRunError) promptRun.error = promptRunError
  if (promptRunRaw.index === 0 || promptRunRaw.index === 1 || promptRunRaw.index === 2) {
    promptRun.index = promptRunRaw.index
  }

  return {
    ...base,
    schemaVersion: 1,
    mode: r.mode === 'upload' ? 'upload' : 'ai',
    updatedAt: typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : now,
    productRefs: normalizeProductRefs(r.productRefs),
    templates: templates as [TemplateSlot, TemplateSlot, TemplateSlot],
    prompts,
    promptRun,
    groups: groups as [BuyerShowGroup, BuyerShowGroup, BuyerShowGroup],
    gif: normalizeGif(r.gif),
    gifHistory: normalizeGifHistory(r.gifHistory),
    settings: normalizeSettings(r.settings)
  }
}

/* ------------------------------------------------------------------ */
/* 推荐语（两行短句）                                                     */
/* ------------------------------------------------------------------ */

/** 统计一行里的字数：忽略空白，按 Unicode 码点计数（中文标点也算一个字）。 */
export function taglineCharCount(line: string): number {
  return Array.from(String(line ?? '').replace(/\s+/g, '')).length
}

/** 把推荐语文本拆成非空行（trim 每一行，丢弃空行，支持 \r\n）。 */
export function splitTaglineLines(text: string): string[] {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
}

export type TaglineStats = {
  lines: string[]
  lineCounts: number[]
  total: number
  /** 恰好两行、每行 8–12 个字、共 16–24 个字 */
  valid: boolean
}

export function taglineStats(text: string): TaglineStats {
  const lines = splitTaglineLines(text)
  const lineCounts = lines.map(taglineCharCount)
  const total = lineCounts.reduce((a, b) => a + b, 0)
  const valid =
    lines.length === TAGLINE_LINES &&
    total >= TAGLINE_MIN_CHARS &&
    total <= TAGLINE_MAX_CHARS &&
    lineCounts.every((c) => c >= TAGLINE_LINE_MIN_CHARS && c <= TAGLINE_LINE_MAX_CHARS)
  return { lines, lineCounts, total, valid }
}

/**
 * 规范化模型返回的推荐语：去掉空行；只有一行且总字数在 16–24 之间时在中间附近均分为两行。
 * 结果不满足「两行、每行 8–12 字」时返回 null。
 */
export function normalizeTagline(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const rawLines = splitTaglineLines(raw)
  if (rawLines.length === 0 || rawLines.length > TAGLINE_LINES) return null
  let lines = rawLines
  if (rawLines.length === 1) {
    const total = taglineCharCount(rawLines[0])
    if (total < TAGLINE_MIN_CHARS || total > TAGLINE_MAX_CHARS) return null
    const chars = Array.from(rawLines[0])
    const cut = Math.ceil(chars.length / 2)
    lines = [chars.slice(0, cut).join('').trim(), chars.slice(cut).join('').trim()]
  }
  const stats = taglineStats(lines.join('\n'))
  return stats.valid ? lines.join('\n') : null
}

/** 当前模式下第 index 组/模板实际渲染的推荐语：上传模式取组上的 tagline，AI 模式取提示词的 tagline。 */
export function effectiveTagline(
  state: Pick<ProjectState, 'mode' | 'prompts' | 'groups'>,
  index: 0 | 1 | 2
): string {
  if (state.mode === 'upload') return state.groups[index]?.tagline ?? ''
  return state.prompts[index]?.tagline ?? ''
}

/* ------------------------------------------------------------------ */
/* 提示词响应解析                                                         */
/* ------------------------------------------------------------------ */

const PROMPT_MAX_LENGTH = 4000

const promptItemSchema = z.object({
  scene: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim()),
  person: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim()),
  prompt: z
    .string()
    .transform((v) => v.trim())
    .pipe(
      z
        .string()
        .min(1, 'prompt 不能为空')
        .max(PROMPT_MAX_LENGTH, `prompt 不能超过 ${PROMPT_MAX_LENGTH} 字符`)
    ),
  tagline: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
})

const promptResponseSchema = z.object({
  prompts: z.array(promptItemSchema).min(1, '未返回任何提示词')
})

function stripCodeFence(text: string): string {
  const fence = /^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?```$/
  const m = fence.exec(text)
  return m ? m[1].trim() : text
}

/**
 * 解析文本模型返回的 JSON：`{ prompts: [{ scene, person, prompt, tagline }] }`。
 * 每份提示词各带一条推荐语，需能规范化为两行、每行 8–12 个字（共 16–24 个字）；
 * 失败抛出「提示词生成结果格式无效：…」。
 */
export function parsePromptResponse(raw: string, expectedCount: number = 3): PromptDraftInput[] {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('提示词生成结果格式无效：模型返回内容为空')
  const body = stripCodeFence(trimmed)
  let data: unknown
  try {
    data = JSON.parse(body)
  } catch {
    throw new Error('提示词生成结果格式无效：不是合法的 JSON')
  }
  const parsed = promptResponseSchema.safeParse(data)
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 3)
      .map((issue) => {
        const path = issue.path.join('.')
        return path ? `${path}: ${issue.message}` : issue.message
      })
      .join('；')
    throw new Error(`提示词生成结果格式无效：${detail || '结构不符合要求'}`)
  }
  const want = expectedCount === 1 ? 1 : 3
  if (want === 3 && parsed.data.prompts.length !== 3) {
    throw new Error('提示词生成结果格式无效：必须恰好返回 3 份提示词')
  }
  // 单份重新生成时模型偶尔仍返回多份：只取第一份，避免无谓失败
  const items = parsed.data.prompts.slice(0, want)
  return items.map((p, i) => {
    const tagline = normalizeTagline(p.tagline)
    if (!tagline) {
      throw new Error(`提示词生成结果格式无效：prompts.${i}.tagline: ${TAGLINE_FORMAT_ERROR}`)
    }
    return { scene: p.scene, person: p.person, prompt: p.prompt, tagline }
  })
}

/* ------------------------------------------------------------------ */
/* 选图规则                                                              */
/* ------------------------------------------------------------------ */

export function nextTileSelection(
  selected: readonly number[],
  tileIndex: number
): { selected: number[]; error?: string } {
  if (tileIndex < 0 || tileIndex > 3 || !Number.isInteger(tileIndex)) {
    return { selected: [...selected] }
  }
  if (selected.includes(tileIndex)) {
    return { selected: selected.filter((i) => i !== tileIndex) }
  }
  if (selected.length >= SELECTED_TILE_COUNT) {
    return { selected: [...selected], error: SELECTION_LIMIT_ERROR }
  }
  return { selected: [...selected, tileIndex] }
}

export function moveSelectedTile(selected: readonly number[], from: number, to: number): number[] {
  const next = [...selected]
  if (
    from < 0 ||
    to < 0 ||
    from >= next.length ||
    to >= next.length ||
    !Number.isInteger(from) ||
    !Number.isInteger(to)
  ) {
    return next
  }
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/* ------------------------------------------------------------------ */
/* 蒙版与合成前置条件                                                     */
/* ------------------------------------------------------------------ */

const MASK_EPS = 1e-9

export function isValidMask(mask: TemplateMask): boolean {
  const vals = [mask.x, mask.y, mask.width, mask.height, mask.radius]
  if (!vals.every((v) => typeof v === 'number' && Number.isFinite(v))) return false
  if (mask.width <= 0 || mask.height <= 0) return false
  if (mask.x < -MASK_EPS || mask.y < -MASK_EPS) return false
  if (mask.x + mask.width > 1 + MASK_EPS || mask.y + mask.height > 1 + MASK_EPS) return false
  if (mask.radius < -MASK_EPS || mask.radius > 0.5 + MASK_EPS) return false
  return true
}

export function canOpenCompositor(state: ProjectState): { ok: boolean; reason?: string } {
  for (let i = 0; i < 3; i++) {
    const slot = state.templates[i]
    if (!slot.media) return { ok: false, reason: `请先上传模板 ${i + 1}` }
    if (
      !slot.masksConfigured ||
      slot.masks.length !== 3 ||
      !slot.masks.every((m) => isValidMask(m))
    ) {
      return { ok: false, reason: `模板 ${i + 1} 尚未配置蒙版` }
    }
  }
  for (let i = 0; i < 3; i++) {
    const g = state.groups[i]
    if (g.status !== 'ready') return { ok: false, reason: `第 ${i + 1} 组图片尚未就绪` }
    // AI 模式切图固定 4 张；上传模式允许手动上传 3–4 张
    if (!g.tiles || g.tiles.length < 3 || g.tiles.length > 4) {
      return { ok: false, reason: `第 ${i + 1} 组图片不完整（需要 3–4 张）` }
    }
    const tileIndices = new Set(g.tiles.map((t) => t.index))
    if (
      g.selected.length !== SELECTED_TILE_COUNT ||
      new Set(g.selected).size !== SELECTED_TILE_COUNT ||
      !g.selected.every((idx) => tileIndices.has(idx as 0 | 1 | 2 | 3))
    ) {
      return { ok: false, reason: `第 ${i + 1} 组需恰好选择 3 张图片` }
    }
  }
  return { ok: true }
}

/* ------------------------------------------------------------------ */
/* GIF 状态与中断恢复                                                     */
/* ------------------------------------------------------------------ */

/** 画面或帧间隔变化后把已有 GIF 标记为过期（保留旧文件可查看）。 */
export function invalidateGif(state: ProjectState): ProjectState {
  if (!state.gif.file) return state
  if (state.gif.stale) return state
  return { ...state, gif: { ...state.gif, stale: true } }
}

/** 应用重启时调用：进行中的生成组标记为已中断并保留旧数据，编码中的 GIF 回到可重新合成。 */
export function markInterruptedTasks(state: ProjectState): ProjectState {
  let changed = false
  const groups = state.groups.map((g) => {
    if (g.status === 'generating' || g.status === 'splitting') {
      changed = true
      return { ...g, status: 'interrupted' as const }
    }
    return g
  }) as [BuyerShowGroup, BuyerShowGroup, BuyerShowGroup]

  let gif = state.gif
  if (state.gif.status === 'encoding') {
    changed = true
    gif = { ...state.gif, status: 'failed', error: GIF_INTERRUPTED_MESSAGE }
  }

  let promptRun = state.promptRun
  if (state.promptRun.status === 'generating') {
    changed = true
    promptRun = { status: 'failed', error: '上次提示词生成被中断，请重试' }
  }

  if (!changed) return state
  return { ...state, groups, gif, promptRun }
}

/* ------------------------------------------------------------------ */
/* 商品历史与清空本轮                                                     */
/* ------------------------------------------------------------------ */

/**
 * 把当前合成结果记入历史（最新在前）。
 * 同一 GIF 文件重复保存时只更新名称，保留原 id 与首次保存时间，不重复追加；没有 GIF 文件时原样返回。
 */
export function recordGifHistory(
  history: GifHistoryEntry[],
  gif: GifState,
  label: string,
  now: string = new Date().toISOString(),
  id: string = `gifhist-${Math.random().toString(36).slice(2, 10)}`
): GifHistoryEntry[] {
  const file = gif.file
  if (!file) return history
  const existing = history.find((h) => h.file.id === file.id)
  const entry: GifHistoryEntry = {
    id: existing?.id ?? id,
    label: label.trim(),
    savedAt: existing?.savedAt ?? now,
    file,
    width: gif.width ?? file.width,
    height: gif.height ?? file.height,
    frameDurationMs: gif.frameDurationMs,
    outputLongEdge: gif.outputLongEdge
  }
  return existing ? history.map((h) => (h.file.id === file.id ? entry : h)) : [entry, ...history]
}

/**
 * 清空本轮商品数据，供同一模板继续处理下一个商品：
 * 清空参考图、提示词、三组生成结果与当前 GIF；保留模板图片与蒙版、供应商选择、GIF 输出偏好与历史记录。
 * 额外指令（extraInstruction）按商品填写，随本轮一并清空。
 */
export function clearRoundState(
  state: ProjectState,
  now: string = new Date().toISOString()
): ProjectState {
  const base = createDefaultProjectState(state.name, state.id, state.createdAt)
  const settings: ProjectSettings = {}
  if (state.settings.textProviderId) settings.textProviderId = state.settings.textProviderId
  if (state.settings.imageProviderId) settings.imageProviderId = state.settings.imageProviderId
  return {
    ...state,
    updatedAt: now,
    mode: state.mode,
    productRefs: [],
    prompts: [],
    promptRun: { status: 'idle' },
    groups: base.groups,
    gif: {
      status: 'idle',
      frameDurationMs: state.gif.frameDurationMs,
      outputLongEdge: state.gif.outputLongEdge,
      stale: false
    },
    settings
  }
}
