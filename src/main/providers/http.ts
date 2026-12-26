import { ProviderError } from './types'

export const DEFAULT_TIMEOUT_MS = 120_000
export const DEFAULT_MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024

export type HttpRequestOptions = {
  method?: string
  headers?: Record<string, string>
  body?: RequestInit['body']
  signal?: AbortSignal
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

/** 清理错误消息中可能出现的凭据片段，避免密钥进入日志或界面。 */
export function sanitizeMessage(input: string, apiKey?: string): string {
  let s = input
  if (apiKey) s = s.split(apiKey).join('***')
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
  s = s.replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, '***')
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > 300 ? `${s.slice(0, 300)}…` : s
}

function extractReadableMessage(bodyText: string): string {
  if (!bodyText) return ''
  try {
    const data = JSON.parse(bodyText) as Record<string, unknown>
    const err = data['error']
    if (typeof err === 'string') return err
    if (err && typeof err === 'object') {
      const msg = (err as Record<string, unknown>)['message']
      if (typeof msg === 'string') return msg
    }
    if (typeof data['message'] === 'string') return data['message']
    if (typeof data['detail'] === 'string') return data['detail']
  } catch {
    // 非 JSON 响应体
  }
  return bodyText.slice(0, 200)
}

/** 将 HTTP 状态码与响应体归一化为可读的 ProviderError（不含密钥）。 */
export function normalizeHttpError(
  status: number,
  bodyText: string,
  apiKey?: string
): ProviderError {
  const readable = sanitizeMessage(extractReadableMessage(bodyText), apiKey)
  const suffix = readable ? `：${readable}` : ''
  if (status === 401 || status === 403) {
    return new ProviderError('auth', `API Key 无效或无权访问（HTTP ${status}）${suffix}`, status)
  }
  if (status === 429) {
    return new ProviderError('rate_limit', `请求过于频繁或额度不足（HTTP 429）${suffix}`, status)
  }
  if (status >= 400 && status < 500) {
    return new ProviderError('invalid_response', `请求参数错误（HTTP ${status}）${suffix}`, status)
  }
  return new ProviderError('unknown', `供应商服务异常（HTTP ${status}）${suffix}`, status)
}

function toAbortError(
  err: unknown,
  callerSignal: AbortSignal | undefined,
  timeoutSignal: AbortSignal,
  timeoutMs: number,
  apiKey?: string
): ProviderError {
  if (callerSignal?.aborted) return new ProviderError('cancelled', '请求已取消')
  if (timeoutSignal.aborted) {
    const seconds = Math.max(1, Math.round(timeoutMs / 1000))
    return new ProviderError('timeout', `请求超时（${seconds} 秒）`)
  }
  const message = err instanceof Error ? err.message : String(err)
  return new ProviderError('network', `网络请求失败：${sanitizeMessage(message, apiKey)}`)
}

/** 发起 HTTP 请求并返回成功响应；超时、取消、网络与 HTTP 错误统一归一化为 ProviderError。 */
export async function requestResponse(
  url: string,
  options: HttpRequestOptions = {}
): Promise<Response> {
  const {
    method = 'GET',
    headers,
    body,
    signal: callerSignal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = fetch
  } = options
  if (callerSignal?.aborted) throw new ProviderError('cancelled', '请求已取消')

  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combined = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal
  const apiKey = headers?.['Authorization']?.replace(/^Bearer\s+/i, '')

  let res: Response
  try {
    res = await fetchImpl(url, { method, headers, body, signal: combined })
  } catch (err) {
    throw toAbortError(err, callerSignal, timeoutSignal, timeoutMs, apiKey)
  }

  if (!res.ok) {
    let text = ''
    try {
      text = await res.text()
    } catch {
      // 忽略读取失败
    }
    throw normalizeHttpError(res.status, text, apiKey)
  }
  return res
}

export async function requestJson<T = unknown>(
  url: string,
  options: HttpRequestOptions = {}
): Promise<T> {
  const res = await requestResponse(url, options)
  let text: string
  try {
    text = await res.text()
  } catch (err) {
    throw new ProviderError(
      'network',
      `读取响应失败：${err instanceof Error ? err.message : String(err)}`
    )
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ProviderError('invalid_response', '供应商返回的内容不是合法 JSON')
  }
}

const MAGIC: Array<{ mime: string; test: (b: Uint8Array) => boolean }> = [
  {
    mime: 'image/png',
    test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  },
  { mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', test: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 },
  {
    mime: 'image/webp',
    test: (b) =>
      b[0] === 0x52 &&
      b[1] === 0x49 &&
      b[2] === 0x46 &&
      b[3] === 0x46 &&
      b[8] === 0x57 &&
      b[9] === 0x45 &&
      b[10] === 0x42 &&
      b[11] === 0x50
  }
]

export function sniffImageMime(bytes: Uint8Array): string | null {
  for (const m of MAGIC) {
    if (bytes.length >= 12 && m.test(bytes)) return m.mime
  }
  return null
}

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
}

export function extForImageMime(mime: string): string {
  return MIME_EXT[mime] ?? 'png'
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** 由主进程下载图片 URL：仅允许 http/https、限制大小（默认 50MB）、拒绝非图片 MIME。 */
export async function downloadImage(
  url: string,
  signal: AbortSignal | undefined,
  deps: { timeoutMs?: number; fetchImpl?: typeof fetch; maxDownloadBytes?: number } = {}
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (typeof url !== 'string' || !isHttpUrl(url)) {
    throw new ProviderError('invalid_response', '图片地址协议不受支持：仅允许 http/https 地址')
  }
  const maxBytes = deps.maxDownloadBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES
  if (signal?.aborted) throw new ProviderError('cancelled', '请求已取消')

  const timeoutSignal = AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  let res: Response
  try {
    res = await (deps.fetchImpl ?? fetch)(url, {
      method: 'GET',
      signal: combined,
      redirect: 'follow'
    })
  } catch (err) {
    if (signal?.aborted) throw new ProviderError('cancelled', '请求已取消')
    if (timeoutSignal.aborted) throw new ProviderError('timeout', '下载图片超时')
    throw new ProviderError(
      'network',
      `下载图片失败：${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (!res.ok) {
    throw new ProviderError('invalid_response', `下载图片失败（HTTP ${res.status}）`, res.status)
  }
  const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (contentType && !contentType.startsWith('image/')) {
    throw new ProviderError('invalid_response', `下载地址返回的不是图片（${contentType}）`)
  }
  const contentLength = Number(res.headers.get('content-length') ?? '0')
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new ProviderError('invalid_response', '下载的图片超过大小上限')
  }
  let buffer: ArrayBuffer
  try {
    buffer = await res.arrayBuffer()
  } catch (err) {
    if (signal?.aborted) throw new ProviderError('cancelled', '请求已取消')
    if (timeoutSignal.aborted) throw new ProviderError('timeout', '下载图片超时')
    throw new ProviderError(
      'network',
      `读取图片数据失败：${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (buffer.byteLength > maxBytes) {
    throw new ProviderError('invalid_response', '下载的图片超过大小上限')
  }
  const bytes = new Uint8Array(buffer)
  const sniffed = sniffImageMime(bytes)
  if (!sniffed) throw new ProviderError('invalid_response', '下载的内容不是有效的图片数据')
  return { bytes, mimeType: sniffed }
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

export function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

export function base64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'))
}

/** 解析 data:image/...;base64,... 为图片字节；非 data URL 返回 null。 */
export function parseDataUrl(url: string): { bytes: Uint8Array; mimeType: string } | null {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(url.trim())
  if (!m) return null
  try {
    return { bytes: base64ToBytes(m[2]), mimeType: m[1].toLowerCase() }
  } catch {
    return null
  }
}
