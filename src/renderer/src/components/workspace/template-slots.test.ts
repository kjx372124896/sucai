import { describe, expect, it } from 'vitest'
import type { MediaAsset, TemplateMask, TemplateSlot } from '@shared/contracts'
import type { TemplateLibraryEntry } from '@shared/ipc-contract'
import {
  REPLACE_TEMPLATE_CONFIRM_MESSAGE,
  applyTemplateUpload,
  needsReplaceConfirm,
  shouldAutoOpenMaskEditor
} from './template-slots'

function asset(id: string): MediaAsset {
  return {
    id,
    path: `assets/${id}.png`,
    name: `${id}.png`,
    mimeType: 'image/png',
    width: 1200,
    height: 1600,
    bytes: 100,
    sha256: `hash-${id}`
  }
}

const masks: TemplateMask[] = [
  { x: 0.04, y: 0.3, width: 0.44, height: 0.5, radius: 0.08 },
  { x: 0.52, y: 0.3, width: 0.44, height: 0.24, radius: 0.08 },
  { x: 0.52, y: 0.56, width: 0.44, height: 0.24, radius: 0.08 }
]

function libraryEntry(overrides: Partial<TemplateLibraryEntry> = {}): TemplateLibraryEntry {
  return {
    id: 'lib-1',
    hash: 'hash-new',
    name: 'new.png',
    imageFile: 'lib-1.png',
    width: 1200,
    height: 1600,
    masks: masks.map((m) => ({ ...m })),
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

const emptySlot: TemplateSlot = { index: 0, masks: [], masksConfigured: false }

describe('template slot replacement rules', () => {
  it('needs confirmation only when the slot already has an image or configured masks', () => {
    expect(needsReplaceConfirm(emptySlot)).toBe(false)
    expect(needsReplaceConfirm({ ...emptySlot, media: asset('t1') })).toBe(true)
    expect(needsReplaceConfirm({ ...emptySlot, masks, masksConfigured: true })).toBe(true)
    expect(REPLACE_TEMPLATE_CONFIRM_MESSAGE).toBe('替换模板将清空该模板的蒙版配置')
  })

  it('fills the slot with the imported image and clears old masks when no library hit', () => {
    const prev: TemplateSlot = {
      index: 1,
      media: asset('old'),
      masks: masks.map((m) => ({ ...m })),
      masksConfigured: true,
      libraryEntryId: 'lib-old'
    }
    const imported = { asset: asset('new'), sha256: 'hash-new' }
    const next = applyTemplateUpload(prev, 1, imported, null)
    expect(next).toEqual({
      index: 1,
      media: imported.asset,
      masks: [],
      masksConfigured: false
    })
    expect(next).not.toHaveProperty('libraryEntryId')
    expect(shouldAutoOpenMaskEditor(next)).toBe(true)
  })

  it('restores masks from a template library hit and does not auto-open the editor', () => {
    const imported = { asset: asset('new'), sha256: 'hash-new' }
    const hit = libraryEntry()
    const next = applyTemplateUpload(emptySlot, 0, imported, hit)
    expect(next.media).toEqual(imported.asset)
    expect(next.masks).toEqual(masks)
    expect(next.masksConfigured).toBe(true)
    expect(next.libraryEntryId).toBe('lib-1')
    expect(shouldAutoOpenMaskEditor(next)).toBe(false)
    // 返回的蒙版是副本，修改不会影响模板库对象
    next.masks[0].x = 0.9
    expect(hit.masks[0].x).toBe(0.04)
  })

  it('ignores a library hit with invalid or incomplete masks', () => {
    const imported = { asset: asset('new'), sha256: 'hash-new' }
    const badHit = libraryEntry({ masks: masks.slice(0, 2) })
    const next = applyTemplateUpload(emptySlot, 2, imported, badHit)
    expect(next.masks).toEqual([])
    expect(next.masksConfigured).toBe(false)
    expect(next.libraryEntryId).toBe('lib-1')
    expect(shouldAutoOpenMaskEditor(next)).toBe(true)
  })

  it('restores the text mask from a library hit when valid and ignores invalid ones', () => {
    const imported = { asset: asset('new'), sha256: 'hash-new' }
    const textMask = { x: 0.1, y: 0.7, width: 0.8, height: 0.2, radius: 0.3 }
    const hit = libraryEntry({ textMask: { ...textMask } })
    const next = applyTemplateUpload(emptySlot, 0, imported, hit)
    expect(next.textMask).toEqual(textMask)
    expect(next.textMask).not.toBe(hit.textMask)

    const badHit = libraryEntry({ textMask: { ...textMask, width: 2 } })
    expect(applyTemplateUpload(emptySlot, 0, imported, badHit).textMask).toBeUndefined()
    expect(applyTemplateUpload(emptySlot, 0, imported, null).textMask).toBeUndefined()
  })
})
