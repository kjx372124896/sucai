// 生成应用图标：build/icon.png（512×512）与 build/icon.ico（256×256 PNG 内嵌）。
// 用法：node scripts/generate-icons.mjs
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function insideRoundRect(x, y, cx, cy, half, radius) {
  const dx = Math.abs(x - cx) - (half - radius)
  const dy = Math.abs(y - cy) - (half - radius)
  if (dx <= 0 && dy <= 0) return true
  const ox = Math.max(dx, 0)
  const oy = Math.max(dy, 0)
  return ox * ox + oy * oy <= radius * radius
}

// 图层：从底到顶
const BG = [31, 111, 92]
const TILE = [244, 243, 239]
const AMBER = [255, 207, 74]

const tileHalf = 0.108
const tileRadius = 0.038
const tiles = [
  { cx: 0.5 - tileHalf - 0.022, cy: 0.5 - tileHalf - 0.022, color: TILE },
  { cx: 0.5 + tileHalf + 0.022, cy: 0.5 - tileHalf - 0.022, color: TILE },
  { cx: 0.5 - tileHalf - 0.022, cy: 0.5 + tileHalf + 0.022, color: TILE },
  { cx: 0.5 + tileHalf + 0.022, cy: 0.5 + tileHalf + 0.022, color: AMBER }
]

function sampleColor(x, y) {
  for (const t of tiles) {
    if (insideRoundRect(x, y, t.cx, t.cy, tileHalf, tileRadius)) return t.color
  }
  if (insideRoundRect(x, y, 0.5, 0.5, 0.46, 0.2)) return BG
  return null
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const sub = 3
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const x = (px + (sx + 0.5) / sub) / size
          const y = (py + (sy + 0.5) / sub) / size
          const c = sampleColor(x, y)
          if (c) {
            r += c[0]
            g += c[1]
            b += c[2]
            a += 1
          }
        }
      }
      const i = (py * size + px) * 4
      const n = sub * sub
      if (a > 0) {
        rgba[i] = Math.round(r / a)
        rgba[i + 1] = Math.round(g / a)
        rgba[i + 2] = Math.round(b / a)
      }
      rgba[i + 3] = Math.round((a / n) * 255)
    }
  }
  return encodePng(size, size, rgba)
}

function buildIco(pngBytes, size) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  const entry = Buffer.alloc(16)
  entry[0] = size >= 256 ? 0 : size
  entry[1] = size >= 256 ? 0 : size
  entry[2] = 0
  entry[3] = 0
  entry.writeUInt16LE(1, 4)
  entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(pngBytes.length, 8)
  entry.writeUInt32LE(22, 12)
  return Buffer.concat([header, entry, pngBytes])
}

const outDir = join(root, 'build')
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'icon.png'), renderIcon(512))
writeFileSync(join(outDir, 'icon.ico'), buildIco(renderIcon(256), 256))
console.log('icons written to build/icon.png and build/icon.ico')
