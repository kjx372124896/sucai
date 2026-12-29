import type { PromptDraftInput } from '@shared/contracts'

export type GeneratePromptsInput = {
  promptSystem: string
  userText: string
  extraInstruction?: string
  productImages: Array<{ bytes: Uint8Array; mimeType: string }>
  /** 期望返回的提示词数量（整批为 3，单份重新生成为 1）；缺省为 3 */
  expectedCount?: number
}

export type TextProvider = {
  generatePrompts(input: GeneratePromptsInput, signal: AbortSignal): Promise<PromptDraftInput[]>
}

export type GenerateImageInput = {
  prompt: string
  referenceImages: Array<{ bytes: Uint8Array; mimeType: string; fileName: string }>
  size: string
}

export type ImageProvider = {
  generate(
    input: GenerateImageInput,
    signal: AbortSignal
  ): Promise<{ bytes: Uint8Array; mimeType: string }>
}

export type ProviderErrorCode =
  'auth' | 'rate_limit' | 'timeout' | 'network' | 'invalid_response' | 'cancelled' | 'unknown'

export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly status?: number

  constructor(code: ProviderErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'ProviderError'
    this.code = code
    if (status !== undefined) this.status = status
  }
}

export function isProviderError(err: unknown): err is ProviderError {
  return err instanceof ProviderError
}

export type ProviderHttpDeps = {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  maxDownloadBytes?: number
}
