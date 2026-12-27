import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { deflateSync } from 'node:zlib'

/* ------------------------------------------------------------------ */
/* PNG 夹具（测试用，纯 zlib 生成）                                        */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  Buffer.from(data).copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

export function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number]
): Buffer {
  const stride = width * 3
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1)
    raw[row] = 0
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y)
      const o = row + 1 + x * 3
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0))
  ])
}

export function makeSolidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  return encodePng(width, height, () => rgb)
}

function hashSeed(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 生成带 4 个明显不同色块的 2×2 四宫格买家秀测试图（被模拟图片模型返回）。 */
export function makeQuadGridPng(seedText: string, width = 480, height = 480): Buffer {
  const seed = hashSeed(seedText)
  const h = (n: number): number => (seed >>> (n % 24)) & 0xff
  const colors: Array<[number, number, number]> = [
    [180 + (h(0) % 60), 60 + (h(1) % 80), 70 + (h(2) % 80)],
    [60 + (h(3) % 80), 150 + (h(4) % 70), 90 + (h(5) % 80)],
    [70 + (h(6) % 80), 90 + (h(7) % 80), 180 + (h(8) % 60)],
    [190 + (h(9) % 50), 150 + (h(10) % 70), 60 + (h(11) % 70)]
  ]
  return encodePng(width, height, (x, y) => {
    const right = x >= Math.round(width / 2)
    const bottom = y >= Math.round(height / 2)
    const index = (bottom ? 2 : 0) + (right ? 1 : 0)
    return colors[index]
  })
}

/* ------------------------------------------------------------------ */
/* 模拟供应商 HTTP 服务                                                   */
/* ------------------------------------------------------------------ */

export type MockControl = {
  /** 提示词包含该子串的图片请求返回 500（模拟单组失败） */
  failPromptIncludes: string | null
  /** 图片请求延迟（毫秒），用于验证 3 路并发 */
  imageDelayMs: number
  /** 图片请求永不响应（模拟生成中应用被关闭） */
  hang: boolean
}

export type MockRequest = { kind: 'prompts' | 'image'; path: string; prompt?: string; time: number }

export type MockProvider = {
  url: string
  control: MockControl
  requests: MockRequest[]
  maxConcurrentImages: number
  reset(): void
  close(): Promise<void>
}

/** 3 份提示词各自的推荐语（两行、每行 8–12 字、共 16–24 字，互不相同） */
export const MOCK_TAGLINES = [
  '原木风客厅实拍图\n这款沙发坐着太舒服',
  '卧室暖光氛围感拉满\n面料柔软亲肤又耐看',
  '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
]

export const MOCK_PROMPTS = [
  {
    scene: '明亮客厅',
    person: '25 岁女性',
    prompt: '买家秀四宫格 A1：原木风客厅中的年轻女性，展示商品正面与侧面，真实手机拍摄',
    tagline: MOCK_TAGLINES[0]
  },
  {
    scene: '温馨卧室',
    person: '35 岁男性',
    prompt: '买家秀四宫格 B2：米色卧室中的中年男性，四种姿势展示商品，自然光',
    tagline: MOCK_TAGLINES[1]
  },
  {
    scene: '阳光阳台',
    person: '60 岁女性',
    prompt: '买家秀四宫格 C3：绿植阳台上的银发女性，展示商品细节与使用场景',
    tagline: MOCK_TAGLINES[2]
  }
]

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

type MultipartSummary = {
  fields: Record<string, string>
  images: Array<{ name: string; filename: string; size: number }>
}

/** 从 multipart/form-data 请求体中提取普通字段与文件字段（二进制按 latin1 原样切分）。 */
function parseMultipart(body: Buffer, contentType: string): MultipartSummary {
  const fields: Record<string, string> = {}
  const images: MultipartSummary['images'] = []
  const m = /boundary=([^;]+)/i.exec(contentType)
  if (!m) return { fields, images }
  const boundary = `--${m[1].trim().replace(/^"|"$/g, '')}`
  const text = body.toString('latin1')
  for (const rawPart of text.split(boundary).slice(1)) {
    const part = rawPart.replace(/^\r\n/, '')
    if (part.startsWith('--')) break
    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd < 0) continue
    const headers = part.slice(0, headerEnd)
    const content = part.slice(headerEnd + 4).replace(/\r\n$/, '')
    const nameMatch = /name="([^"]+)"/.exec(headers)
    if (!nameMatch) continue
    const name = nameMatch[1]
    const fileMatch = /filename="([^"]*)"/.exec(headers)
    if (fileMatch) {
      images.push({ name, filename: fileMatch[1], size: content.length })
    } else {
      fields[name] = Buffer.from(content, 'latin1').toString('utf8')
    }
  }
  return { fields, images }
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

export async function startMockProvider(): Promise<MockProvider> {
  const control: MockControl = { failPromptIncludes: null, imageDelayMs: 0, hang: false }
  const requests: MockRequest[] = []
  let activeImages = 0
  let maxConcurrentImages = 0

  const server: Server = createServer(async (req, res) => {
    try {
      const url = req.url ?? '/'
      const bodyBuf = await readBody(req)
      const bodyText = bodyBuf.toString('utf8')
      if (req.method !== 'POST') {
        sendJson(res, 404, { error: { message: 'not found' } })
        return
      }
      if (url.endsWith('/chat/completions')) {
        requests.push({ kind: 'prompts', path: url, time: Date.now() })
        let body: { response_format?: unknown; messages?: unknown } = {}
        try {
          body = JSON.parse(bodyText)
        } catch {
          // 不是 JSON
        }
        if (!body.response_format) {
          sendJson(res, 400, { error: { message: 'mock 仅支持文本提示词 chat 请求' } })
          return
        }
        sendJson(res, 200, {
          choices: [{ message: { content: JSON.stringify({ prompts: MOCK_PROMPTS }) } }]
        })
        return
      }
      if (url.endsWith('/images/generations') || url.endsWith('/images/edits')) {
        let prompt = ''
        if (url.endsWith('/images/edits')) {
          const parsed = parseMultipart(bodyBuf, String(req.headers['content-type'] ?? ''))
          prompt = parsed.fields.prompt ?? ''
          if (
            parsed.images.length === 0 ||
            parsed.images.some((i) => i.name !== 'image[]') ||
            parsed.fields.size !== '1024x1024' ||
            parsed.fields.n !== '1' ||
            !parsed.fields.model
          ) {
            requests.push({ kind: 'image', path: url, prompt, time: Date.now() })
            sendJson(res, 400, {
              error: { message: 'multipart 缺少 image[] / size / n / model 字段' }
            })
            return
          }
        } else {
          let body: { prompt?: string } = {}
          try {
            body = JSON.parse(bodyText)
          } catch {
            // 忽略
          }
          prompt = body.prompt ?? ''
        }
        requests.push({ kind: 'image', path: url, prompt, time: Date.now() })
        activeImages++
        maxConcurrentImages = Math.max(maxConcurrentImages, activeImages)
        try {
          if (control.hang) {
            // 保持连接不响应，直到应用关闭
            await new Promise<void>(() => undefined)
          }
          if (control.imageDelayMs > 0) {
            await new Promise((r) => setTimeout(r, control.imageDelayMs))
          }
          if (control.failPromptIncludes && prompt.includes(control.failPromptIncludes)) {
            sendJson(res, 500, { error: { message: '模拟图片服务失败：上游模型繁忙' } })
            return
          }
          const png = makeQuadGridPng(prompt, 480, 480)
          sendJson(res, 200, { data: [{ b64_json: png.toString('base64') }] })
        } finally {
          activeImages--
        }
        return
      }
      sendJson(res, 404, { error: { message: `unknown path ${url}` } })
    } catch {
      try {
        sendJson(res, 500, { error: { message: 'mock internal error' } })
      } catch {
        // 响应已关闭
      }
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}`,
    control,
    requests,
    get maxConcurrentImages() {
      return maxConcurrentImages
    },
    reset() {
      requests.length = 0
      activeImages = 0
      maxConcurrentImages = 0
      control.failPromptIncludes = null
      control.imageDelayMs = 0
      control.hang = false
    },
    close() {
      return new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
    }
  }
}
