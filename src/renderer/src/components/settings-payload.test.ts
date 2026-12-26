import { describe, expect, it } from 'vitest'
import type { ProviderInput } from '@shared/contracts'
import { buildSettingsSavePayload } from './settings-payload'

const text: ProviderInput = {
  id: 't1',
  kind: 'text',
  protocol: 'openai-chat',
  name: '文本',
  baseUrl: 'https://a.example/v1',
  model: 'm',
  supportsImages: false
}

const image: ProviderInput = {
  id: 'i1',
  kind: 'image',
  protocol: 'openai-images',
  name: '图片',
  baseUrl: 'https://a.example/v1',
  model: 'm',
  defaultSize: '1024x1024'
}

describe('buildSettingsSavePayload', () => {
  it('sends defaults that match existing providers of the right kind', () => {
    expect(buildSettingsSavePayload([text, image], 't1', 'i1')).toEqual({
      providers: [text, image],
      defaultTextProviderId: 't1',
      defaultImageProviderId: 'i1'
    })
  })

  it('omits empty defaults', () => {
    const payload = buildSettingsSavePayload([text, image], '', '')
    expect(payload).toEqual({ providers: [text, image] })
    expect('defaultTextProviderId' in payload).toBe(false)
    expect('defaultImageProviderId' in payload).toBe(false)
  })

  it('omits defaults whose provider kind no longer matches (e.g. after switching protocol)', () => {
    const payload = buildSettingsSavePayload([text, image], 'i1', 't1')
    expect('defaultTextProviderId' in payload).toBe(false)
    expect('defaultImageProviderId' in payload).toBe(false)
  })

  it('omits defaults pointing at deleted providers', () => {
    const payload = buildSettingsSavePayload([text], 'gone', 'gone')
    expect('defaultTextProviderId' in payload).toBe(false)
    expect('defaultImageProviderId' in payload).toBe(false)
  })
})
