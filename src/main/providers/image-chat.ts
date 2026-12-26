import type { OpenAiChatImageProviderConfig } from '@shared/contracts'
import {
  base64ToBytes,
  bytesToBase64,
  downloadImage,
  joinUrl,
  parseDataUrl,
  requestJson,
  sniffImageMime,
  type HttpRequestOptions
} from './http'
import {
  ProviderError,
  type GenerateImageInput,
  type ImageProvider,
  type ProviderHttpDeps
} from './types'

type ContentPart = {
  type?: string
  text?: string
  image_url?: string | { url?: string }
  url?: string
  b64_json?: string
  inline_data?: { data?: string; mime_type?: string }
}

type ChatImageResponse = {
  choices?: Array<{
    message?: {
      content?: string | ContentPart[] | null
      images?: ContentPart[] | null
    }
  }>
}

function urlFromImagePart(part: ContentPart): string | null {
  if (typeof part.url === 'string' && part.url) return part.url
  if (typeof part.image_url === 'string' && part.image_url) return part.image_url
  if (
    part.image_url &&
    typeof part.image_url === 'object' &&
    typeof part.image_url.url === 'string'
  ) {
    return part.image_url.url
  }
  return null
}

/** 从模型响应中提取第一张图片的候选（data URL / http URL / base64）。 */
function extractImageCandidate(
  data: ChatImageResponse
): { kind: 'url'; value: string } | { kind: 'b64'; value: string } | null {
  const message = data?.choices?.[0]?.message
  if (!message) return null

  for (const part of message.images ?? []) {
    if (typeof part?.b64_json === 'string' && part.b64_json)
      return { kind: 'b64', value: part.b64_json }
    const url = urlFromImagePart(part)
    if (url) return { kind: 'url', value: url }
  }

  const content = message.content
  if (Array.isArray(content)) {
    for (const part of content) {
      const url = urlFromImagePart(part)
      if (url) return { kind: 'url', value: url }
      if (typeof part?.b64_json === 'string' && part.b64_json)
        return { kind: 'b64', value: part.b64_json }
      if (typeof part?.inline_data?.data === 'string' && part.inline_data.data) {
        const mime = part.inline_data.mime_type || 'image/png'
        return { kind: 'url', value: `data:${mime};base64,${part.inline_data.data}` }
      }
    }
  }

  if (typeof content === 'string' && content) {
    // Markdown 图片 ![alt](url)
    const md = /!\[[^\]]*\]\(\s*([^)\s]+)\s*\)/.exec(content)
    if (md && md[1]) return { kind: 'url', value: md[1] }
    // 纯 data URL
    const dataUrl = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/.exec(content)
    if (dataUrl) return { kind: 'url', value: dataUrl[0].replace(/\s+/g, '') }
    // 裸 http(s) 图片地址
    const httpUrl = /https?:\/\/[^\s"'<>)]+/.exec(content)
    if (httpUrl) return { kind: 'url', value: httpUrl[0] }
  }
  return null
}

export function createOpenAiChatImageProvider(
  config: OpenAiChatImageProviderConfig,
  apiKey: string,
  deps: ProviderHttpDeps = {}
): ImageProvider {
  const url = joinUrl(config.baseUrl, 'chat/completions')

  return {
    async generate(input: GenerateImageInput, signal: AbortSignal) {
      const content: ContentPart[] = [{ type: 'text', text: input.prompt }]
      if (config.supportsReferences) {
        for (const ref of input.referenceImages) {
          content.push({
            type: 'image_url',
            image_url: { url: `data:${ref.mimeType};base64,${bytesToBase64(ref.bytes)}` }
          })
        }
      }
      const body: Record<string, unknown> = {
        model: config.model,
        messages: [{ role: 'user', content }],
        ...(config.params ?? {})
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(config.headers ?? {}),
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      }
      const options: HttpRequestOptions = {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
        timeoutMs: deps.timeoutMs,
        fetchImpl: deps.fetchImpl
      }

      const data = await requestJson<ChatImageResponse>(url, options)
      const candidate = extractImageCandidate(data)
      if (!candidate) {
        throw new ProviderError('invalid_response', '图片模型响应中没有图片数据')
      }
      if (candidate.kind === 'b64') {
        const bytes = base64ToBytes(candidate.value)
        if (bytes.length === 0)
          throw new ProviderError('invalid_response', '图片模型返回了空的图片数据')
        return { bytes, mimeType: sniffImageMime(bytes) ?? 'image/png' }
      }
      const value = candidate.value
      if (value.startsWith('data:')) {
        const parsed = parseDataUrl(value)
        if (!parsed || parsed.bytes.length === 0) {
          throw new ProviderError('invalid_response', '图片模型返回的 data URL 无法解析')
        }
        return { bytes: parsed.bytes, mimeType: sniffImageMime(parsed.bytes) ?? parsed.mimeType }
      }
      return downloadImage(value, signal, {
        timeoutMs: deps.timeoutMs,
        fetchImpl: deps.fetchImpl,
        maxDownloadBytes: deps.maxDownloadBytes
      })
    }
  }
}
