import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OpenAiImagesProviderConfig } from '@shared/contracts'
import { makePng } from '../storage/png-fixture'
import { createOpenAiImagesProvider } from './image-openai-images'
import { sendJson, startTestServer, type TestServer } from './test-server'
import type { ProviderError } from './types'

const API_KEY = 'sk-image-secret-987654321'
const IMG_BYTES = makePng(4, 4)
const IMG_B64 = Buffer.from(IMG_BYTES).toString('base64')

function config(overrides: Partial<OpenAiImagesProviderConfig> = {}): OpenAiImagesProviderConfig {
  return {
    id: 'i1',
    kind: 'image',
    protocol: 'openai-images',
    name: '图片',
    baseUrl: `${server.url}/v1`,
    model: 'image-model-x',
    apiKeyRef: 'i1',
    defaultSize: '1024x1024',
    ...overrides
  }
}

const refs = [
  { bytes: makePng(2, 2), mimeType: 'image/png', fileName: 'ref1.png' },
  { bytes: makePng(3, 2), mimeType: 'image/png', fileName: 'ref2.png' }
]

let server: TestServer

beforeAll(async () => {
  server = await startTestServer()
})
afterAll(async () => {
  await server.close()
})
beforeEach(() => {
  server.requests.length = 0
  server.setHandler((_req, res) => sendJson(res, 200, { data: [{ b64_json: IMG_B64 }] }))
})

describe('openai-images provider', () => {
  it('uses /images/generations JSON without reference images', async () => {
    const provider = createOpenAiImagesProvider(config(), API_KEY)
    const out = await provider.generate(
      { prompt: '四宫格提示词', referenceImages: [], size: '1536x1536' },
      new AbortController().signal
    )
    expect(Array.from(out.bytes)).toEqual(Array.from(IMG_BYTES))
    expect(out.mimeType).toBe('image/png')

    const req = server.requests[0]
    expect(req.method).toBe('POST')
    expect(req.url).toBe('/v1/images/generations')
    expect(req.headers['authorization']).toBe(`Bearer ${API_KEY}`)
    expect(String(req.headers['content-type'])).toContain('application/json')
    const body = JSON.parse(req.text)
    expect(body).toMatchObject({
      model: 'image-model-x',
      prompt: '四宫格提示词',
      n: 1,
      size: '1536x1536'
    })
  })

  it('uses multipart /images/edits with image[] when reference images exist', async () => {
    const provider = createOpenAiImagesProvider(config(), API_KEY)
    const out = await provider.generate(
      { prompt: '四宫格提示词', referenceImages: refs, size: '1024x1024' },
      new AbortController().signal
    )
    expect(out.bytes.length).toBe(IMG_BYTES.length)

    const req = server.requests[0]
    expect(req.url).toBe('/v1/images/edits')
    expect(String(req.headers['content-type'])).toMatch(/^multipart\/form-data; boundary=/)
    expect(req.headers['authorization']).toBe(`Bearer ${API_KEY}`)
    const text = req.text
    expect(text.match(/name="image\[\]"/g)).toHaveLength(2)
    expect(text).toContain('filename="ref1.png"')
    expect(text).toContain('filename="ref2.png"')
    expect(text).toContain('name="size"')
    expect(text).toContain('1024x1024')
    expect(text).toContain('name="n"')
    expect(text).toContain('name="prompt"')
    expect(text).toContain('name="model"')
  })

  it('downloads the image when the response returns an http(s) url', async () => {
    server.setHandler((req, res) => {
      if (req.url === '/files/out.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.from(IMG_BYTES))
        return
      }
      sendJson(res, 200, { data: [{ url: `${server.url}/files/out.png` }] })
    })
    const provider = createOpenAiImagesProvider(config(), API_KEY)
    const out = await provider.generate(
      { prompt: 'p', referenceImages: [], size: '1024x1024' },
      new AbortController().signal
    )
    expect(Buffer.from(out.bytes).equals(Buffer.from(IMG_BYTES))).toBe(true)
    expect(out.mimeType).toBe('image/png')
    expect(server.requests.map((r) => r.url)).toEqual(['/v1/images/generations', '/files/out.png'])
  })

  it('rejects non-http(s) urls, non-image MIME downloads and empty data', async () => {
    const provider = createOpenAiImagesProvider(config(), API_KEY)
    const ac = new AbortController().signal

    server.setHandler((_req, res) =>
      sendJson(res, 200, { data: [{ url: 'file:///C:/secret.png' }] })
    )
    let err = (await provider
      .generate({ prompt: 'p', referenceImages: [], size: '1024x1024' }, ac)
      .catch((e) => e)) as ProviderError
    expect(err.code).toBe('invalid_response')
    expect(err.message).toMatch(/协议|http/)

    server.setHandler((req, res) => {
      if (req.url === '/files/out.png') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end('<html>not an image</html>')
        return
      }
      sendJson(res, 200, { data: [{ url: `${server.url}/files/out.png` }] })
    })
    err = await provider
      .generate({ prompt: 'p', referenceImages: [], size: '1024x1024' }, ac)
      .catch((e) => e)
    expect(err.code).toBe('invalid_response')

    server.setHandler((_req, res) => sendJson(res, 200, { data: [] }))
    err = await provider
      .generate({ prompt: 'p', referenceImages: [], size: '1024x1024' }, ac)
      .catch((e) => e)
    expect(err.code).toBe('invalid_response')
  })

  it('maps HTTP errors without leaking the key', async () => {
    server.setHandler((_req, res) => sendJson(res, 401, { error: { message: 'invalid api key' } }))
    const provider = createOpenAiImagesProvider(config(), API_KEY)
    const err = (await provider
      .generate(
        { prompt: 'p', referenceImages: [], size: '1024x1024' },
        new AbortController().signal
      )
      .catch((e) => e)) as ProviderError
    expect(err.code).toBe('auth')
    expect(err.message).not.toContain(API_KEY)
  })
})
