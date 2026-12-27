// 生成应用图标：build/icon.png（512×512）与 build/icon.ico（16–256 多尺寸 PNG 内嵌）。
// 设计：墨绿渐变圆角底，三张扇形叠放的素材卡片（中间卡片是图片占位），
// 右下角一枚琥珀色播放徽章，表示「素材」与「动图」。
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

/* ------------------------------------------------------------------ */
/* 几何与颜色工具（坐标均为 0..1 的图标画布）                              */
/* ------------------------------------------------------------------ */

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const mix = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t
]
const smoothstep = (t) => {
  const x = clamp01(t)
  return x * x * (3 - 2 * x)
}
const rgb = (hexValue) => [
  parseInt(hexValue.slice(0, 2), 16),
  parseInt(hexValue.slice(2, 4), 16),
  parseInt(hexValue.slice(4, 6), 16)
]

/** 圆角矩形有符号距离（<= 0 在内部）。 */
function roundRectSdf(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r)
  const dy = Math.abs(y - cy) - (hh - r)
  const ax = Math.max(dx, 0)
  const ay = Math.max(dy, 0)
  return Math.hypot(ax, ay) + Math.min(Math.max(dx, dy), 0) - r
}

function rotatePoint(x, y, cx, cy, deg) {
  if (!deg) return [x, y]
  const a = (deg * Math.PI) / 180
  const dx = x - cx
  const dy = y - cy
  return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)]
}

/** 带旋转的圆角卡片 SDF。 */
function cardSdf(x, y, shape) {
  const [rx, ry] = rotatePoint(x, y, shape.cx, shape.cy, shape.rot)
  return roundRectSdf(rx, ry, shape.cx, shape.cy, shape.hw, shape.hh, shape.r)
}

function insideTriangle(px, py, a, b, c) {
  const cross = (p1, p2) => (p2[0] - p1[0]) * (py - p1[1]) - (p2[1] - p1[1]) * (px - p1[0])
  const d1 = cross(a, b)
  const d2 = cross(b, c)
  const d3 = cross(c, a)
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0
  return !(hasNeg && hasPos)
}

/* ------------------------------------------------------------------ */
/* 图层参数                                                             */
/* ------------------------------------------------------------------ */

const BG_RADIUS = 0.232
const BG_TOP = rgb('2b8a72')
const BG_BOTTOM = rgb('0d352d')
const SHADOW = rgb('041712')

const CARDS = [
  {
    key: 'left',
    cx: 0.392,
    cy: 0.436,
    hw: 0.152,
    hh: 0.196,
    r: 0.048,
    rot: -14,
    top: rgb('b4efdc'),
    bottom: rgb('7fd3b8')
  },
  {
    key: 'right',
    cx: 0.608,
    cy: 0.436,
    hw: 0.152,
    hh: 0.196,
    r: 0.048,
    rot: 14,
    top: rgb('fbf6ea'),
    bottom: rgb('e7d8bb')
  },
  {
    key: 'front',
    cx: 0.5,
    cy: 0.512,
    hw: 0.162,
    hh: 0.207,
    r: 0.052,
    rot: 0,
    top: rgb('fffdf8'),
    bottom: rgb('f1eadb')
  }
]

const FRONT = CARDS[2]
const PHOTO = { cx: 0.5, cy: 0.474, hw: 0.118, hh: 0.104, r: 0.026, rot: 0 }
const BADGE = { cx: 0.668, cy: 0.664, outer: 0.118, inner: 0.097 }

const PLAY = [
  [0.643, 0.61],
  [0.643, 0.718],
  [0.721, 0.664]
]

/** 在目标颜色上叠加一层不透明/半透明颜色（straight alpha）。 */
function over(dst, color, alpha) {
  const sa = clamp01(alpha)
  if (sa <= 0) return dst
  const da = dst[3]
  const outA = sa + da * (1 - sa)
  if (outA <= 0) return [0, 0, 0, 0]
  const w = (1 - sa) * da
  return [
    (color[0] * sa + dst[0] * w) / outA,
    (color[1] * sa + dst[1] * w) / outA,
    (color[2] * sa + dst[2] * w) / outA,
    outA
  ]
}

function shadowAlpha(sdf, falloff) {
  return 0.32 * smoothstep(1 - Math.max(0, sdf) / falloff)
}

/** 返回归一化坐标 (x, y) 处的 RGBA（r/g/b 0..255，a 0..1）。 */
function sampleIcon(x, y) {
  let col = [0, 0, 0, 0]

  // 1. 底色：圆角方形 + 斜向渐变 + 左上柔光 + 右下暖光 + 内描边
  const bgSdf = roundRectSdf(x, y, 0.5, 0.5, 0.5, 0.5, BG_RADIUS)
  if (bgSdf <= 0) {
    const t = clamp01(x * 0.42 + y * 0.72 - 0.08)
    let bg = mix(BG_TOP, BG_BOTTOM, t)
    const glow = Math.exp(-((x - 0.26) ** 2 + (y - 0.14) ** 2) / 0.055)
    bg = mix(bg, rgb('86e0c2'), glow * 0.3)
    const warm = Math.exp(-((x - 0.88) ** 2 + (y - 0.92) ** 2) / 0.05)
    bg = mix(bg, rgb('ffb23a'), warm * 0.16)
    col = over(col, bg, 1)
    if (bgSdf > -0.012) {
      col = over(col, [255, 255, 255], ((bgSdf + 0.012) / 0.012) * 0.12)
    }
  }

  // 2. 三张扇形叠放的素材卡片（先画柔和投影再画卡片本体）
  for (const card of CARDS) {
    const shadow = cardSdf(x, y, {
      ...card,
      cy: card.cy + 0.026,
      hw: card.hw + 0.01,
      hh: card.hh + 0.01,
      r: card.r + 0.01
    })
    if (shadow <= 0.045) col = over(col, SHADOW, shadowAlpha(shadow, 0.045))
    const sdf = cardSdf(x, y, card)
    if (sdf <= 0) {
      const ty = clamp01((y - (card.cy - card.hh)) / (card.hh * 2))
      let fill = mix(card.top, card.bottom, ty)
      if (sdf > -0.008) fill = mix(fill, [255, 255, 255], 0.35)
      col = over(col, fill, 1)
    }
  }

  // 3. 中间卡片上的「图片」占位：浅绿底、太阳与两座山丘、两条文字线
  if (cardSdf(x, y, FRONT) <= 0) {
    const photoSdf = cardSdf(x, y, PHOTO)
    if (photoSdf <= 0) {
      const ty = clamp01((y - (PHOTO.cy - PHOTO.hh)) / (PHOTO.hh * 2))
      let sky = mix(rgb('dff5ec'), rgb('c3e8d9'), ty)
      // 太阳
      if (Math.hypot(x - 0.553, y - 0.44) <= 0.032) sky = rgb('ffbe45')
      // 山丘 1（浅）/ 山丘 2（深）
      if (Math.hypot(x - 0.436, y - 0.612) <= 0.1) sky = rgb('6cc6aa')
      if (Math.hypot(x - 0.565, y - 0.616) <= 0.1) sky = rgb('1f7a63')
      col = over(col, sky, 1)
    }
    if (roundRectSdf(x, y, 0.44, 0.626, 0.062, 0.0105, 0.0105) <= 0) {
      col = over(col, rgb('d3c7ae'), 1)
    }
    if (roundRectSdf(x, y, 0.417, 0.652, 0.039, 0.0105, 0.0105) <= 0) {
      col = over(col, rgb('e2d8c2'), 1)
    }
  }

  // 4. 播放徽章：柔和投影 + 深绿外圈 + 琥珀渐变内圈 + 深绿播放三角
  if (cardSdf(x, y, FRONT) <= 0 || Math.hypot(x - BADGE.cx, y - BADGE.cy) <= BADGE.outer + 0.012) {
    const sdist = Math.hypot(x - BADGE.cx, y - (BADGE.cy + 0.016))
    if (sdist <= BADGE.outer + 0.052) {
      const a = 0.34 * smoothstep(1 - Math.max(0, sdist - BADGE.outer) / 0.052)
      col = over(col, SHADOW, a)
    }
    const d = Math.hypot(x - BADGE.cx, y - BADGE.cy)
    if (d <= BADGE.outer) {
      const ty = clamp01((y - (BADGE.cy - BADGE.outer)) / (BADGE.outer * 2))
      col = over(col, mix(rgb('1c5648'), rgb('0b2a23'), ty), 1)
      if (d <= BADGE.inner) {
        const ay = clamp01((y - (BADGE.cy - BADGE.inner)) / (BADGE.inner * 2))
        col = over(col, mix(rgb('ffdc7a'), rgb('ffa51c'), ay), 1)
      }
      if (insideTriangle(x, y, PLAY[0], PLAY[1], PLAY[2])) {
        col = over(col, rgb('0f352c'), 1)
      }
    }
  }

  return col
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const sub = size <= 64 ? 5 : size <= 256 ? 4 : 3
  const n = sub * sub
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
          const c = sampleIcon(x, y)
          r += c[0] * c[3]
          g += c[1] * c[3]
          b += c[2] * c[3]
          a += c[3]
        }
      }
      const i = (py * size + px) * 4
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

function buildIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + 16 * images.length
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size
    entry[1] = size >= 256 ? 0 : size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += png.length
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)])
}

const outDir = join(root, 'build')
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'icon.png'), renderIcon(512))
const icoSizes = [16, 24, 32, 48, 64, 128, 256]
writeFileSync(
  join(outDir, 'icon.ico'),
  buildIco(icoSizes.map((size) => ({ size, png: renderIcon(size) })))
)
console.log('icons written to build/icon.png and build/icon.ico')
