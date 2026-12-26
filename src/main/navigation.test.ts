import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isAllowedNavigationUrl } from './navigation'

const appFileUrl = pathToFileURL(resolve('out', 'renderer', 'index.html')).href

describe('isAllowedNavigationUrl', () => {
  it('allows the app entry file itself, ignoring hash and percent-encoding case', () => {
    expect(isAllowedNavigationUrl(appFileUrl, { appFileUrl })).toBe(true)
    expect(isAllowedNavigationUrl(`${appFileUrl}#section`, { appFileUrl })).toBe(true)
    const lowerHex = appFileUrl.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())
    expect(isAllowedNavigationUrl(lowerHex, { appFileUrl })).toBe(true)
  })

  it('rejects any other file URL, including siblings, parents and other drives', () => {
    expect(
      isAllowedNavigationUrl(pathToFileURL(resolve('out', 'renderer', 'other.html')).href, {
        appFileUrl
      })
    ).toBe(false)
    expect(
      isAllowedNavigationUrl(new URL('../main/index.js', appFileUrl).href, { appFileUrl })
    ).toBe(false)
    expect(isAllowedNavigationUrl('file:///C:/Users/admin/Desktop/evil.html', { appFileUrl })).toBe(
      false
    )
    expect(isAllowedNavigationUrl('file:///etc/passwd', { appFileUrl })).toBe(false)
    expect(isAllowedNavigationUrl(`${appFileUrl}?x=1`, { appFileUrl })).toBe(false)
  })

  it('rejects external, script and malformed URLs', () => {
    expect(isAllowedNavigationUrl('https://example.com/', { appFileUrl })).toBe(false)
    expect(isAllowedNavigationUrl('http://localhost:5173/', { appFileUrl })).toBe(false)
    expect(isAllowedNavigationUrl('about:blank', { appFileUrl })).toBe(false)
    expect(isAllowedNavigationUrl('data:text/html,<h1>x</h1>', { appFileUrl })).toBe(false)
    expect(isAllowedNavigationUrl('javascript:alert(1)', { appFileUrl })).toBe(false)
    expect(isAllowedNavigationUrl('not a url', { appFileUrl })).toBe(false)
  })

  it('allows only the dev server entry when a dev URL is configured', () => {
    const policy = { appFileUrl, devUrl: 'http://localhost:5173/' }
    expect(isAllowedNavigationUrl('http://localhost:5173/', policy)).toBe(true)
    expect(isAllowedNavigationUrl('http://localhost:5173/#/x', policy)).toBe(true)
    expect(isAllowedNavigationUrl('http://localhost:5173/index.html', policy)).toBe(false)
    expect(isAllowedNavigationUrl('http://localhost:5173/evil', policy)).toBe(false)
    expect(isAllowedNavigationUrl('http://localhost:5173/?x=1', policy)).toBe(false)
    expect(isAllowedNavigationUrl('http://localhost:5174/', policy)).toBe(false)
    expect(isAllowedNavigationUrl('https://localhost:5173/', policy)).toBe(false)
    expect(isAllowedNavigationUrl('http://localhost:5173.evil.example/', policy)).toBe(false)
    expect(isAllowedNavigationUrl(appFileUrl, policy)).toBe(false)
  })

  it('accepts a dev URL without a trailing slash', () => {
    const policy = { appFileUrl, devUrl: 'http://localhost:5173' }
    expect(isAllowedNavigationUrl('http://localhost:5173/', policy)).toBe(true)
    expect(isAllowedNavigationUrl('http://localhost:5173', policy)).toBe(true)
  })
})
