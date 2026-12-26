import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import { GIF_FRAME_DURATIONS_MS, type GifFrameDurationMs } from './contracts'

export type EncodeGifInput = {
  width: number
  height: number
  delayMs: number
  /** 3 帧 RGBA 像素数据（每帧 width * height * 4 字节） */
  frames: Uint8Array[]
}

/**
 * 用 gifenc 把 3 帧 RGBA 编码为 256 色、无限循环的 GIF89a 字节。
 * 不依赖 DOM / Electron，可在 Node 测试与 Web Worker 中共用。
 */
export function encodeGifFrames(input: EncodeGifInput): Uint8Array {
  const { width, height, delayMs, frames } = input
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 8192 ||
    height > 8192
  ) {
    throw new Error('GIF 尺寸无效：宽高必须为正整数')
  }
  if (!(GIF_FRAME_DURATIONS_MS as readonly number[]).includes(delayMs)) {
    throw new Error('GIF 帧间隔无效：仅支持 1000 / 2000 / 3000 毫秒')
  }
  if (!Array.isArray(frames) || frames.length !== 3) {
    throw new Error('GIF 必须恰好包含 3 帧')
  }
  const expected = width * height * 4
  for (let i = 0; i < frames.length; i++) {
    if (!(frames[i] instanceof Uint8Array) || frames[i].length !== expected) {
      throw new Error(`第 ${i + 1} 帧像素数据长度不正确：应为 ${expected} 字节`)
    }
  }

  const gif = GIFEncoder()
  const delay = delayMs as GifFrameDurationMs
  for (let i = 0; i < frames.length; i++) {
    // applyPalette/quantize 按 Uint32 视图读取 RGBA，要求数据从 byteOffset 0 开始
    const frame = frames[i].byteOffset === 0 ? frames[i] : frames[i].slice()
    const palette = quantize(frame, 256, { format: 'rgb565' })
    const index = applyPalette(frame, palette, 'rgb565')
    gif.writeFrame(index, width, height, {
      palette,
      delay,
      repeat: 0, // 0 = 无限循环
      transparent: false,
      first: i === 0
    })
  }
  gif.finish()
  return gif.bytes()
}
