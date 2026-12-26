import { describe, expect, it } from 'vitest'
import {
  createDefaultProjectState,
  type MediaAsset,
  type ProjectState,
  type SlotTransform
} from '@shared/contracts'
import { createDefaultMasks, maskPixelRect } from '@shared/geometry'
import {
  clampZoom,
  drawComposite,
  hitTestSlot,
  panSlotTransform,
  resolveCompositeTab,
  setSlotScale
} from './use-compositor'

const IDENTITY: SlotTransform = { offsetX: 0, offsetY: 0, scale: 1 }

function asset(id: string): MediaAsset {
  return {
    id,
    path: `assets/${id}.png`,
    name: `${id}.png`,
    mimeType: 'image/png',
    width: 1000,
    height: 1000,
    bytes: 10
  }
}

function fakeCtx() {
  const calls: Array<{ op: string; args: unknown[] }> = []
  const ctx = new Proxy(
    {},
    {
      get:
        (_target, prop: string) =>
        (...args: unknown[]) => {
          calls.push({ op: String(prop), args })
        },
      set: () => true
    }
  ) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

function fakeImage(width: number, height: number): CanvasImageSource {
  return { width, height } as unknown as CanvasImageSource
}

function expectNumbersClose(actual: unknown[] | undefined, expected: number[]): void {
  expect(actual).toBeDefined()
  expected.forEach((v, i) => expect(actual![i] as number).toBeCloseTo(v, 5))
  expect(actual).toHaveLength(expected.length)
}

function expectDraw(
  actual: unknown[] | undefined,
  image: CanvasImageSource,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  expect(actual?.[0]).toBe(image)
  expectNumbersClose(actual?.slice(1), [x, y, w, h])
}

describe('hitTestSlot', () => {
  const masks = createDefaultMasks()
  const templateSize = { width: 1000, height: 1000 }

  it('returns the slot index under the pointer', () => {
    expect(hitTestSlot(masks, templateSize, { x: 250, y: 400 }, 1)).toBe(0)
    expect(hitTestSlot(masks, templateSize, { x: 700, y: 400 }, 1)).toBe(1)
    expect(hitTestSlot(masks, templateSize, { x: 700, y: 650 }, 1)).toBe(2)
  })

  it('returns null outside all masks', () => {
    expect(hitTestSlot(masks, templateSize, { x: 10, y: 10 }, 1)).toBeNull()
    expect(hitTestSlot(masks, templateSize, { x: 500, y: 500 }, 1)).toBeNull()
    expect(hitTestSlot(masks, templateSize, { x: 990, y: 990 }, 1)).toBeNull()
  })

  it('prefers the topmost (later drawn) mask when masks overlap', () => {
    const overlap = [
      { x: 0.1, y: 0.1, width: 0.5, height: 0.5, radius: 0 },
      { x: 0.3, y: 0.3, width: 0.5, height: 0.5, radius: 0 }
    ]
    // 重叠区域 → 后画的槽位 2 优先
    expect(hitTestSlot(overlap, templateSize, { x: 400, y: 400 }, 1)).toBe(1)
    // 只在第一个区域
    expect(hitTestSlot(overlap, templateSize, { x: 150, y: 150 }, 1)).toBe(0)
  })

  it('converts display pointer to template space with scale', () => {
    // 显示尺寸为模板的一半时 scale = 2
    expect(hitTestSlot(masks, templateSize, { x: 220, y: 180 }, 2)).toBe(0)
    expect(hitTestSlot(masks, templateSize, { x: 220, y: 180 }, 1)).toBeNull()
  })
})

describe('panSlotTransform', () => {
  // 模板 1000×1000，蒙版 200×100 位于 (400, 300)
  const templateSize = { width: 1000, height: 1000 }
  const mask = { x: 0.4, y: 0.3, width: 0.2, height: 0.1, radius: 0 }
  const imageSize = { width: 400, height: 400 }

  it('converts pixel delta into normalized offset relative to the mask size', () => {
    // cover 后绘制 200×200：横向无余量，纵向可移动 ±50px（±0.5）
    const moved = panSlotTransform({
      start: IDENTITY,
      deltaPx: { x: 30, y: 20 },
      templateSize,
      mask,
      imageSize
    })
    expect(moved.offsetX).toBe(0)
    expect(moved.offsetY).toBeCloseTo(0.2, 9)
  })

  it('clamps to the available range so the image always covers the mask', () => {
    const far = panSlotTransform({
      start: IDENTITY,
      deltaPx: { x: 30, y: 5000 },
      templateSize,
      mask,
      imageSize
    })
    expect(far.offsetX).toBe(0)
    expect(far.offsetY).toBeCloseTo(0.5, 9)

    const neg = panSlotTransform({
      start: IDENTITY,
      deltaPx: { x: -30, y: -5000 },
      templateSize,
      mask,
      imageSize
    })
    expect(neg.offsetY).toBeCloseTo(-0.5, 9)
  })

  it('has more pan room when zoomed in', () => {
    // scale 2 → 绘制 400×400：横向 ±100px（±0.5）、纵向 ±150px（±1.5）
    const moved = panSlotTransform({
      start: { offsetX: 0, offsetY: 0, scale: 2 },
      deltaPx: { x: 30, y: 30 },
      templateSize,
      mask,
      imageSize
    })
    expect(moved.offsetX).toBeCloseTo(0.15, 9)
    expect(moved.offsetY).toBeCloseTo(0.3, 9)
    expect(moved.scale).toBe(2)
  })

  it('accumulates from the start transform and keeps scale', () => {
    const start: SlotTransform = { offsetX: 0.1, offsetY: 0, scale: 1.5 }
    const moved = panSlotTransform({
      start,
      deltaPx: { x: 0, y: 10 },
      templateSize,
      mask,
      imageSize
    })
    expect(moved.offsetX).toBeCloseTo(0.1, 9)
    expect(moved.offsetY).toBeGreaterThan(0)
    expect(moved.scale).toBe(1.5)
  })
})

describe('zoom controls', () => {
  const maskSize = { width: 200, height: 100 }
  const imageSize = { width: 400, height: 400 }

  it('clamps slider zoom to [1, 4]', () => {
    expect(clampZoom(0.2)).toBe(1)
    expect(clampZoom(4.5)).toBe(4)
    expect(clampZoom(2.5)).toBe(2.5)
    expect(clampZoom(Number.NaN)).toBe(1)
  })

  it('setSlotScale clamps scale and re-clamps offsets', () => {
    const zoomedIn: SlotTransform = { offsetX: 0.45, offsetY: 0, scale: 3 }
    const out = setSlotScale(zoomedIn, 1, maskSize, imageSize)
    expect(out.scale).toBe(1)
    // 缩放回 1× 后偏移量被夹回 0
    expect(out.offsetX).toBe(0)
    const big = setSlotScale(IDENTITY, 9, maskSize, imageSize)
    expect(big.scale).toBe(4)
  })
})

describe('drawComposite', () => {
  const masks = createDefaultMasks()
  const templateSize = { width: 1000, height: 1000 }
  const templateImage = fakeImage(1000, 1000)
  const slotImages = [fakeImage(400, 400), fakeImage(400, 400), fakeImage(400, 400)]

  it('clips once per slot and draws the template plus 3 cover-fitted slot images', () => {
    const { ctx, calls } = fakeCtx()
    drawComposite(ctx, {
      templateImage,
      templateSize,
      outputSize: { width: 1000, height: 1000 },
      masks,
      slotImages,
      slotTransforms: [IDENTITY, IDENTITY, IDENTITY]
    })

    expect(calls.filter((c) => c.op === 'clip')).toHaveLength(3)
    const draws = calls.filter((c) => c.op === 'drawImage').map((c) => c.args)
    expect(draws).toHaveLength(4)
    expectDraw(draws[0], templateImage, 0, 0, 1000, 1000)
    // 蒙版 1：pixel rect (40,300,440,500)，400×400 图 cover 到 500×500 居中 → x=10,y=300
    expectDraw(draws[1], slotImages[0], 10, 300, 500, 500)
    // 蒙版 2：(520,300,440,240) → cover 440×440，垂直居中 y=300+(240-440)/2=200
    expectDraw(draws[2], slotImages[1], 520, 200, 440, 440)
    // 蒙版 3：(520,560,440,240) → y=560-100=460
    expectDraw(draws[3], slotImages[2], 520, 460, 440, 440)

    const roundRects = calls.filter((c) => c.op === 'roundRect').map((c) => c.args)
    expect(roundRects).toHaveLength(3)
    expectNumbersClose(roundRects[0], [40, 300, 440, 500, 35.2])
    expectNumbersClose(roundRects[1], [520, 300, 440, 240, 19.2])
    expectNumbersClose(roundRects[2], [520, 560, 440, 240, 19.2])
    // 每个槽位都 save/restore 成对
    expect(calls.filter((c) => c.op === 'save')).toHaveLength(4)
    expect(calls.filter((c) => c.op === 'restore')).toHaveLength(4)
  })

  it('scales every rect to the output size', () => {
    const { ctx, calls } = fakeCtx()
    drawComposite(ctx, {
      templateImage,
      templateSize,
      outputSize: { width: 500, height: 500 },
      masks,
      slotImages,
      slotTransforms: [IDENTITY, IDENTITY, IDENTITY]
    })
    const draws = calls.filter((c) => c.op === 'drawImage').map((c) => c.args)
    expectDraw(draws[0], templateImage, 0, 0, 500, 500)
    // 蒙版 1 输出坐标 (20,150,220,250)，400×400 图 cover 到 250×250 → x=20-15=5, y=150
    expectDraw(draws[1], slotImages[0], 5, 150, 250, 250)
    const roundRects = calls.filter((c) => c.op === 'roundRect').map((c) => c.args)
    expectNumbersClose(roundRects[0], [20, 150, 220, 250, 17.6])
  })

  it('applies slot transforms when drawing and skips missing slot images', () => {
    const { ctx, calls } = fakeCtx()
    const zoomed: SlotTransform = { offsetX: 0, offsetY: 0, scale: 2 }
    drawComposite(ctx, {
      templateImage,
      templateSize,
      outputSize: { width: 1000, height: 1000 },
      masks,
      slotImages: [slotImages[0], undefined as unknown as CanvasImageSource, slotImages[2]],
      slotTransforms: [zoomed, IDENTITY, IDENTITY]
    })
    expect(calls.filter((c) => c.op === 'clip')).toHaveLength(2)
    const draws = calls.filter((c) => c.op === 'drawImage').map((c) => c.args)
    expect(draws).toHaveLength(3)
    // scale 2：绘制 1000×1000，x=40+(440-1000)/2=-240, y=300+(500-1000)/2=50
    expectDraw(draws[1], slotImages[0], -240, 50, 1000, 1000)
  })

  it('draws dashed guides with slot numbers only when showGuides is true', () => {
    const plain = fakeCtx()
    drawComposite(plain.ctx, {
      templateImage,
      templateSize,
      outputSize: { width: 1000, height: 1000 },
      masks,
      slotImages,
      slotTransforms: [IDENTITY, IDENTITY, IDENTITY]
    })
    expect(plain.calls.filter((c) => c.op === 'stroke')).toHaveLength(0)
    expect(plain.calls.filter((c) => c.op === 'fillText')).toHaveLength(0)

    const guided = fakeCtx()
    drawComposite(guided.ctx, {
      templateImage,
      templateSize,
      outputSize: { width: 1000, height: 1000 },
      masks,
      slotImages,
      slotTransforms: [IDENTITY, IDENTITY, IDENTITY],
      showGuides: true,
      selectedSlot: 1
    })
    expect(guided.calls.filter((c) => c.op === 'stroke')).toHaveLength(3)
    expect(guided.calls.filter((c) => c.op === 'fillText')).toHaveLength(3)
    expect(guided.calls.some((c) => c.op === 'setLineDash')).toBe(true)
  })
})

describe('resolveCompositeTab', () => {
  function stateWithTransforms(): ProjectState {
    const s = createDefaultProjectState('合成', 'p1', '2026-01-01T00:00:00.000Z')
    s.templates = s.templates.map((t, i) => ({
      ...t,
      media: asset(`tpl${i}`),
      masks: createDefaultMasks().map((m) => ({ ...m })),
      masksConfigured: true
    })) as ProjectState['templates']
    s.groups = s.groups.map((g, i) => ({
      ...g,
      status: 'ready' as const,
      tiles: [0, 1, 2, 3].map((n) => ({ index: n as 0 | 1 | 2 | 3, media: asset(`g${i}-t${n}`) })),
      selected: [0, 1, 2],
      transforms: [
        { offsetX: i * 0.1, offsetY: 0, scale: 1 + i * 0.5 },
        { offsetX: 0, offsetY: 0, scale: 1 },
        { offsetX: 0, offsetY: 0, scale: 1 }
      ] as ProjectState['groups'][number]['transforms']
    })) as ProjectState['groups']
    return s
  }

  it('resolves template, slot images and transforms for a tab without touching other tabs', () => {
    const state = stateWithTransforms()
    const snapshot = structuredClone(state)

    const tab0 = resolveCompositeTab(state, 0)
    expect(tab0.ok).toBe(true)
    if (!tab0.ok) return
    expect(tab0.template.media?.id).toBe('tpl0')
    expect(tab0.slotImages.map((m) => m.id)).toEqual(['g0-t0', 'g0-t1', 'g0-t2'])
    expect(tab0.transforms[0].scale).toBe(1)
    expect(tab0.groupIndex).toBe(0)

    const tab1 = resolveCompositeTab(state, 1)
    expect(tab1.ok && tab1.transforms[0].scale).toBe(1.5)
    // 切回 0 号页签仍是原来的变换，且状态未被修改
    const back = resolveCompositeTab(state, 0)
    expect(back.ok && back.transforms[0].scale).toBe(1)
    expect(state).toEqual(snapshot)
  })

  it('reports a readable reason when the tab is not ready', () => {
    const state = stateWithTransforms()
    state.templates[2] = { ...state.templates[2], masksConfigured: false }
    const res = resolveCompositeTab(state, 2)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.reason).toMatch(/蒙版/)
  })

  it('maskPixelRect helper stays consistent with template sizes', () => {
    expect(maskPixelRect(createDefaultMasks()[1], 1200, 1600).width).toBeCloseTo(528, 9)
  })
})
