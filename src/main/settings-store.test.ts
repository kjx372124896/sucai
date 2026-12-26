import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSettingsStore, type SecretsCipher, type SettingsStore } from './settings-store'

function fakeCipher(available = true): SecretsCipher & { encrypted: string[] } {
  const encrypted: string[] = []
  return {
    encrypted,
    isAvailable: () => available,
    encrypt(value: string): Buffer {
      const out = Buffer.from(`enc:${Buffer.from(value, 'utf8').toString('base64')}`, 'utf8')
      encrypted.push(out.toString('utf8'))
      return out
    },
    decrypt(value: Buffer): string {
      const s = value.toString('utf8')
      if (!s.startsWith('enc:')) throw new Error('bad cipher')
      return Buffer.from(s.slice(4), 'base64').toString('utf8')
    }
  }
}

let dir: string
let cipher: ReturnType<typeof fakeCipher>
let store: SettingsStore

const textProvider = {
  kind: 'text' as const,
  protocol: 'openai-chat' as const,
  name: '文本模型',
  baseUrl: 'https://api.example.com/v1',
  model: 'text-model',
  apiKey: 'sk-secret-text-key',
  supportsImages: true
}

const imageProvider = {
  kind: 'image' as const,
  protocol: 'openai-images' as const,
  name: '图片模型',
  baseUrl: 'https://api.example.com/v1',
  model: 'image-model',
  apiKey: 'sk-secret-image-key',
  defaultSize: '1024x1024'
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wb-settings-'))
  cipher = fakeCipher(true)
  store = createSettingsStore(dir, cipher)
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('settings-store', () => {
  it('saves providers, encrypts API keys, and never exposes plaintext in getPublic or config.json', async () => {
    await store.save({ providers: [textProvider, imageProvider] })
    const pub = await store.getPublic()
    expect(pub.providers).toHaveLength(2)
    for (const p of pub.providers) {
      expect(p.hasApiKey).toBe(true)
      expect(JSON.stringify(p)).not.toContain('sk-secret')
      expect('apiKey' in p).toBe(false)
      expect('apiKeyRef' in p).toBe(false)
    }
    expect(pub.providers[0]).toMatchObject({
      kind: 'text',
      protocol: 'openai-chat',
      supportsImages: true
    })
    expect(pub.providers[1]).toMatchObject({
      kind: 'image',
      protocol: 'openai-images',
      defaultSize: '1024x1024'
    })

    const configText = await readFile(join(dir, 'config.json'), 'utf8')
    expect(configText).not.toContain('sk-secret')
    const secretsText = await readFile(join(dir, 'secrets.bin'), 'utf8')
    expect(secretsText).not.toContain('sk-secret')

    const textCfg = await store.getProviderConfig(pub.providers[0].id)
    expect(textCfg?.apiKey).toBe('sk-secret-text-key')
    expect(textCfg?.model).toBe('text-model')
    const imgCfg = await store.getProviderConfig(pub.providers[1].id)
    expect(imgCfg?.apiKey).toBe('sk-secret-image-key')
  })

  it('keeps the existing key when apiKey is omitted, replaces when set, clears when null/empty', async () => {
    await store.save({ providers: [textProvider] })
    const id = (await store.getPublic()).providers[0].id

    // 省略 apiKey：保持原密钥
    await store.save({ providers: [{ ...textProvider, id, apiKey: undefined, name: '改名' }] })
    expect((await store.getProviderConfig(id))?.apiKey).toBe('sk-secret-text-key')
    expect((await store.getPublic()).providers[0].name).toBe('改名')

    // 新密钥：替换
    await store.save({ providers: [{ ...textProvider, id, apiKey: 'sk-new-key' }] })
    expect((await store.getProviderConfig(id))?.apiKey).toBe('sk-new-key')

    // null：清除
    await store.save({ providers: [{ ...textProvider, id, apiKey: null }] })
    expect((await store.getPublic()).providers[0].hasApiKey).toBe(false)
    expect((await store.getProviderConfig(id))?.apiKey).toBe('')

    // 空字符串：清除
    await store.save({ providers: [{ ...textProvider, id, apiKey: 'sk-again' }] })
    await store.save({ providers: [{ ...textProvider, id, apiKey: '' }] })
    expect((await store.getPublic()).providers[0].hasApiKey).toBe(false)
  })

  it('refuses to persist a new key when the cipher is unavailable', async () => {
    const unavailable = fakeCipher(false)
    const s = createSettingsStore(dir, unavailable)
    await expect(s.save({ providers: [textProvider] })).rejects.toThrow(
      '系统安全存储不可用，无法保存 API Key'
    )
    // 未包含新密钥时允许保存
    await expect(
      s.save({ providers: [{ ...textProvider, apiKey: undefined }] })
    ).resolves.toBeUndefined()
  })

  it('validates provider input with zod (non-square size, bad url)', async () => {
    await expect(
      store.save({ providers: [{ ...imageProvider, defaultSize: '1024x1536' }] })
    ).rejects.toThrow(/方形/)
    await expect(
      store.save({ providers: [{ ...textProvider, baseUrl: 'ftp://x' }] })
    ).rejects.toThrow(/http/)
  })

  it('persists defaults and validates that default providers exist with matching kind', async () => {
    await store.save({ providers: [textProvider, imageProvider] })
    const ids = (await store.getPublic()).providers.map((p) => p.id)
    await store.save({
      providers: [
        { ...textProvider, id: ids[0], apiKey: undefined },
        { ...imageProvider, id: ids[1], apiKey: undefined }
      ],
      defaultTextProviderId: ids[0],
      defaultImageProviderId: ids[1]
    })
    expect(await store.getDefaults()).toEqual({
      defaultTextProviderId: ids[0],
      defaultImageProviderId: ids[1]
    })
    await expect(
      store.save({
        providers: [
          { ...textProvider, id: ids[0], apiKey: undefined },
          { ...imageProvider, id: ids[1], apiKey: undefined }
        ],
        defaultTextProviderId: ids[1]
      })
    ).rejects.toThrow(/默认/)
  })

  it('reloads persisted settings with a new store instance', async () => {
    await store.save({ providers: [textProvider, imageProvider] })
    const store2 = createSettingsStore(dir, cipher)
    const pub = await store2.getPublic()
    expect(pub.providers).toHaveLength(2)
    expect(pub.providers.every((p) => p.hasApiKey)).toBe(true)
    expect((await store2.getProviderConfig(pub.providers[1].id))?.apiKey).toBe(
      'sk-secret-image-key'
    )
  })

  it('removeProvider cleans config, secrets and dangling defaults', async () => {
    await store
      .save({
        providers: [textProvider, imageProvider],
        defaultTextProviderId: 'placeholder'
      })
      .catch(() => undefined)
    // 先保存拿到 id，再设置为默认后删除
    await store.save({ providers: [textProvider, imageProvider] })
    const ids = (await store.getPublic()).providers.map((p) => p.id)
    await store.save({
      providers: [
        { ...textProvider, id: ids[0], apiKey: undefined },
        { ...imageProvider, id: ids[1], apiKey: undefined }
      ],
      defaultTextProviderId: ids[0],
      defaultImageProviderId: ids[1]
    })
    await store.removeProvider(ids[1])
    const pub = await store.getPublic()
    expect(pub.providers.map((p) => p.id)).toEqual([ids[0]])
    expect(await store.getProviderConfig(ids[1])).toBeNull()
    expect((await store.getDefaults()).defaultImageProviderId).toBeUndefined()
    expect((await store.getDefaults()).defaultTextProviderId).toBe(ids[0])
    const secretsText = await readFile(join(dir, 'secrets.bin'), 'utf8')
    const map = JSON.parse(secretsText) as Record<string, string>
    expect(map[ids[1]]).toBeUndefined()
    expect(map[ids[0]]).toBeTruthy()
  })

  it('returns empty public settings initially and tolerates a corrupt secrets file on read', async () => {
    expect(await store.getPublic()).toEqual({ providers: [] })
    await store.save({ providers: [textProvider] })
    await writeFile(join(dir, 'secrets.bin'), 'not json', 'utf8')
    const pub = await store.getPublic()
    expect(pub.providers[0].hasApiKey).toBe(false)
  })

  it('supports openai-chat-image providers with supportsReferences', async () => {
    await store.save({
      providers: [
        {
          kind: 'image',
          protocol: 'openai-chat-image',
          name: '网关图片',
          baseUrl: 'https://gw.example.com/v1',
          model: 'gemini-image',
          apiKey: 'sk-chat-img',
          supportsReferences: true
        }
      ]
    })
    const pub = await store.getPublic()
    expect(pub.providers[0]).toMatchObject({
      kind: 'image',
      protocol: 'openai-chat-image',
      supportsReferences: true,
      hasApiKey: true
    })
    const cfg = await store.getProviderConfig(pub.providers[0].id)
    expect(cfg?.apiKey).toBe('sk-chat-img')
  })
})
