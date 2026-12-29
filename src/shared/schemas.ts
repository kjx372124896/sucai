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

export function promptJsonSchemaForCount(count: number) {
  const n = count === 1 ? 1 : 3
  return {
    type: 'object',
    required: ['prompts'],
    properties: {
      prompts: {
        type: 'array',
        minItems: n,
        maxItems: n,
        description:
          n === 1
            ? '恰好 1 份提示词，场景、人物与推荐语都要与已有提示词不同'
            : '恰好 3 份提示词，场景、人物、拍照角度与推荐语互不相同',
        items: {
          type: 'object',
          required: ['scene', 'person', 'prompt', 'tagline'],
          properties: {
            scene: { type: 'string', description: '场景简述（家居空间）' },
            person: {
              type: 'string',
              description: '人物简述（年龄/性别/穿搭）；无人出镜时填写「无人出镜」'
            },
            prompt: {
              type: 'string',
              description:
                '完整可直接使用的中文图片提示词，描述 2×2 四宫格买家秀的画面，并明确写出用户指定的 4 个拍照角度'
            },
            tagline: {
              type: 'string',
              description:
                '本条推荐语：使用 \\n 分成两行，第一行 8–12 个汉字，第二行 8–12 个汉字，全句共 16–24 个汉字；买家口吻的种草短句，不加引号，各条推荐语互不相同'
            }
          }
        }
      }
    }
  } as const
}

const promptJsonSchemaBase = {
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

export const promptJsonSchema = promptJsonSchemaBase

/* ------------------------------------------------------------------ */
/* 随机提示词规划：保证 3 份的拍照角度互不重复、人物有/无混合              */
/* ------------------------------------------------------------------ */

/** 拍照角度池：每份提示词从中抽取 4 个互不相同的角度，3 份之间也互不重复。 */
export const PROMPT_ANGLE_POOL = [
  '正面平视全身',
  '正面平视半身',
  '正面平视近景',
  '左侧45度全身',
  '右侧45度半身',
  '正侧面全身',
  '正侧面半身',
  '背面全身',
  '背面半身',
  '回眸侧身近景',
  '高角度俯拍全身',
  '高角度俯拍半身',
  '低角度仰拍全身',
  '低角度仰拍半身',
  '平视细节特写',
  '斜45度细节特写',
  '手持商品特写',
  '使用中的抓拍中景',
  '坐姿侧面半身',
  '站姿正面全身',
  '蹲姿俯拍全身',
  '桌面平拍中景',
  '镜前自拍半身',
  '第一人称视角抓拍'
] as const

export const PROMPT_SCENE_POOL = [
  '客厅',
  '卧室',
  '厨房',
  '餐厅',
  '书房',
  '阳台',
  '卫生间',
  '玄关',
  '衣帽间',
  '儿童房',
  '飘窗角',
  '露台',
  '咖啡角',
  '楼梯间',
  '洗衣房',
  '榻榻米房',
  '开放式餐厨',
  '庭院'
] as const

export const PROMPT_STYLE_POOL = [
  '原木风',
  '奶油风',
  '北欧简约',
  '现代极简',
  '日式侘寂',
  '复古中古',
  '法式轻奢',
  '清新ins风',
  '工业风',
  '田园风'
] as const

export const PROMPT_LIGHTING_POOL = [
  '清晨自然光',
  '午后阳光斜照',
  '阴天柔和散射光',
  '傍晚暖黄灯光',
  '室内明亮顶灯',
  '窗边侧逆光',
  '夜晚温馨台灯',
  '柔和暖光补光',
  '百叶窗自然光影',
  '清晨薄雾柔光'
] as const

export const PROMPT_PERSON_POOL = [
  '20岁左右长发女生，穿浅色家居服',
  '25岁左右短发女生，穿米色针织衫',
  '28岁左右戴眼镜男生，穿灰色卫衣',
  '30岁左右职场女性，穿白色衬衫',
  '32岁左右健壮男生，穿深蓝家居服',
  '35岁左右温柔妈妈，穿浅杏色针织裙',
  '40岁左右成熟男性，穿藏青色POLO衫',
  '50岁左右和蔼阿姨，穿碎花家居服',
  '60岁左右银发奶奶，穿浅灰开衫',
  '25岁左右运动风男生，穿黑色运动套装',
  '22岁左右清纯女生，穿白色T恤',
  '38岁左右居家男性，穿条纹衬衫',
  '45岁左右知性女性，穿墨绿色家居服',
  '55岁左右精神大爷，穿卡其色马甲',
  '26岁左右丸子头女生，穿奶油色卫衣',
  '33岁左右胡须男性，穿亚麻衬衫'
] as const

export const NO_PERSON_DESCRIPTION = '无人出镜（画面中不出现任何人物、手部或身体局部）'

export type PromptPlan = {
  scene: string
  lighting: string
  hasPerson: boolean
  /** 有人物时的人设参考；无人出镜时为空字符串 */
  person: string
  angles: [string, string, string, string]
}

function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function takeFromPool(
  pool: readonly string[],
  count: number,
  avoid: readonly string[],
  rng: () => number
): string[] {
  const picked: string[] = []
  for (const x of shuffled(pool, rng)) {
    if (picked.length >= count) break
    if (!picked.includes(x) && !avoid.includes(x)) picked.push(x)
  }
  // 池子耗尽（理论上不会发生）时才允许复用已避开的项
  if (picked.length < count) {
    for (const x of shuffled(pool, rng)) {
      if (picked.length >= count) break
      if (!picked.includes(x)) picked.push(x)
    }
  }
  return picked
}

function pickPersonFlags(count: number, avoidFlags: boolean[], rng: () => number): boolean[] {
  if (count === 1) {
    if (avoidFlags.length === 0) return [rng() < 0.6]
    const withCount = avoidFlags.filter(Boolean).length
    const withoutCount = avoidFlags.length - withCount
    if (withCount > withoutCount) return [false]
    if (withoutCount > withCount) return [true]
    return [rng() < 0.5]
  }
  const patterns =
    count === 2
      ? [
          [true, false],
          [false, true]
        ]
      : [
          [true, true, false],
          [true, false, true],
          [false, true, true],
          [true, false, false],
          [false, true, false],
          [false, false, true]
        ]
  const pick = patterns[Math.floor(rng() * patterns.length) % patterns.length]
  return pick.slice(0, count)
}

/**
 * 生成本次提示词的结构约束：每份 4 个拍照角度，批内两两不重复；
 * 3 份时人物必有「有人出镜」与「无人出镜」混合；单份重生成时优先避开已有角度/场景并平衡人物有无。
 */
export function createPromptPlans(input: {
  count: number
  avoidAngles?: readonly string[]
  avoidScenes?: readonly string[]
  avoidHasPerson?: readonly boolean[]
  rng?: () => number
}): PromptPlan[] {
  const rng = input.rng ?? Math.random
  const count = Math.max(0, Math.min(3, Math.floor(input.count)))
  if (count === 0) return []
  const avoidAngles = input.avoidAngles ?? []
  const avoidScenes = input.avoidScenes ?? []
  const angles = takeFromPool(PROMPT_ANGLE_POOL, count * 4, avoidAngles, rng)
  const sceneBases = takeFromPool(PROMPT_SCENE_POOL, count, avoidScenes, rng)
  const styles = shuffled(PROMPT_STYLE_POOL, rng)
  const lightings = takeFromPool(PROMPT_LIGHTING_POOL, count, [], rng)
  const persons = takeFromPool(PROMPT_PERSON_POOL, count, [], rng)
  const flags = pickPersonFlags(count, [...(input.avoidHasPerson ?? [])], rng)
  return Array.from({ length: count }, (_, i) => ({
    scene: `${styles[i % styles.length]}${sceneBases[i]}`,
    lighting: lightings[i],
    hasPerson: flags[i],
    person: flags[i] ? persons[i] : '',
    angles: angles.slice(i * 4, i * 4 + 4) as [string, string, string, string]
  }))
}

/** 从已有提示词文本中识别已经使用过的角度名称（用于单份重新生成时避让）。 */
export function detectUsedPromptAngles(texts: readonly string[]): string[] {
  const joined = texts.join('\n')
  return PROMPT_ANGLE_POOL.filter((angle) => joined.includes(angle))
}

/** 从已有提示词的场景描述中识别已经使用过的家居空间（用于单份重新生成时避让）。 */
export function detectUsedPromptScenes(scenes: readonly string[]): string[] {
  const joined = scenes.join('\n')
  return PROMPT_SCENE_POOL.filter((scene) => joined.includes(scene))
}

/** 判断已有提示词的人物字段是否表示「有人物」。 */
export function promptHasPerson(person: string): boolean {
  const s = person.trim()
  if (!s) return false
  return !/^(无|无人|无人物|无人出镜|不需要人物|不出现人物|none|no)/i.test(s)
}

function buildPromptExample(count: number): string {
  const examples = [
    {
      scene: '明亮的北欧风客厅',
      person: '25岁左右的长发女性，穿米色针织家居服',
      prompt: '……',
      tagline: '原木风客厅实拍图\n这款沙发坐着太舒服'
    },
    {
      scene: '温馨的卧室',
      person: '35岁左右的短发男性，穿灰色纯棉睡衣',
      prompt: '……',
      tagline: '卧室暖光氛围感拉满\n面料柔软亲肤又耐看'
    },
    {
      scene: '阳光阳台',
      person: '60岁左右的银发女性，穿浅色开衫',
      prompt: '……',
      tagline: '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
    }
  ]
  return JSON.stringify({ prompts: examples.slice(0, count) })
}

export function buildPromptSystemInstruction(count: number = 3): string {
  const n = count === 1 ? 1 : 3
  const lines = [
    n === 1
      ? '你是电商买家秀摄影师与提示词工程师。用户会提供商品参考图（或说明商品），并给出 1 份提示词的固定约束（场景方向、光线氛围、人物要求、4 个拍照角度）。你需要生成恰好 1 份用于 AI 绘图模型的中文提示词，并配 1 条独立的推荐语（tagline），它会显示在这张买家秀动图的文字蒙版区域里。'
      : '你是电商买家秀摄影师与提示词工程师。用户会提供商品参考图（或说明商品），并给出 3 份提示词各自的固定约束（场景方向、光线氛围、人物要求、4 个拍照角度）。你需要一次生成恰好 3 份用于 AI 绘图模型的中文提示词；每份提示词都包含 1 条独立的推荐语（tagline），每份提示词都会单独生成一张图片，对应的推荐语会显示在这张买家秀动图的文字蒙版区域里。',
    '',
    '每条推荐语 tagline 必须满足：',
    '1. 是中文短句，用 \\n 分成两行书写：第一行 8–12 个汉字，第二行 8–12 个汉字，全句共 16–24 个汉字（标点也计为 1 个字）。',
    '2. 以买家口吻结合商品特点与所在帧的场景/人物写成种草推荐语，口语化、有感染力，两行连读通顺；不要使用引号、书名号，句中不要换行以外的空白。',
    '3. 推荐语以纯黑文字居中渲染在透明背景的文字蒙版上（两行），需简短醒目。',
    n === 1
      ? '4. 本次只写 1 条推荐语，措辞不得与用户列出的已有推荐语重复。'
      : '4. 3 份提示词各写 1 条推荐语，共 3 条，内容互不相同、角度各有侧重。',
    '',
    '每份 prompt 必须满足：',
    '1. 以商品参考图中的商品为主体，严格保持商品的外形、颜色、图案、材质与结构不变形、不改造。',
    '2. 生成一张 2×2 等分四宫格真实买家秀拼图：四格等大、无缝铺满整张图、无边框、无分隔线、无文字、无水印。',
    '3. 同一份提示词的 4 格锁定同一个家居场景、同一光线氛围；有人物时 4 格锁定同一个人物，通过不同姿势、拍摄角度和景别展示商品。',
    '4. 严格采用用户为该份指定的 4 个拍照角度：4 格各用一个、每格角度互不重复，并在这份 prompt 中明确写出每个角度名称，不得省略、替换或合并。',
    '5. 严格服从人物要求：要求有人物时按人设参考描述同一人物；要求无人出镜时，4 格中不得出现任何人物、手部或身体局部，只展示商品与场景。',
    '6. 真实手机随手拍质感、自然光线、生活化氛围，避免商业棚拍和过度精修。',
    '7. 不生成任何营销文字、价格、Logo 水印或模板装饰（模板装饰由后期拼图模板提供）。',
    '',
    n === 1
      ? '生成的这 1 份提示词必须与用户列出的已有提示词明显不同：场景、人物（是否有人物）、4 个拍照角度、光线氛围与构图都不得与已有提示词相同或相似。'
      : '3 份提示词之间：4 格拍照角度必须两两不重复（合计 12 个不同角度），严禁复用；场景必须明显不同，人物必须明显不同（至少 1 份有人物、至少 1 份无人出镜），光线氛围与构图也需明显不同。',
    '',
    '只输出一个 JSON 对象，不要输出任何解释或额外文字。JSON 结构必须严格符合下面的 JSON Schema：',
    JSON.stringify(promptJsonSchemaForCount(n)),
    '',
    '输出示例（仅示意格式）：',
    buildPromptExample(n)
  ]
  return lines.join('\n')
}

export const PROMPT_SYSTEM_INSTRUCTION = buildPromptSystemInstruction(3)

export function buildPromptUserText(input: {
  imageCount: number
  imageNames?: string[]
  extraInstruction?: string
  plans?: PromptPlan[]
  regenerate?: boolean
  avoidPrompts?: Array<{ scene: string; person: string; prompt: string }>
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

  const plans = input.plans
  if (plans && plans.length > 0) {
    const n = plans.length
    lines.push(
      n === 1
        ? '请严格按下面的固定约束生成恰好 1 份提示词，并配 1 条两行推荐语 tagline（第一行 8–12 个汉字、第二行 8–12 个汉字，全句共 16–24 个汉字，用 \\n 分行）：'
        : '请严格按下面 3 份提示词各自的固定约束生成恰好 3 份提示词，并给每份各配 1 条互不相同的两行推荐语 tagline（共 3 条；第一行 8–12 个汉字、第二行 8–12 个汉字，全句共 16–24 个汉字，用 \\n 分行）：'
    )
    plans.forEach((plan, i) => {
      lines.push(
        `第 ${i + 1} 份固定约束（必须严格执行）：`,
        `- 场景方向：${plan.scene}（家居空间）`,
        `- 光线氛围：${plan.lighting}`,
        `- 人物要求：${
          plan.hasPerson
            ? `必须有人物，人设参考：${plan.person}`
            : '必须无人出镜，画面中不得出现任何人物、手部或身体局部'
        }`,
        `- 四个拍照角度（四格各用一个、互不重复，并在这份 prompt 中明确写出这些角度名称）：${plan.angles.join('、')}`
      )
    })
    if (n > 1) {
      lines.push(
        '注意：3 份提示词的 4 个拍照角度必须两两不重复，场景、人物有无、光线与构图也必须明显不同，不得套用相同句式或相同四格安排。'
      )
    }
    if (input.avoidPrompts && input.avoidPrompts.length > 0) {
      lines.push(
        '以下已有提示词必须避开，新提示词不得与其场景、人物、拍照角度、光线或推荐语相同或相似：'
      )
      input.avoidPrompts.forEach((p, i) => {
        const snippet = p.prompt.replace(/\s+/g, ' ').slice(0, 120)
        lines.push(
          `已有 ${i + 1}：场景「${p.scene || '未填写'}」；人物「${p.person || '无人出镜'}」；提示词摘要「${snippet}」`
        )
      })
    }
    lines.push('只返回符合约定 JSON Schema 的 JSON。')
    return lines.join('\n')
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
