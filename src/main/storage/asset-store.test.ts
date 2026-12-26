import { createHash } from 'node:crypto'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { encodeGifFrames } from '@shared/gif-encoder'
import { createAssetStore, type AssetStore } from './asset-store'
import { makePng } from './png-fixture'
import { createProjectStore, type ProjectStore } from './project-store'

let dir: string
let projects: ProjectStore
let assets: AssetStore
let projectId: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wb-assets-'))
  projects = createProjectStore(dir)
  assets = createAssetStore(dir, projects)
  projectId = (await projects.create('素材')).id
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('asset-store.importImage', () => {
  it('imports a PNG, returns dimensions/hash/relative path and copies the file', async () => {
    const png = makePng(3, 2)
    const src = join(dir, '商品图.png')
    await writeFile(src, png)
    const { asset, sha256 } = await assets.importImage(projectId, src, { role: 'product' })
    const expectedHash = createHash('sha256').update(png).digest('hex')
    expect(sha256).toBe(expectedHash)
    expect(asset.sha256).toBe(expectedHash)
    expect(asset.width).toBe(3)
    expect(asset.height).toBe(2)
    expect(asset.mimeType).toBe('image/png')
    expect(asset.name).toBe('商品图.png')
    expect(asset.bytes).toBe(png.length)
    expect(asset.path).toMatch(/^assets\/[0-9a-f-]+\.png$/)
    const saved = await readFile(join(projects.projectDir(projectId), asset.path))
    expect(new Uint8Array(saved)).toEqual(png)
  })

  it('accepts jpg/jpeg and webp extensions from the path', async () => {
    // 真实内容为 PNG 但扩展名 .jpg：image-size 按内容识别，仍能读取尺寸
    const png = makePng(2, 2)
    const src = join(dir, 'photo.jpg')
    await writeFile(src, png)
    const { asset } = await assets.importImage(projectId, src)
    expect(asset.path.endsWith('.jpg')).toBe(true)
    expect(asset.mimeType).toBe('image/jpeg')
    expect(asset.width).toBe(2)
  })

  it('rejects files over the byte limit', async () => {
    const src = join(dir, 'big.png')
    await writeFile(src, makePng(4, 4))
    await expect(assets.importImage(projectId, src, { maxBytes: 10 })).rejects.toThrow(/超过/)
  })

  it('rejects unsupported extensions and executables', async () => {
    for (const name of ['a.txt', 'a.exe', 'a.svg', 'noext']) {
      const src = join(dir, name)
      await writeFile(src, 'hello')
      await expect(assets.importImage(projectId, src)).rejects.toThrow(/格式|类型/)
    }
  })

  it('rejects unrecognized image content', async () => {
    const src = join(dir, 'fake.png')
    await writeFile(src, 'not an image')
    await expect(assets.importImage(projectId, src)).rejects.toThrow(/无法识别的图片文件/)
  })

  it('rejects missing files and unknown projects', async () => {
    await expect(assets.importImage(projectId, join(dir, 'nope.png'))).rejects.toThrow()
    const src = join(dir, 'ok.png')
    await writeFile(src, makePng(1, 1))
    await expect(assets.importImage('no-such-project', src)).rejects.toThrow(/项目不存在/)
  })
})

describe('asset-store.saveBytes & readFileBytes', () => {
  it('saves PNG and GIF bytes to exports with dimensions', async () => {
    const png = makePng(5, 4)
    const pngAsset = await assets.saveBytes(projectId, png, 'png', 'exports', 'frame.png')
    expect(pngAsset.path).toBe('exports/frame.png')
    expect(pngAsset.width).toBe(5)
    expect(pngAsset.height).toBe(4)
    expect(pngAsset.mimeType).toBe('image/png')
    expect(pngAsset.bytes).toBe(png.length)

    const gif = encodeGifFrames({
      width: 8,
      height: 6,
      delayMs: 2000,
      frames: [0, 0, 0].map(() => new Uint8Array(8 * 6 * 4).fill(255))
    })
    const gifAsset = await assets.saveBytes(
      projectId,
      gif,
      'gif',
      'exports',
      'gif-20260101-000000.gif'
    )
    expect(gifAsset.path).toBe('exports/gif-20260101-000000.gif')
    expect(gifAsset.mimeType).toBe('image/gif')
    expect(gifAsset.width).toBe(8)
    expect(gifAsset.height).toBe(6)
    const roundTrip = await assets.readFileBytes(projectId, gifAsset.path)
    expect(roundTrip).toEqual(gif)
  })

  it('generates a uuid file name when no name is given and avoids overwriting', async () => {
    const png = makePng(2, 2)
    const a = await assets.saveBytes(projectId, png, 'png', 'assets')
    expect(a.path).toMatch(/^assets\/[0-9a-f-]+\.png$/)
    const b = await assets.saveBytes(projectId, png, 'png', 'assets', 'same.png')
    const c = await assets.saveBytes(projectId, png, 'png', 'assets', 'same.png')
    expect(b.path).toBe('assets/same.png')
    expect(c.path).not.toBe(b.path)
    await expect(access(join(projects.projectDir(projectId), c.path))).resolves.toBeUndefined()
  })

  it('rejects invalid ext/dest/names', async () => {
    const png = makePng(2, 2)
    await expect(assets.saveBytes(projectId, png, 'exe' as never, 'exports')).rejects.toThrow()
    await expect(
      assets.saveBytes(projectId, png, 'png', '../x' as never, 'a.png')
    ).rejects.toThrow()
    await expect(
      assets.saveBytes(projectId, png, 'png', 'exports', '../evil.png')
    ).rejects.toThrow()
  })

  it('readFileBytes rejects traversal and absolute paths', async () => {
    await expect(assets.readFileBytes(projectId, '../project.json')).rejects.toThrow(/非法/)
    await expect(assets.readFileBytes(projectId, 'assets/../../x.png')).rejects.toThrow(/非法/)
    await expect(assets.readFileBytes(projectId, 'C:/Windows/win.ini')).rejects.toThrow(/非法/)
    await expect(assets.readFileBytes(projectId, '/etc/passwd')).rejects.toThrow(/非法/)
  })
})
