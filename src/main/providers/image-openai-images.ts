import type { OpenAiImagesProviderConfig } from '@shared/contracts'
import {
  base64ToBytes,
  downloadImage,
  joinUrl,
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

type ImagesResponse = {
  data?: Array<{ b64_json?: string; url?: string }>
}

async function resolveImageResult(
  data: ImagesResponse,
  signal: AbortSignal,
  deps: ProviderHttpDeps
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const first = data?.data?.[0]
  if (!first) throw new ProviderError('invalid_response', '图片模型响应中没有图片数据')
  if (typeof first.b64_json === 'string' && first.b64_json.length > 0) {
    const bytes = base64ToBytes(first.b64_json)
    if (bytes.length === 0)
      throw new ProviderError('invalid_response', '图片模型返回了空的图片数据')
    return { bytes, mimeType: sniffImageMime(bytes) ?? 'image/png' }
  }
  if (typeof first.url === 'string' && first.url.length > 0) {
    return downloadImage(first.url, signal, {
      timeoutMs: deps.timeoutMs,
      fetchImpl: deps.fetchImpl,
      maxDownloadBytes: deps.maxDownloadBytes
    })
  }
  throw new ProviderError('invalid_response', '图片模型响应中没有图片数据')
}

export function createOpenAiImagesProvider(
  config: OpenAiImagesProviderConfig,
  apiKey: string,
  deps: ProviderHttpDeps = {}
): ImageProvider {
  const authHeaders: Record<string, string> = {
    ...(config.headers ?? {}),
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
  }

  return {
    async generate(input: GenerateImageInput, signal: AbortSignal) {
      if (input.referenceImages.length === 0) {
        const url = joinUrl(config.baseUrl, 'images/generations')
        const body: Record<string, unknown> = {
          model: config.model,
          prompt: input.prompt,
          n: 1,
          size: input.size,
          ...(config.params ?? {})
        }
        const options: HttpRequestOptions = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(body),
          signal,
          timeoutMs: deps.timeoutMs,
          fetchImpl: deps.fetchImpl
        }
        const data = await requestJson<ImagesResponse>(url, options)
        return resolveImageResult(data, signal, deps)
      }

      const url = joinUrl(config.baseUrl, 'images/edits')
      const form = new FormData()
      form.append('model', config.model)
      form.append('prompt', input.prompt)
      form.append('size', input.size)
      form.append('n', '1')
      for (const [key, value] of Object.entries(config.params ?? {})) {
        if (value === undefined || value === null) continue
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          form.append(key, String(value))
        }
      }
      for (const ref of input.referenceImages) {
        const blob = new Blob([new Uint8Array(ref.bytes)], { type: ref.mimeType })
        form.append('image[]', blob, ref.fileName)
      }
      const data = await requestJson<ImagesResponse>(url, {
        method: 'POST',
        headers: authHeaders,
        body: form,
        signal,
        timeoutMs: deps.timeoutMs,
        fetchImpl: deps.fetchImpl
      })
      return resolveImageResult(data, signal, deps)
    }
  }
}
