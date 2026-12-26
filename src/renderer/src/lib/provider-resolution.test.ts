import { describe, expect, it } from 'vitest'
import type { PublicProviderConfig } from '@shared/contracts'
import { resolveProviderId } from './provider-resolution'

function text(id: string): PublicProviderConfig {
  return {
    id,
    kind: 'text',
    protocol: 'openai-chat',
    name: id,
    baseUrl: 'https://a.example/v1',
    model: 'm',
    supportsImages: false,
    hasApiKey: true
  }
}

function image(id: string): PublicProviderConfig {
  return {
    id,
    kind: 'image',
    protocol: 'openai-images',
    name: id,
    baseUrl: 'https://a.example/v1',
    model: 'm',
    defaultSize: '1024x1024',
    hasApiKey: true
  }
}

describe('resolveProviderId', () => {
  it('uses the project setting when that provider still exists', () => {
    const settings = { providers: [text('t1'), text('t2')], defaultTextProviderId: 't2' }
    expect(resolveProviderId('text', 't1', settings)).toBe('t1')
  })

  it('falls back to the default when the project has no setting', () => {
    const settings = { providers: [text('t1'), text('t2')], defaultTextProviderId: 't2' }
    expect(resolveProviderId('text', undefined, settings)).toBe('t2')
  })

  it('falls back to the first provider of the kind when neither project setting nor default is set', () => {
    const settings = { providers: [image('i1'), text('t1'), text('t2')] }
    expect(resolveProviderId('text', undefined, settings)).toBe('t1')
    expect(resolveProviderId('image', undefined, settings)).toBe('i1')
  })

  it('ignores a project setting or default that points at a deleted or wrong-kind provider', () => {
    const settings = {
      providers: [text('t1'), image('i1')],
      defaultTextProviderId: 'gone',
      defaultImageProviderId: 't1'
    }
    expect(resolveProviderId('text', 'deleted', settings)).toBe('t1')
    expect(resolveProviderId('image', 'gone', settings)).toBe('i1')
  })

  it('returns undefined when no provider of the kind exists', () => {
    expect(resolveProviderId('image', 'i1', { providers: [text('t1')] })).toBeUndefined()
    expect(resolveProviderId('text', undefined, { providers: [] })).toBeUndefined()
  })

  it('trusts the given ids when the provider list is unknown (defaults-only callers)', () => {
    expect(resolveProviderId('text', 't1', { defaultTextProviderId: 't2' })).toBe('t1')
    expect(resolveProviderId('text', undefined, { defaultTextProviderId: 't2' })).toBe('t2')
    expect(resolveProviderId('text', undefined, {})).toBeUndefined()
  })
})
