import type { ProviderConfig } from '@shared/contracts'
import { isSquareSize } from '@shared/schemas'
import type { SettingsStore } from '../settings-store'
import { createOpenAiChatImageProvider } from './image-chat'
import { createOpenAiImagesProvider } from './image-openai-images'
import { createOpenAiTextProvider } from './text-openai'
import {
  ProviderError,
  type ImageProvider,
  type ProviderHttpDeps,
  type TextProvider
} from './types'

export type ProviderRegistry = {
  getTextProvider(id: string): Promise<TextProvider>
  getImageProvider(id: string): Promise<ImageProvider>
  resolveImageSize(config: ProviderConfig, requested?: string): string
}

export function createProviderRegistry(
  settingsStore: SettingsStore,
  deps: ProviderHttpDeps = {}
): ProviderRegistry {
  return {
    async getTextProvider(id: string): Promise<TextProvider> {
      const cfg = await settingsStore.getProviderConfig(id)
      if (!cfg || cfg.kind !== 'text') {
        throw new ProviderError('unknown', '未找到文本供应商，请先在设置中配置')
      }
      if (!cfg.apiKey) {
        throw new ProviderError('auth', '文本供应商尚未配置 API Key，请在设置中填写')
      }
      return createOpenAiTextProvider(cfg, cfg.apiKey, deps)
    },

    async getImageProvider(id: string): Promise<ImageProvider> {
      const cfg = await settingsStore.getProviderConfig(id)
      if (!cfg || cfg.kind !== 'image') {
        throw new ProviderError('unknown', '未找到图片供应商，请先在设置中配置')
      }
      if (!cfg.apiKey) {
        throw new ProviderError('auth', '图片供应商尚未配置 API Key，请在设置中填写')
      }
      if (cfg.protocol === 'openai-images') {
        return createOpenAiImagesProvider(cfg, cfg.apiKey, deps)
      }
      return createOpenAiChatImageProvider(cfg, cfg.apiKey, deps)
    },

    resolveImageSize(config: ProviderConfig, requested?: string): string {
      if (config.kind !== 'image') {
        throw new Error('该供应商不是图片供应商')
      }
      const size =
        requested ?? (config.protocol === 'openai-images' ? config.defaultSize : '1024x1024')
      if (!isSquareSize(size)) {
        throw new Error('图片尺寸必须为 1:1 或 W×W 的方形尺寸（如 1024x1024）')
      }
      return size
    }
  }
}
