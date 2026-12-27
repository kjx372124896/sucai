import { z } from 'zod'
import {
  gifFrameDurationSchema,
  gifOutputLongEdgeSchema,
  groupStatusSchema,
  isValidMask,
  mediaAssetSchema,
  slotTransformSchema,
  templateMaskSchema
} from './contracts'

/* ------------------------------------------------------------------ */
/* 图片方形尺寸校验                                                       */
/* ------------------------------------------------------------------ */

const SQUARE_SIZE_RE = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i

export function isSquareSize(size: string): boolean {
  const s = size.trim()
  if (s === '1:1') return true
  const m = SQUARE_SIZE_RE.exec(s)
  if (!m) return false
  const w = Number(m[1])
  const h = Number(m[2])
  return w === h && w >= 64 && w <= 8192
}

export const squareSizeSchema = z
  .string()
  .trim()
  .refine(isSquareSize, '图片尺寸必须为 1:1 或 W×W 的方形尺寸（如 1024x1024）')

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export const httpUrlSchema = z
  .string()
  .trim()
  .min(1, '请填写 Base URL')
  .refine(isHttpUrl, 'Base URL 必须是 http:// 或 https:// 地址')

/* ------------------------------------------------------------------ */
/* 蒙版、变换等通用 schema                                                */
/* ------------------------------------------------------------------ */

export const validMasksSchema = z
  .array(templateMaskSchema)
  .length(3, '需要恰好 3 个蒙版')
  .refine((masks) => masks.every((m) => isValidMask(m)), '蒙版位置或尺寸不合法')

export const promptDraftInputSchema = z.object({
  scene: z.string(),
  person: z.string(),
  prompt: z.string().trim().min(1, 'prompt 不能为空').max(4000, 'prompt 不能超过 4000 字符')
})

/* ------------------------------------------------------------------ */
/* 供应商配置 schema                                                      */
/* ------------------------------------------------------------------ */

const providerCommonFields = {
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1, '请填写供应商名称').max(80, '名称不能超过 80 字符'),
  baseUrl: httpUrlSchema,
  model: z.string().trim().min(1, '请填写模型名').max(200, '模型名不能超过 200 字符'),
  apiKey: z.string().nullable().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  params: z.record(z.string(), z.unknown()).optional()
}

export const providerInputSchema = z.discriminatedUnion('protocol', [
  z.object({
    ...providerCommonFields,
    kind: z.literal('text'),
    protocol: z.literal('openai-chat'),
    supportsImages: z.boolean().optional().default(false)
  }),
  z.object({
    ...providerCommonFields,
    kind: z.literal('image'),
    protocol: z.literal('openai-images'),
    defaultSize: squareSizeSchema
  }),
  z.object({
    ...providerCommonFields,
    kind: z.literal('image'),
    protocol: z.literal('openai-chat-image'),
    supportsReferences: z.boolean().optional().default(false)
  })
])

export const providerSaveInputSchema = z.object({
  providers: z.array(providerInputSchema).max(24, '供应商数量过多'),
  defaultTextProviderId: z.string().optional(),
  defaultImageProviderId: z.string().optional()
})

/* ------------------------------------------------------------------ */
/* 发给文本模型的结构说明                                                   */
/* ------------------------------------------------------------------ */

export const promptJsonSchema = {
  type: 'object',
  required: ['prompts'],
  properties: {
    prompts: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      description: '恰好 3 份提示词，场景、人物与推荐语互不相同',
      items: {
        type: 'object',
        required: ['scene', 'person', 'prompt', 'tagline'],
        properties: {
          scene: { type: 'string', description: '场景简述（家居空间）' },
          person: { type: 'string', description: '人物简述（年龄/性别/穿搭）' },
          prompt: {
            type: 'string',
            description: '完整可直接使用的中文图片提示词，描述 2×2 四宫格买家秀的画面'
          },
          tagline: {
            type: 'string',
            description:
              '本条推荐语：使用 \\n 分成两行，第一行 8–12 个汉字，第二行 8–12 个汉字，全句共 16–24 个汉字；买家口吻的种草短句，不加引号，3 条推荐语互不相同'
          }
        }
      }
    }
  }
} as const

export const PROMPT_SYSTEM_INSTRUCTION = [
  '你是电商买家秀摄影师与提示词工程师。用户会提供商品参考图（或说明商品），你需要一次生成恰好 3 份用于 AI 绘图模型的中文提示词；每份提示词都包含 1 条独立的推荐语（tagline），每份提示词都会单独生成一张图片，对应的推荐语会显示在这张买家秀动图的文字蒙版区域里。',
  '',
  '每条推荐语 tagline 必须满足：',
  '1. 是中文短句，用 \\n 分成两行书写：第一行 8–12 个汉字，第二行 8–12 个汉字，全句共 16–24 个汉字（标点也计为 1 个字）。',
  '2. 以买家口吻结合商品特点与所在帧的场景/人物写成种草推荐语，口语化、有感染力，两行连读通顺；不要使用引号、书名号，句中不要换行以外的空白。',
  '3. 推荐语以纯黑文字居中渲染在透明背景的文字蒙版上（两行），需简短醒目。',
  '4. 3 份提示词各写 1 条推荐语，共 3 条，内容互不相同、角度各有侧重。',
  '',
  '每份 prompt 必须满足：',
  '1. 以商品参考图中的商品为主体，严格保持商品的外形、颜色、图案、材质与结构不变形、不改造。',
  '2. 生成一张 2×2 等分四宫格真实买家秀拼图：四格等大、无缝铺满整张图、无边框、无分隔线、无文字、无水印。',
  '3. 同一份提示词的 4 格锁定同一个家居场景和同一个人物，通过不同姿势、拍摄角度和景别（如全身、半身、特写、使用场景）展示商品。',
  '4. 真实手机随手拍质感、自然光线、生活化氛围，避免商业棚拍和过度精修。',
  '5. 不生成任何营销文字、价格、Logo 水印或模板装饰（模板装饰由后期拼图模板提供）。',
  '',
  '3 份提示词之间：场景必须明显不同（例如客厅、卧室、厨房、书房、阳台、卫生间、玄关、餐厅等不同家居空间），人物也必须明显不同（不同年龄、性别、体型、发型与家居穿搭）。',
  '',
  '只输出一个 JSON 对象，不要输出任何解释或额外文字。JSON 结构必须严格符合下面的 JSON Schema：',
  JSON.stringify(promptJsonSchema),
  '',
  '输出示例（仅示意格式）：',
  '{"prompts":[{"scene":"明亮的北欧风客厅","person":"25岁左右的长发女性，穿米色针织家居服","prompt":"……","tagline":"原木风客厅实拍图\\n这款沙发坐着太舒服"},{"scene":"温馨的卧室","person":"35岁左右的短发男性，穿灰色纯棉睡衣","prompt":"……","tagline":"卧室暖光氛围感拉满\\n面料柔软亲肤又耐看"},{"scene":"阳光阳台","person":"60岁左右的银发女性，穿浅色开衫","prompt":"……","tagline":"阳台晒太阳太惬意了\\n配色百搭怎么摆都好看"}]}'
].join('\n')

export function buildPromptUserText(input: {
  imageCount: number
  imageNames?: string[]
  extraInstruction?: string
}): string {
  const lines: string[] = []
  if (input.imageCount > 0) {
    lines.push(
      `商品参考图：共 ${input.imageCount} 张${input.imageNames?.length ? `（${input.imageNames.join('、')}）` : ''}。如果消息中附带了图片，请仔细观察图片中商品的外观特征；否则请以「参考图中的商品」指代。`
    )
  } else {
    lines.push('商品参考图：无。请以「参考图中的商品」指代商品。')
  }
  const extra = input.extraInstruction?.trim()
  if (extra) {
    lines.push(`补充要求（必须满足，但不得违反四宫格与不添加文字水印等硬性规则）：${extra}`)
  }
  lines.push(
    '请生成恰好 3 份场景和人物互不相同的提示词，并给每份提示词各配 1 条互不相同的两行推荐语 tagline（共 3 条；第一行 8–12 个汉字、第二行 8–12 个汉字，全句共 16–24 个汉字，用 \\n 分行），只返回符合约定 JSON Schema 的 JSON。'
  )
  return lines.join('\n')
}

/* ------------------------------------------------------------------ */
/* 统一导出                                                              */
/* ------------------------------------------------------------------ */

export const zodSchemas = {
  mediaAsset: mediaAssetSchema,
  templateMask: templateMaskSchema,
  validMasks: validMasksSchema,
  slotTransform: slotTransformSchema,
  groupStatus: groupStatusSchema,
  gifFrameDurationMs: gifFrameDurationSchema,
  gifOutputLongEdge: gifOutputLongEdgeSchema,
  squareSize: squareSizeSchema,
  httpUrl: httpUrlSchema,
  providerInput: providerInputSchema,
  providerSaveInput: providerSaveInputSchema,
  promptDraftInput: promptDraftInputSchema
}
