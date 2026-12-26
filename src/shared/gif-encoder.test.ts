import { decompressFrames, parseGIF } from 'gifuct-js'
import { describe, expect, it } from 'vitest'
import { encodeGifFrames } from './gif-encoder'

function solidFrame(width: number, height: number, rgb: [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgb[0]
    data[i * 4 + 1] = rgb[1]
    data[i * 4 + 2] = rgb[2]
    data[i * 4 + 3] = 255
  }
  return data
}

function checkerFrame(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const on = (x + y) % 2 === 0
      const i = (y * width + x) * 4
      data[i] = on ? 255 : 20
      data[i + 1] = on ? 255 : 40
      data[i + 2] = on ? 255 : 60
      data[i + 3] = 255
    }
  }
  return data
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

describe('encodeGifFrames', () => {
  it('encodes 3 frames into a valid looping GIF89a with the requested delay', () => {
    const width = 8
    const height = 6
    const bytes = encodeGifFrames({
      width,
      height,
      delayMs: 2000,
      frames: [
        solidFrame(width, height, [255, 0, 0]),
        solidFrame(width, height, [0, 255, 0]),
        solidFrame(width, height, [0, 0, 255])
      ]
    })

    expect(String.fromCharCode(...bytes.slice(0, 6))).toBe('GIF89a')

    const ascii = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
    expect(ascii).toContain('NETSCAPE2.0')
    const netscapeIdx = bytes.findIndex((_, i) => ascii.slice(i, i + 11) === 'NETSCAPE2.0')
    // NETSCAPE2.0 + 0x03 0x01 + loop count little-endian (0 = 无限循环)
    expect(Array.from(bytes.slice(netscapeIdx + 11, netscapeIdx + 16))).toEqual([3, 1, 0, 0, 0])

    const parsed = parseGIF(toArrayBuffer(bytes))
    expect(parsed.header.signature).toBe('GIF')
    expect(parsed.header.version).toBe('89a')
    expect(parsed.lsd.width).toBe(width)
    expect(parsed.lsd.height).toBe(height)

    const frames = decompressFrames(parsed, true)
    expect(frames).toHaveLength(3)
    for (const f of frames) {
      expect(f.dims.width).toBe(width)
      expect(f.dims.height).toBe(height)
      expect(f.delay).toBe(2000)
    }
    // 第一帧近似纯红
    const first = frames[0].patch
    expect(first[0]).toBeGreaterThan(200)
    expect(first[1]).toBeLessThan(40)
    expect(first[2]).toBeLessThan(40)
  })

  it('handles checkerboard frames and per-delay conversion', () => {
    const frames = [checkerFrame(8, 6), checkerFrame(8, 6), checkerFrame(8, 6)]
    const gif = encodeGifFrames({ width: 8, height: 6, delayMs: 1000, frames })
    const decoded = decompressFrames(parseGIF(toArrayBuffer(gif)), true)
    expect(decoded).toHaveLength(3)
    expect(decoded[0].delay).toBe(1000)
    expect(decoded.every((f) => f.patch.length === 8 * 6 * 4)).toBe(true)
  })

  it('rejects wrong frame count', () => {
    const f = solidFrame(4, 4, [1, 2, 3])
    expect(() => encodeGifFrames({ width: 4, height: 4, delayMs: 2000, frames: [f, f] })).toThrow(
      /3 帧/
    )
    expect(() =>
      encodeGifFrames({ width: 4, height: 4, delayMs: 2000, frames: [f, f, f, f] })
    ).toThrow(/3 帧/)
  })

  it('rejects wrong frame byte length', () => {
    const f = solidFrame(4, 4, [1, 2, 3])
    const short = new Uint8Array(4 * 4 * 4 - 4)
    expect(() =>
      encodeGifFrames({ width: 4, height: 4, delayMs: 2000, frames: [f, short, f] })
    ).toThrow(/像素数据长度/)
  })

  it('rejects unsupported delay values', () => {
    const f = solidFrame(4, 4, [1, 2, 3])
    expect(() =>
      encodeGifFrames({ width: 4, height: 4, delayMs: 1500, frames: [f, f, f] })
    ).toThrow(/帧间隔/)
  })

  it('rejects invalid dimensions', () => {
    const f = solidFrame(4, 4, [1, 2, 3])
    expect(() =>
      encodeGifFrames({ width: 0, height: 4, delayMs: 2000, frames: [f, f, f] })
    ).toThrow(/尺寸/)
  })
})
