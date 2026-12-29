import { describe, expect, it } from 'vitest'
import {
  PROMPT_ANGLE_POOL,
  PROMPT_SYSTEM_INSTRUCTION,
  buildPromptSystemInstruction,
  buildPromptUserText,
  createPromptPlans,
  detectUsedPromptAngles,
  detectUsedPromptScenes,
  isSquareSize,
  promptHasPerson,
  promptJsonSchema,
  zodSchemas
} from './schemas'

const textProvider = {
  kind: 'text',
  protocol: 'openai-chat',
  name: '文本模型',
  baseUrl: 'https://api.example.com/v1',
  model: 'gpt-x',
  apiKey: 'sk-test',
  supportsImages: false
}

const imageProvider = {
  kind: 'image',
  protocol: 'openai-images',
  name: '图片模型',
  baseUrl: 'https://api.example.com/v1',
  model: 'img-x',
  apiKey: 'sk-test',
  defaultSize: '1024x1024'
}

describe('isSquareSize', () => {
  it('accepts 1:1 and WxW square sizes', () => {
    expect(isSquareSize('1:1')).toBe(true)
    expect(isSquareSize('1024x1024')).toBe(true)
    expect(isSquareSize('1536×1536')).toBe(true)
    expect(isSquareSize('2048x2048')).toBe(true)
    expect(isSquareSize('512x512')).toBe(true)
  })

  it('rejects non-square or malformed sizes', () => {
    expect(isSquareSize('1024x1536')).toBe(false)
    expect(isSquareSize('1792x1024')).toBe(false)
    expect(isSquareSize('16:9')).toBe(false)
    expect(isSquareSize('auto')).toBe(false)
    expect(isSquareSize('')).toBe(false)
    expect(isSquareSize('10x10')).toBe(false)
  })
})

describe('zodSchemas.providerInput / providerSaveInput', () => {
  it('accepts valid text and image providers', () => {
    const res = zodSchemas.providerSaveInput.safeParse({
      providers: [
        textProvider,
        imageProvider,
        { ...imageProvider, id: 'i2', protocol: 'openai-chat-image', supportsReferences: true }
      ],
      defaultTextProviderId: 't1',
      defaultImageProviderId: 'i1'
    })
    expect(res.success).toBe(true)
  })

  it('rejects non-square defaultSize for openai-images', () => {
    const res = zodSchemas.providerSaveInput.safeParse({
      providers: [{ ...imageProvider, defaultSize: '1024x1536' }]
    })
    expect(res.success).toBe(false)
  })

  it('rejects invalid baseUrl and empty model/name', () => {
    expect(
      zodSchemas.providerSaveInput.safeParse({
        providers: [{ ...textProvider, baseUrl: 'ftp://x' }]
      }).success
    ).toBe(false)
    expect(
      zodSchemas.providerSaveInput.safeParse({ providers: [{ ...textProvider, model: ' ' }] })
        .success
    ).toBe(false)
    expect(
      zodSchemas.providerSaveInput.safeParse({ providers: [{ ...textProvider, name: '' }] }).success
    ).toBe(false)
  })

  it('rejects kind/protocol mismatch', () => {
    const res = zodSchemas.providerSaveInput.safeParse({
      providers: [{ ...textProvider, kind: 'image' }]
    })
    expect(res.success).toBe(false)
  })

  it('allows null apiKey and omitted apiKey', () => {
    expect(zodSchemas.providerInput.safeParse({ ...textProvider, apiKey: null }).success).toBe(true)
    const { apiKey: _omitted, ...withoutKey } = textProvider
    expect(zodSchemas.providerInput.safeParse(withoutKey).success).toBe(true)
  })
})

describe('zodSchemas.validMasks', () => {
  it('requires exactly 3 valid masks inside bounds', () => {
    const m = { x: 0.1, y: 0.1, width: 0.2, height: 0.2, radius: 0.1 }
    expect(zodSchemas.validMasks.safeParse([m, m, m]).success).toBe(true)
    expect(zodSchemas.validMasks.safeParse([m, m]).success).toBe(false)
    expect(zodSchemas.validMasks.safeParse([m, m, { ...m, x: 0.95, width: 0.2 }]).success).toBe(
      false
    )
    expect(zodSchemas.validMasks.safeParse([m, m, { ...m, radius: 0.9 }]).success).toBe(false)
  })
})

describe('promptJsonSchema', () => {
  it('describes exactly 3 prompts, each with scene/person/prompt and its own two-line tagline', () => {
    expect(promptJsonSchema.required).toEqual(['prompts'])
    expect(promptJsonSchema.properties.prompts.minItems).toBe(3)
    expect(promptJsonSchema.properties.prompts.maxItems).toBe(3)
    const item = promptJsonSchema.properties.prompts.items
    expect(item.required).toEqual(['scene', 'person', 'prompt', 'tagline'])
    expect(item.properties.tagline.type).toBe('string')
    expect(item.properties.tagline.description).toMatch(/两行/)
    expect(item.properties.tagline.description).toMatch(/8–12/)
    expect(item.properties.tagline.description).toMatch(/16–24/)
  })
})

describe('prompt instructions', () => {
  it('asks the text model for 3 distinct taglines, each 16-24 chars in two lines of 8-12 chars', () => {
    expect(PROMPT_SYSTEM_INSTRUCTION).toContain('tagline')
    expect(PROMPT_SYSTEM_INSTRUCTION).toContain('推荐语')
    expect(PROMPT_SYSTEM_INSTRUCTION).toMatch(/3 条/)
    expect(PROMPT_SYSTEM_INSTRUCTION).toMatch(/两行/)
    expect(PROMPT_SYSTEM_INSTRUCTION).toMatch(/8–12/)
    expect(PROMPT_SYSTEM_INSTRUCTION).toMatch(/16–24/)
    expect(PROMPT_SYSTEM_INSTRUCTION).toContain('互不相同')
    const example = PROMPT_SYSTEM_INSTRUCTION.slice(
      PROMPT_SYSTEM_INSTRUCTION.lastIndexOf('{"prompts"')
    )
    const parsed = JSON.parse(example.trim()) as {
      prompts: Array<{ scene: string; person: string; prompt: string; tagline: string }>
    }
    expect(parsed.prompts).toHaveLength(3)
    for (const p of parsed.prompts) {
      const lines = p.tagline.split('\n')
      expect(lines).toHaveLength(2)
      for (const line of lines) {
        expect(Array.from(line).length).toBeGreaterThanOrEqual(8)
        expect(Array.from(line).length).toBeLessThanOrEqual(12)
      }
    }
    expect(new Set(parsed.prompts.map((p) => p.tagline)).size).toBe(3)
  })

  it('mentions the 3 taglines in the user message', () => {
    const text = buildPromptUserText({ imageCount: 1, imageNames: ['a.png'] })
    expect(text).toContain('推荐语')
    expect(text).toMatch(/3 条/)
    expect(text).toMatch(/8–12/)
    expect(text).toMatch(/16–24/)
  })
})

describe('random prompt plans', () => {
  it('assigns 12 distinct camera angles and mixes person presence across 3 prompts', () => {
    const plans = createPromptPlans({ count: 3, rng: () => 0.42 })
    expect(plans).toHaveLength(3)
    const angles = plans.flatMap((p) => p.angles)
    expect(angles).toHaveLength(12)
    expect(new Set(angles).size).toBe(12)
    expect(new Set(plans.map((p) => p.scene)).size).toBe(3)
    const hasPerson = plans.filter((p) => p.hasPerson)
    expect(hasPerson.length).toBeGreaterThanOrEqual(1)
    expect(hasPerson.length).toBeLessThanOrEqual(2)
    for (const p of plans) {
      expect(p.angles.every((a) => PROMPT_ANGLE_POOL.includes(a as never))).toBe(true)
      if (p.hasPerson) expect(p.person.length).toBeGreaterThan(0)
      else expect(p.person).toBe('')
    }
  })

  it('avoids used angles/scenes and balances person presence for single regeneration', () => {
    const first = createPromptPlans({ count: 3, rng: () => 0.1 })
    const usedAngles = first.flatMap((p) => p.angles)
    const usedScenes = first.map((p) => p.scene)
    const next = createPromptPlans({
      count: 1,
      avoidAngles: usedAngles,
      avoidScenes: ['客厅', '卧室'],
      avoidHasPerson: [true, true],
      rng: () => 0.7
    })
    expect(next).toHaveLength(1)
    expect(next[0].angles.every((a) => !usedAngles.includes(a))).toBe(true)
    expect(next[0].scene).not.toContain('客厅')
    expect(next[0].scene).not.toContain('卧室')
    expect(next[0].hasPerson).toBe(false)
    expect(usedScenes.length).toBe(3)
  })

  it('detects used angles/scenes and writes fixed constraints into the user message', () => {
    const plans = createPromptPlans({ count: 3, rng: () => 0.3 })
    const angles = plans.flatMap((p) => p.angles)
    const text = buildPromptUserText({
      imageCount: 1,
      imageNames: ['a.png'],
      plans,
      avoidPrompts: [{ scene: '客厅', person: '无人出镜', prompt: '已有提示词内容' }]
    })
    for (const angle of angles) expect(text).toContain(angle)
    expect(text).toContain('四个拍照角度')
    expect(text).toMatch(/必须无人出镜/)
    expect(text).toContain('已有提示词内容')
    expect(detectUsedPromptAngles([`四格分别为${angles.slice(0, 4).join('、')}`])).toEqual(
      expect.arrayContaining(angles.slice(0, 4))
    )
    expect(detectUsedPromptScenes(['明亮的客厅'])).toContain('客厅')
    expect(promptHasPerson('无人出镜')).toBe(false)
    expect(promptHasPerson('')).toBe(false)
    expect(promptHasPerson('25岁左右女性')).toBe(true)
  })

  it('builds a 1-prompt system instruction for single regeneration', () => {
    const single = buildPromptSystemInstruction(1)
    expect(single).toMatch(/恰好 1 份/)
    expect(single).toMatch(/minItems":1/)
    const parsed = JSON.parse(single.slice(single.lastIndexOf('{"prompts"'))) as {
      prompts: unknown[]
    }
    expect(parsed.prompts).toHaveLength(1)
  })
})
