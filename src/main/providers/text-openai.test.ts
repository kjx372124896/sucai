import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { TextProviderConfig } from '@shared/contracts'
import { makePng } from '../storage/png-fixture'
import { createOpenAiTextProvider } from './text-openai'
import { sendJson, startTestServer, type TestServer } from './test-server'
import { ProviderError } from './types'

const API_KEY = 'sk-text-secret-abcdef123456789'

const validTaglines = [
  '原木风客厅实拍图\n这款沙发坐着太舒服',
  '卧室暖光氛围感拉满\n面料柔软亲肤又耐看',
  '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
]

const validPrompts = {
  prompts: [
    { scene: '客厅', person: '年轻女性', prompt: '提示词一', tagline: validTaglines[0] },
    { scene: '卧室', person: '中年男性', prompt: '提示词二', tagline: validTaglines[1] },
    { scene: '阳台', person: '老人', prompt: '提示词三', tagline: validTaglines[2] }
  ]
}

function config(overrides: Partial<TextProviderConfig> = {}): TextProviderConfig {
  return {
    id: 't1',
    kind: 'text',
    protocol: 'openai-chat',
    name: '文本',
    baseUrl: `${server.url}/v1`,
    model: 'text-model-x',
    apiKeyRef: 't1',
    supportsImages: false,
    ...overrides
  }
}

const input = {
  promptSystem: '系统指令',
  userText: '用户消息',
  productImages: [{ bytes: makePng(1, 1), mimeType: 'image/png' }]
}

let server: TestServer

beforeAll(async () => {
  server = await startTestServer()
})
afterAll(async () => {
  await server.close()
})
beforeEach(() => {
  server.requests.length = 0
  server.setHandler((_req, res) => {
    sendJson(res, 200, { choices: [{ message: { content: JSON.stringify(validPrompts) } }] })
  })
})

describe('openai-chat text provider', () => {
  it('posts to /chat/completions with model, response_format and system+user messages', async () => {
    const provider = createOpenAiTextProvider(config(), API_KEY)
    const out = await provider.generatePrompts(input, new AbortController().signal)
    expect(out).toHaveLength(3)
    expect(out[0].prompt).toBe('提示词一')
    expect(out.map((p) => p.tagline)).toEqual(validTaglines)

    expect(server.requests).toHaveLength(1)
    const req = server.requests[0]
    expect(req.method).toBe('POST')
    expect(req.url).toBe('/v1/chat/completions')
    expect(req.headers['authorization']).toBe(`Bearer ${API_KEY}`)
    const body = JSON.parse(req.text)
    expect(body.model).toBe('text-model-x')
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[0]).toEqual({ role: 'system', content: '系统指令' })
    // supportsImages=false 时即使传了图片也只用纯文本
    expect(body.messages[1]).toEqual({ role: 'user', content: '用户消息' })
  })

  it('attaches product reference images as data URLs when supportsImages is true', async () => {
    const png = makePng(2, 1)
    const provider = createOpenAiTextProvider(config({ supportsImages: true }), API_KEY)
    await provider.generatePrompts(
      { ...input, productImages: [{ bytes: png, mimeType: 'image/png' }] },
      new AbortController().signal
    )
    const body = JSON.parse(server.requests[0].text)
    const content = body.messages[1].content
    expect(Array.isArray(content)).toBe(true)
    expect(content[0]).toEqual({ type: 'text', text: '用户消息' })
    expect(content[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${Buffer.from(png).toString('base64')}` }
    })
  })

  it('falls back to plain text when supportsImages is true but no local images exist', async () => {
    const provider = createOpenAiTextProvider(config({ supportsImages: true }), API_KEY)
    await provider.generatePrompts({ ...input, productImages: [] }, new AbortController().signal)
    const body = JSON.parse(server.requests[0].text)
    expect(body.messages[1].content).toBe('用户消息')
  })

  it('parses code-fenced JSON and content arrays', async () => {
    server.setHandler((_req, res) => {
      sendJson(res, 200, {
        choices: [
          {
            message: {
              content: [
                { type: 'text', text: '```json\n' + JSON.stringify(validPrompts) + '\n```' }
              ]
            }
          }
        ]
      })
    })
    const provider = createOpenAiTextProvider(config(), API_KEY)
    const out = await provider.generatePrompts(input, new AbortController().signal)
    expect(out.map((p) => p.prompt)).toEqual(['提示词一', '提示词二', '提示词三'])
    expect(out[1].tagline).toBe(validTaglines[1])
  })

  it('maps a missing or malformed per-prompt tagline to invalid_response', async () => {
    for (const tagline of [undefined, '太短了', '第一行八个字呀呀\n第二行八个字呀呀\n第三行']) {
      server.setHandler((_req, res) => {
        const prompts = JSON.parse(JSON.stringify(validPrompts.prompts))
        if (tagline === undefined) delete prompts[1].tagline
        else prompts[1].tagline = tagline
        sendJson(res, 200, { choices: [{ message: { content: JSON.stringify({ prompts }) } }] })
      })
      const provider = createOpenAiTextProvider(config(), API_KEY)
      const err = await provider
        .generatePrompts(input, new AbortController().signal)
        .catch((e) => e)
      expect(err).toBeInstanceOf(ProviderError)
      expect(err.code).toBe('invalid_response')
      expect(err.message).toContain('提示词生成结果格式无效')
    }
  })

  it('maps HTTP 401/403 to auth without leaking the API key', async () => {
    server.setHandler((_req, res) => {
      sendJson(res, 401, { error: { message: `Incorrect API key provided: ${API_KEY}` } })
    })
    const provider = createOpenAiTextProvider(config(), API_KEY)
    const err = await provider.generatePrompts(input, new AbortController().signal).catch((e) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect(err.code).toBe('auth')
    expect(err.message).not.toContain(API_KEY)
    expect(err.message).not.toContain('sk-text')
    expect(err.message).toContain('401')
  })

  it('maps HTTP 429 to rate_limit', async () => {
    server.setHandler((_req, res) => {
      sendJson(res, 429, { error: { message: 'Rate limit reached' } })
    })
    const provider = createOpenAiTextProvider(config(), API_KEY)
    const err = await provider.generatePrompts(input, new AbortController().signal).catch((e) => e)
    expect(err.code).toBe('rate_limit')
    expect(err.message).toContain('Rate limit reached')
  })

  it('maps timeouts to timeout errors', async () => {
    server.setHandler((_req, res) => {
      setTimeout(() => sendJson(res, 200, { choices: [] }), 400)
    })
    const provider = createOpenAiTextProvider(config(), API_KEY, { timeoutMs: 60 })
    const err = await provider.generatePrompts(input, new AbortController().signal).catch((e) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect(err.code).toBe('timeout')
  })

  it('maps non-JSON content and malformed prompt JSON to invalid_response', async () => {
    server.setHandler((_req, res) =>
      sendJson(res, 200, { choices: [{ message: { content: 'hello' } }] })
    )
    const provider = createOpenAiTextProvider(config(), API_KEY)
    let err = await provider.generatePrompts(input, new AbortController().signal).catch((e) => e)
    expect(err.code).toBe('invalid_response')
    expect(err.message).toContain('提示词生成结果格式无效')

    server.setHandler((_req, res) =>
      sendJson(res, 200, {
        choices: [
          { message: { content: JSON.stringify({ prompts: validPrompts.prompts.slice(0, 2) }) } }
        ]
      })
    )
    err = await provider.generatePrompts(input, new AbortController().signal).catch((e) => e)
    expect(err.code).toBe('invalid_response')

    server.setHandler((_req, res) => sendJson(res, 200, { choices: [] }))
    err = await provider.generatePrompts(input, new AbortController().signal).catch((e) => e)
    expect(err.code).toBe('invalid_response')
  })

  it('maps network failures to network errors', async () => {
    const provider = createOpenAiTextProvider(config({ baseUrl: 'http://127.0.0.1:1/v1' }), API_KEY)
    const err = await provider.generatePrompts(input, new AbortController().signal).catch((e) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect(err.code).toBe('network')
    expect(err.message).not.toContain(API_KEY)
  })

  it('cancels immediately when the signal is already aborted', async () => {
    const ac = new AbortController()
    ac.abort()
    const provider = createOpenAiTextProvider(config(), API_KEY)
    const err = await provider.generatePrompts(input, ac.signal).catch((e) => e)
    expect(err.code).toBe('cancelled')
    expect(server.requests).toHaveLength(0)
  })

  it('cancels an in-flight request', async () => {
    server.setHandler((_req, res) => {
      setTimeout(() => sendJson(res, 200, { choices: [] }), 300)
    })
    const ac = new AbortController()
    const provider = createOpenAiTextProvider(config(), API_KEY)
    const pending = provider.generatePrompts(input, ac.signal).catch((e) => e)
    setTimeout(() => ac.abort(), 30)
    const err = await pending
    expect(err.code).toBe('cancelled')
  })
})
