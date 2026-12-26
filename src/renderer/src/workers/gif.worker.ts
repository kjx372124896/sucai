import { encodeGifFrames } from '@shared/gif-encoder'
import type { GifWorkerRequest, GifWorkerResponse } from '../services/gif-export'

type WorkerScope = {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage(message: GifWorkerResponse, transfer?: Transferable[]): void
}

const ctx = self as unknown as WorkerScope

ctx.onmessage = (event: MessageEvent) => {
  const data = event.data as GifWorkerRequest | { type: 'cancel' } | null
  if (!data || data.type !== 'encode') return
  try {
    const frames = data.frames.map((buffer) => new Uint8Array(buffer))
    const bytes = encodeGifFrames({
      width: data.width,
      height: data.height,
      delayMs: data.delayMs,
      frames
    })
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer
    ctx.postMessage({ type: 'done', buffer }, [buffer])
  } catch (err) {
    ctx.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err)
    })
  }
}
