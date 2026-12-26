import { describe, expect, it } from 'vitest'
import { splitQuadrants } from '@shared/geometry'

type FakeBitmap = { width: number; height: number; close(): void }
type Rect = { index: number; sx: number; sy: number; sw: number; sh: number }

const { splitImageToTiles } = await import('./image-split')

describe('splitImageToTiles', () => {
  it('splits a 1001x801 bitmap into 4 quadrants in TL, TR, BL, BR order and saves each PNG', async () => {
    const closed: string[] = []
    const cropped: Rect[] = []
    const saved: Array<{ bytes: number[]; index: number }> = []

    const bitmap: FakeBitmap = {
      width: 1001,
      height: 801,
      close: () => closed.push('bitmap')
    }
    const tiles = await splitImageToTiles(
      { sourcePath: 'wb-media://project/p1/assets/quad.png' },
      {
        decodeBitmap: async (path) => {
          expect(path).toBe('wb-media://project/p1/assets/quad.png')
          return bitmap
        },
        crop: async (_bmp, rect) => {
          cropped.push(rect)
          return new Uint8Array([rect.index, 1, 2, 3])
        },
        saveTile: async (bytes, index) => {
          saved.push({ bytes: Array.from(bytes), index })
          return {
            id: `tile-${index}`,
            path: `assets/tile-${index}.png`,
            name: `tile-${index}.png`,
            mimeType: 'image/png',
            width: 500,
            height: 400,
            bytes: 4
          }
        }
      }
    )

    expect(cropped.map((r) => [r.index, r.sx, r.sy, r.sw, r.sh])).toEqual([
      [0, 0, 0, 501, 401],
      [1, 501, 0, 500, 401],
      [2, 0, 401, 501, 400],
      [3, 501, 401, 500, 400]
    ])
    expect(cropped).toEqual(splitQuadrants(1001, 801))
    expect(saved).toEqual([
      { bytes: [0, 1, 2, 3], index: 0 },
      { bytes: [1, 1, 2, 3], index: 1 },
      { bytes: [2, 1, 2, 3], index: 2 },
      { bytes: [3, 1, 2, 3], index: 3 }
    ])
    expect(tiles.map((t) => [t.index, t.media.id])).toEqual([
      [0, 'tile-0'],
      [1, 'tile-1'],
      [2, 'tile-2'],
      [3, 'tile-3']
    ])
    expect(closed).toEqual(['bitmap'])
  })

  it('releases the bitmap and rethrows when cropping fails', async () => {
    let closed = 0
    const bitmap: FakeBitmap = {
      width: 100,
      height: 100,
      close: () => {
        closed++
      }
    }
    await expect(
      splitImageToTiles(
        { sourcePath: 'x' },
        {
          decodeBitmap: async () => bitmap,
          crop: async (_bmp, rect) => {
            if (rect.index === 2) throw new Error('canvas 导出失败')
            return new Uint8Array([1])
          },
          saveTile: async (_bytes, index) => ({
            id: `t-${index}`,
            path: `assets/t-${index}.png`,
            name: `t-${index}.png`,
            mimeType: 'image/png',
            width: 1,
            height: 1,
            bytes: 1
          })
        }
      )
    ).rejects.toThrow('canvas 导出失败')
    expect(closed).toBe(1)
  })

  it('releases the bitmap and rethrows when saving a tile fails', async () => {
    let closed = 0
    await expect(
      splitImageToTiles(
        { sourcePath: 'x' },
        {
          decodeBitmap: async () => ({
            width: 10,
            height: 10,
            close: () => {
              closed++
            }
          }),
          crop: async () => new Uint8Array([1]),
          saveTile: async () => {
            throw new Error('磁盘写入失败')
          }
        }
      )
    ).rejects.toThrow('磁盘写入失败')
    expect(closed).toBe(1)
  })

  it('propagates decode failures without throwing a secondary error', async () => {
    await expect(
      splitImageToTiles(
        { sourcePath: 'missing' },
        {
          decodeBitmap: async () => {
            throw new Error('图片解码失败')
          },
          crop: async () => new Uint8Array(),
          saveTile: async () => {
            throw new Error('不应调用')
          }
        }
      )
    ).rejects.toThrow('图片解码失败')
  })
})
