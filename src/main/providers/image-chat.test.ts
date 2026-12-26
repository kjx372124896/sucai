import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OpenAiChatImageProviderConfig } from '@shared/contracts'
import { makePng } from '../storage/png-fixture'
import { createOpenAiChatImageProvider } from './image-chat'
import { sendJson, startTestServer, type TestServer } from './test-server'
import type { ProviderError } from './types'

const API_KEY = 'sk-chat-image-secret-55555'
const IMG_BYTES = makePng(5, 5)
const IMG_B64 = Buffer.from(IMG_BYTES).toString('base64')
const DATA_URL = `data:image/png;base64,${IMG_B64}`

function config(
  overrides: Partial<OpenAiChatImageProviderConfig> = {}
): OpenAiChatImageProviderConfig {
  return {
    id: 'c1',
    kind: 'image',
    protocol: 'openai-chat-image',
    name: '网关图片',
    baseUrl: `${server.url}/v1`,
    model: 'gateway-image-model',
    apiKeyRef: 'c1',
    supportsReferences: true,
    ...overrides
  }
}

const refs = [{ bytes: makePng(2, 2), mimeType: 'image/png', fileName: 'ref.png' }]

let server: TestServer

beforeAll(async () => {
  server = await startTestServer()
})
afterAll(async () => {
  await server.close()
})
beforeEach(() => {
  server.requests.length = 0
  server.setHandler((_req, res) =>
    sendJson(res, 200, {
      choices: [{ message: { images: [{ type: 'image_url', image_url: { url: DATA_URL } }] } }]
    })
  )
})

describe('openai-chat-image provider', () => {
  it('posts prompt to /chat/completions and parses message.images[]', async () => {
    const provider = createOpenAiChatImageProvider(config(), API_KEY)
    const out = await provider.generate(
      { prompt: '四宫格提示词', referenceImages: [], size: '1024x1024' },
      new AbortController().signal
    )
    expect(Buffer.from(out.bytes).equals(Buffer.from(IMG_BYTES))).toBe(true)
    expect(out.mimeType).toBe('image/png')
    const req = server.requests[0]
    expect(req.url).toBe('/v1/chat/completions')
    expect(req.headers['authorization']).toBe(`Bearer ${API_KEY}`)
    const body = JSON.parse(req.text)
    expect(body.model).toBe('gateway-image-model')
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '四宫格提示词' }] }
    ])
  })

  it('attaches reference images only when supportsReferences is true', async () => {
    const withRefs = createOpenAiChatImageProvider(config({ supportsReferences: true }), API_KEY)
    await withRefs.generate(
      { prompt: 'p', referenceImages: refs, size: '1024x1024' },
      new AbortController().signal
    )
    let body = JSON.parse(server.requests[0].text)
    expect(body.messages[0].content).toHaveLength(2)
    expect(body.messages[0].content[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${Buffer.from(refs[0].bytes).toString('base64')}` }
    })

    const noRefs = createOpenAiChatImageProvider(config({ supportsReferences: false }), API_KEY)
    await noRefs.generate(
      { prompt: 'p', referenceImages: refs, size: '1024x1024' },
      new AbortController().signal
    )
    body = JSON.parse(server.requests[1].text)
    expect(body.messages[0].content).toHaveLength(1)
  })

  it('parses content array image_url parts', async () => {
    server.setHandler((_req, res) =>
      sendJson(res, 200, {
        choices: [
          {
            message: {
              content: [
                { type: 'text', text: 'done' },
                { type: 'image_url', image_url: { url: DATA_URL } }
              ]
            }
          }
        ]
      })
    )
    const provider = createOpenAiChatImageProvider(config(), API_KEY)
    const out = await provider.generate(
      { prompt: 'p', referenceImages: [], size: '1024x1024' },
      new AbortController().signal
    )
    expect(out.bytes.length).toBe(IMG_BYTES.length)
  })

  it('parses markdown image data URLs and http URLs from text content', async () => {
    server.setHandler((req, res) => {
      if (req.url === '/out.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.from(IMG_BYTES))
        return
      }
      sendJson(res, 200, {
        choices: [{ message: { content: `好的，图片如下：\n![result](${DATA_URL})` } }]
      })
    })
    const provider = createOpenAiChatImageProvider(config(), API_KEY)
    let out = await provider.generate(
      { prompt: 'p', referenceImages: [], size: '1024x1024' },
      new AbortController().signal
    )
    expect(Buffer.from(out.bytes).equals(Buffer.from(IMG_BYTES))).toBe(true)

    server.setHandler((req, res) => {
      if (req.url === '/out.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.from(IMG_BYTES))
        return
      }
      sendJson(res, 200, {
        choices: [{ message: { content: `![result](${server.url}/out.png)` } }]
      })
    })
    out = await provider.generate(
      { prompt: 'p', referenceImages: [], size: '1024x1024' },
      new AbortController().signal
    )
    expect(Buffer.from(out.bytes).equals(Buffer.from(IMG_BYTES))).toBe(true)

    // 纯 data URL 文本
    server.setHandler((_req, res) =>
      sendJson(res, 200, { choices: [{ message: { content: DATA_URL } }] })
    )
    out = await provider.generate(
      { prompt: 'p', referenceImages: [], size: '1024x1024' },
      new AbortController().signal
    )
    expect(out.bytes.length).toBe(IMG_BYTES.length)
  })

  it('returns invalid_response when no image is present', async () => {
    server.setHandler((_req, res) =>
      sendJson(res, 200, { choices: [{ message: { content: '抱歉，我无法生成图片' } }] })
    )
    const provider = createOpenAiChatImageProvider(config(), API_KEY)
    const err = (await provider
      .generate(
        { prompt: 'p', referenceImages: [], size: '1024x1024' },
        new AbortController().signal
      )
      .catch((e) => e)) as ProviderError
    expect(err.code).toBe('invalid_response')
  })

  it('maps HTTP errors', async () => {
    server.setHandler((_req, res) =>
      sendJson(res, 429, { error: { message: 'too many requests' } })
    )
    const provider = createOpenAiChatImageProvider(config(), API_KEY)
    const err = (await provider
      .generate(
        { prompt: 'p', referenceImages: [], size: '1024x1024' },
        new AbortController().signal
      )
      .catch((e) => e)) as ProviderError
    expect(err.code).toBe('rate_limit')
  })
})
