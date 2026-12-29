import {
  parsePromptResponse,
  type PromptDraftInput,
  type TextProviderConfig
} from '@shared/contracts'
import {
  bytesToBase64,
  joinUrl,
  requestJson,
  sanitizeMessage,
  type HttpRequestOptions
} from './http'
import {
  ProviderError,
  type GeneratePromptsInput,
  type ProviderHttpDeps,
  type TextProvider
} from './types'

type ChatMessageContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

type ChatResponse = {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null
    }
  }>
  error?: { message?: string }
}

function extractContentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('')
  }
  return ''
}

export function createOpenAiTextProvider(
  config: TextProviderConfig,
  apiKey: string,
  deps: ProviderHttpDeps = {}
): TextProvider {
  const url = joinUrl(config.baseUrl, 'chat/completions')

  return {
    async generatePrompts(
      input: GeneratePromptsInput,
      signal: AbortSignal
    ): Promise<PromptDraftInput[]> {
      const images = config.supportsImages ? input.productImages : []
      const userContent: string | ChatMessageContentPart[] =
        images.length > 0
          ? [
              { type: 'text', text: input.userText },
              ...images.map((img): ChatMessageContentPart => ({
                type: 'image_url',
                image_url: { url: `data:${img.mimeType};base64,${bytesToBase64(img.bytes)}` }
              }))
            ]
          : input.userText

      const body: Record<string, unknown> = {
        model: config.model,
        messages: [
          { role: 'system', content: input.promptSystem },
          { role: 'user', content: userContent }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.9,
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

      const data = await requestJson<ChatResponse>(url, options)
      const text = extractContentText(data?.choices?.[0]?.message?.content)
      if (!text.trim()) {
        throw new ProviderError('invalid_response', '文本模型未返回提示词内容')
      }
      try {
        return parsePromptResponse(text, input.expectedCount ?? 3)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        throw new ProviderError('invalid_response', sanitizeMessage(message, apiKey))
      }
    }
  }
}
