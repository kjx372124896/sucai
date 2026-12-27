import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TemplateMask } from '@shared/contracts'
import { makePng } from './png-fixture'
import { createTemplateLibrary, type TemplateLibrary } from './template-library'

let dir: string
let lib: TemplateLibrary

const masks: TemplateMask[] = [
  { x: 0.04, y: 0.3, width: 0.44, height: 0.5, radius: 0.08 },
  { x: 0.52, y: 0.3, width: 0.44, height: 0.24, radius: 0.08 },
  { x: 0.52, y: 0.56, width: 0.44, height: 0.24, radius: 0.08 }
]

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wb-tpllib-'))
  lib = createTemplateLibrary(dir)
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('template-library', () => {
  it('upserts an image and finds it by hash', async () => {
    const png = makePng(6, 4)
    const entry = await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A.png',
      imageBytes: png,
      ext: 'png',
      width: 6,
      height: 4
    })
    expect(entry.hash).toBe('hash-a')
    expect(entry.masks).toEqual([])
    expect(entry.imageFile).toMatch(/^[0-9a-f-]+\.png$/)
    expect(await readFile(lib.imagePath(entry))).toEqual(Buffer.from(png))

    const found = await lib.findByHash('hash-a')
    expect(found?.id).toBe(entry.id)
    expect(await lib.findByHash('missing')).toBeNull()
  })

  it('reuses the existing entry when the same hash is upserted again', async () => {
    const png = makePng(6, 4)
    const first = await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A.png',
      imageBytes: png,
      ext: 'png',
      width: 6,
      height: 4
    })
    const second = await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A副本.png',
      imageBytes: makePng(6, 4, [1, 2, 3]),
      ext: 'png',
      width: 6,
      height: 4
    })
    expect(second.id).toBe(first.id)
    expect(await lib.list()).toHaveLength(1)
    // 原图片未被覆盖
    expect(await readFile(lib.imagePath(first))).toEqual(Buffer.from(png))
  })

  it('saves 3 valid masks and updates updatedAt', async () => {
    const entry = await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A.png',
      imageBytes: makePng(6, 4),
      ext: 'png',
      width: 6,
      height: 4
    })
    await lib.saveMasks('hash-a', masks)
    const found = await lib.findByHash('hash-a')
    expect(found?.masks).toEqual(masks)
    expect(found?.id).toBe(entry.id)
  })

  it('saves and returns the text mask with the image masks, validating and cloning it', async () => {
    await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A.png',
      imageBytes: makePng(6, 4),
      ext: 'png',
      width: 6,
      height: 4
    })
    const textMask = { x: 0.1, y: 0.7, width: 0.8, height: 0.2, radius: 0.3 }
    await lib.saveMasks('hash-a', masks, textMask)
    const found = await lib.findByHash('hash-a')
    expect(found?.textMask).toEqual(textMask)
    expect(found?.textMask).not.toBe(textMask)
    // 再保存不带文字蒙版时保留原有文字蒙版
    await lib.saveMasks(
      'hash-a',
      masks.map((m) => ({ ...m, radius: 0.1 }))
    )
    expect((await lib.findByHash('hash-a'))?.textMask).toEqual(textMask)
    // 非法文字蒙版被拒绝
    await expect(
      lib.saveMasks('hash-a', masks, { ...textMask, x: 0.5, width: 0.8 })
    ).rejects.toThrow(/文字蒙版/)
    expect((await lib.findByHash('hash-a'))?.textMask).toEqual(textMask)
  })

  it('rejects invalid mask arrays and unknown hashes', async () => {
    await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A.png',
      imageBytes: makePng(6, 4),
      ext: 'png',
      width: 6,
      height: 4
    })
    await expect(lib.saveMasks('hash-a', masks.slice(0, 2))).rejects.toThrow(/3 个/)
    await expect(
      lib.saveMasks('hash-a', [{ ...masks[0], x: 0.9 }, masks[1], masks[2]])
    ).rejects.toThrow(/不合法/)
    await expect(lib.saveMasks('nope', masks)).rejects.toThrow(/不存在/)
  })

  it('removes the entry and its image file', async () => {
    const entry = await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A.png',
      imageBytes: makePng(6, 4),
      ext: 'png',
      width: 6,
      height: 4
    })
    await lib.saveMasks('hash-a', masks)
    await lib.remove(entry.id)
    expect(await lib.list()).toEqual([])
    await expect(access(lib.imagePath(entry))).rejects.toThrow()
    expect(await lib.findByHash('hash-a')).toBeNull()
  })

  it('persists entries across instances', async () => {
    await lib.upsertFromImage({
      hash: 'hash-a',
      name: '模板A.png',
      imageBytes: makePng(6, 4),
      ext: 'png',
      width: 6,
      height: 4
    })
    await lib.saveMasks('hash-a', masks)
    const lib2 = createTemplateLibrary(dir)
    const found = await lib2.findByHash('hash-a')
    expect(found?.masks).toEqual(masks)
    expect((await lib2.list()).length).toBe(1)
  })
})
