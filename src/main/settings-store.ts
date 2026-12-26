import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import type {
  ProviderConfig,
  ProviderInput,
  ProviderSaveInput,
  PublicProviderConfig
} from '@shared/contracts'
import { zodSchemas } from '@shared/schemas'
import { readJsonFile, writeJsonAtomic } from './storage/atomic-json'

export type SecretsCipher = {
  isAvailable(): boolean
  encrypt(value: string): Buffer
  decrypt(value: Buffer): string
}

export type ResolvedProviderConfig = ProviderConfig & { apiKey: string }

export type PublicSettings = {
  providers: PublicProviderConfig[]
  defaultTextProviderId?: string
  defaultImageProviderId?: string
}

export type SettingsDefaults = {
  defaultTextProviderId?: string
  defaultImageProviderId?: string
}

export type SettingsStore = {
  getPublic(): Promise<PublicSettings>
  save(input: ProviderSaveInput): Promise<void>
  getProviderConfig(id: string): Promise<ResolvedProviderConfig | null>
  removeProvider(id: string): Promise<void>
  getDefaults(): Promise<SettingsDefaults>
}

type StoredSettings = {
  providers: ProviderConfig[]
  defaultTextProviderId?: string
  defaultImageProviderId?: string
}

/** 封装 Electron safeStorage；仅在主进程运行时被调用。 */
export function createElectronSafeStorageCipher(): SecretsCipher {
  return {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (value) => safeStorage.encryptString(value),
    decrypt: (value) => safeStorage.decryptString(value)
  }
}

function toStoredConfig(input: ProviderInput, id: string): ProviderConfig {
  const common = {
    id,
    name: input.name.trim(),
    baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
    model: input.model.trim(),
    apiKeyRef: id,
    ...(input.headers && Object.keys(input.headers).length > 0 ? { headers: input.headers } : {}),
    ...(input.params && Object.keys(input.params).length > 0 ? { params: input.params } : {})
  }
  if (input.protocol === 'openai-chat') {
    return {
      ...common,
      kind: 'text',
      protocol: 'openai-chat',
      supportsImages: input.supportsImages === true
    }
  }
  if (input.protocol === 'openai-images') {
    return {
      ...common,
      kind: 'image',
      protocol: 'openai-images',
      defaultSize: input.defaultSize ?? '1024x1024'
    }
  }
  return {
    ...common,
    kind: 'image',
    protocol: 'openai-chat-image',
    supportsReferences: input.supportsReferences === true
  }
}

function toPublicConfig(config: ProviderConfig, hasApiKey: boolean): PublicProviderConfig {
  const { apiKeyRef: _ref, ...rest } = config
  return { ...rest, hasApiKey } as PublicProviderConfig
}

async function readSecrets(filePath: string): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8')) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string' && v.length > 0) out[k] = v
      }
      return out
    }
  } catch {
    // 缺失或损坏的 secrets.bin 视为无密钥
  }
  return {}
}

export function createSettingsStore(baseDir: string, cipher: SecretsCipher): SettingsStore {
  const configPath = join(baseDir, 'config.json')
  const secretsPath = join(baseDir, 'secrets.bin')

  let tail: Promise<unknown> = Promise.resolve()
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task)
    tail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  async function readConfig(): Promise<StoredSettings> {
    const raw = await readJsonFile<Partial<StoredSettings>>(configPath).catch(() => null)
    const providers = Array.isArray(raw?.providers)
      ? raw.providers.filter(
          (p): p is ProviderConfig =>
            !!p && typeof p === 'object' && typeof (p as ProviderConfig).id === 'string'
        )
      : []
    const out: StoredSettings = { providers }
    if (typeof raw?.defaultTextProviderId === 'string')
      out.defaultTextProviderId = raw.defaultTextProviderId
    if (typeof raw?.defaultImageProviderId === 'string')
      out.defaultImageProviderId = raw.defaultImageProviderId
    return out
  }

  async function writeAll(config: StoredSettings, secrets: Record<string, string>): Promise<void> {
    const cleanConfig: StoredSettings = { providers: config.providers }
    if (config.defaultTextProviderId)
      cleanConfig.defaultTextProviderId = config.defaultTextProviderId
    if (config.defaultImageProviderId)
      cleanConfig.defaultImageProviderId = config.defaultImageProviderId
    await writeJsonAtomic(configPath, cleanConfig)
    await writeJsonAtomic(secretsPath, secrets)
  }

  function defaultsOf(config: StoredSettings): SettingsDefaults {
    const out: SettingsDefaults = {}
    if (config.defaultTextProviderId) out.defaultTextProviderId = config.defaultTextProviderId
    if (config.defaultImageProviderId) out.defaultImageProviderId = config.defaultImageProviderId
    return out
  }

  return {
    async getPublic(): Promise<PublicSettings> {
      await tail
      const config = await readConfig()
      const secrets = await readSecrets(secretsPath)
      return {
        providers: config.providers.map((p) => toPublicConfig(p, Boolean(secrets[p.id]))),
        ...defaultsOf(config)
      }
    },

    save(input: ProviderSaveInput): Promise<void> {
      return enqueue(async () => {
        const parsed = zodSchemas.providerSaveInput.safeParse(input)
        if (!parsed.success) {
          const detail = parsed.error.issues
            .slice(0, 3)
            .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
            .join('；')
          throw new Error(`供应商配置无效：${detail}`)
        }
        const data = parsed.data
        const secrets = await readSecrets(secretsPath)
        const nextSecrets: Record<string, string> = { ...secrets }
        const byId = new Map<string, ProviderConfig>()

        for (const p of data.providers as ProviderInput[]) {
          const id = p.id ?? randomUUID()
          const key = p.apiKey
          if (typeof key === 'string' && key.trim() !== '') {
            if (!cipher.isAvailable()) {
              throw new Error('系统安全存储不可用，无法保存 API Key')
            }
            nextSecrets[id] = cipher.encrypt(key.trim()).toString('base64')
          } else if (key === null || key === '') {
            delete nextSecrets[id]
          }
          byId.set(id, toStoredConfig(p, id))
        }

        const providers = [...byId.values()]
        const textIds = new Set(providers.filter((p) => p.kind === 'text').map((p) => p.id))
        const imageIds = new Set(providers.filter((p) => p.kind === 'image').map((p) => p.id))

        const next: StoredSettings = { providers }
        if (data.defaultTextProviderId) {
          if (!textIds.has(data.defaultTextProviderId)) {
            throw new Error('默认文本供应商不存在或类型不匹配')
          }
          next.defaultTextProviderId = data.defaultTextProviderId
        }
        if (data.defaultImageProviderId) {
          if (!imageIds.has(data.defaultImageProviderId)) {
            throw new Error('默认图片供应商不存在或类型不匹配')
          }
          next.defaultImageProviderId = data.defaultImageProviderId
        }

        // 清理已不存在供应商的密钥
        for (const id of Object.keys(nextSecrets)) {
          if (!byId.has(id)) delete nextSecrets[id]
        }
        await writeAll(next, nextSecrets)
      })
    },

    async getProviderConfig(id: string): Promise<ResolvedProviderConfig | null> {
      await tail
      const config = await readConfig()
      const stored = config.providers.find((p) => p.id === id)
      if (!stored) return null
      const secrets = await readSecrets(secretsPath)
      const encrypted = secrets[id]
      let apiKey = ''
      if (encrypted) {
        try {
          apiKey = cipher.decrypt(Buffer.from(encrypted, 'base64'))
        } catch {
          throw new Error('无法解密 API Key，请在设置中重新填写')
        }
      }
      return { ...stored, apiKey }
    },

    removeProvider(id: string): Promise<void> {
      return enqueue(async () => {
        const config = await readConfig()
        const secrets = await readSecrets(secretsPath)
        const next: StoredSettings = { providers: config.providers.filter((p) => p.id !== id) }
        if (config.defaultTextProviderId && config.defaultTextProviderId !== id) {
          next.defaultTextProviderId = config.defaultTextProviderId
        }
        if (config.defaultImageProviderId && config.defaultImageProviderId !== id) {
          next.defaultImageProviderId = config.defaultImageProviderId
        }
        delete secrets[id]
        await writeAll(next, secrets)
      })
    },

    async getDefaults(): Promise<SettingsDefaults> {
      await tail
      return defaultsOf(await readConfig())
    }
  }
}
