import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TEXT_MASK,
  GIF_FRAME_DURATIONS_MS,
  GIF_OUTPUT_LONG_EDGES,
  SELECTION_LIMIT_ERROR,
  canOpenCompositor,
  clearRoundState,
  createDefaultProjectState,
  createDefaultTextMask,
  effectiveTagline,
  invalidateGif,
  isValidMask,
  markInterruptedTasks,
  moveSelectedTile,
  nextTileSelection,
  normalizeProjectState,
  normalizeTagline,
  parsePromptResponse,
  recordGifHistory,
  splitTaglineLines,
  taglineCharCount,
  taglineStats,
  type BuyerShowGroup,
  type MediaAsset,
  type ProjectState,
  type TemplateSlot
} from './contracts'

function asset(id: string, path = `assets/${id}.png`): MediaAsset {
  return { id, path, name: `${id}.png`, mimeType: 'image/png', width: 100, height: 100, bytes: 10 }
}

function makeReadyState(): ProjectState {
  const state = createDefaultProjectState('测试项目', 'p1', '2026-01-01T00:00:00.000Z')
  const masks = [
    { x: 0.04, y: 0.3, width: 0.44, height: 0.5, radius: 0.08 },
    { x: 0.52, y: 0.3, width: 0.44, height: 0.24, radius: 0.08 },
    { x: 0.52, y: 0.56, width: 0.44, height: 0.24, radius: 0.08 }
  ]
  state.templates = state.templates.map((t, i) => ({
    ...t,
    media: asset(`t${i}`),
    masks: masks.map((m) => ({ ...m })),
    masksConfigured: true
  })) as [TemplateSlot, TemplateSlot, TemplateSlot]
  state.groups = state.groups.map((g, i) => ({
    ...g,
    status: 'ready',
    result: asset(`r${i}`),
    tiles: [0, 1, 2, 3].map((n) => ({ index: n as 0 | 1 | 2 | 3, media: asset(`r${i}-${n}`) })),
    selected: [0, 1, 2]
  })) as [BuyerShowGroup, BuyerShowGroup, BuyerShowGroup]
  return state
}

describe('constants & default state', () => {
  it('exports GIF constants', () => {
    expect(GIF_FRAME_DURATIONS_MS).toEqual([1000, 2000, 3000])
    expect(GIF_OUTPUT_LONG_EDGES).toEqual([1080, 1440, 1600])
    expect(SELECTION_LIMIT_ERROR).toBe('每组只能选择 3 张，请先取消一张')
  })

  it('creates default project state with 3 templates, 3 groups and default gif settings', () => {
    const s = createDefaultProjectState('我的项目', 'abc', '2026-01-01T00:00:00.000Z')
    expect(s.schemaVersion).toBe(1)
    expect(s.id).toBe('abc')
    expect(s.name).toBe('我的项目')
    expect(s.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(s.updatedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(s.templates).toHaveLength(3)
    expect(s.templates.map((t) => t.index)).toEqual([0, 1, 2])
    expect(s.templates.every((t) => !t.masksConfigured && t.masks.length === 0 && !t.media)).toBe(
      true
    )
    expect(s.groups).toHaveLength(3)
    expect(s.groups.map((g) => g.index)).toEqual([0, 1, 2])
    for (const g of s.groups) {
      expect(g.status).toBe('idle')
      expect(g.selected).toEqual([])
      expect(g.transforms).toEqual([
        { offsetX: 0, offsetY: 0, scale: 1 },
        { offsetX: 0, offsetY: 0, scale: 1 },
        { offsetX: 0, offsetY: 0, scale: 1 }
      ])
    }
    // 变换对象互不共享引用
    expect(s.groups[0].transforms[0]).not.toBe(s.groups[0].transforms[1])
    expect(s.gif).toEqual({
      status: 'idle',
      frameDurationMs: 2000,
      outputLongEdge: 1600,
      stale: false
    })
    expect(s.prompts).toEqual([])
    expect(s.promptRun).toEqual({ status: 'idle' })
    expect(s.productRefs).toEqual([])
    // 每个模板槽位默认带一块文字蒙版（互不共享引用）
    for (const t of s.templates) {
      expect(t.textMask).toEqual(DEFAULT_TEXT_MASK)
    }
    expect(s.templates[0].textMask).not.toBe(s.templates[1].textMask)
    expect(s.settings).toEqual({})
  })

  it('defaults now to current time when omitted', () => {
    const s = createDefaultProjectState('x', 'y')
    expect(() => new Date(s.createdAt).toISOString()).not.toThrow()
    expect(Number.isNaN(Date.parse(s.createdAt))).toBe(false)
  })
})

describe('normalizeProjectState', () => {
  it('does not throw for undefined and returns default structure', () => {
    const s = normalizeProjectState(undefined)
    expect(s.schemaVersion).toBe(1)
    expect(s.templates).toHaveLength(3)
    expect(s.groups).toHaveLength(3)
    expect(s.gif.frameDurationMs).toBe(2000)
    expect(s.gif.outputLongEdge).toBe(1600)
    expect(s.gif.stale).toBe(false)
  })

  it('preserves valid productRefs and renumbers order', () => {
    const s = normalizeProjectState({
      id: 'pid',
      name: '保留',
      productRefs: [{ ...asset('a'), order: 2 }, { ...asset('b'), order: 1 }, { id: 'broken' }]
    })
    expect(s.id).toBe('pid')
    expect(s.name).toBe('保留')
    expect(s.productRefs.map((p) => p.id)).toEqual(['b', 'a'])
    expect(s.productRefs.map((p) => p.order)).toEqual([1, 2])
  })

  it('falls back invalid fields and keeps valid groups/templates/gif', () => {
    const s = normalizeProjectState({
      schemaVersion: 1,
      templates: [
        {
          index: 0,
          media: asset('t0'),
          masks: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.3, radius: 0.1 }],
          masksConfigured: true
        },
        { index: 1, masksConfigured: true, masks: 'nope' },
        { index: 2, media: { id: 1 } }
      ],
      groups: [
        {
          index: 0,
          status: 'ready',
          tiles: [{ index: 0, media: asset('x') }],
          selected: [7, 0, 0, 2, 3],
          transforms: [{ offsetX: 0.1, offsetY: 0, scale: 2 }, 'bad']
        },
        { status: 'weird', selected: 'nope' }
      ],
      gif: { status: 'ready', frameDurationMs: 500, outputLongEdge: 99999, stale: 'yes' },
      prompts: [
        { id: 'a', index: 0, scene: 's', person: 'p', text: 't' },
        { id: 'b', text: 3 }
      ]
    })
    expect(s.templates).toHaveLength(3)
    // 只有 1 个蒙版时 masksConfigured 必须为 false
    expect(s.templates[0].masksConfigured).toBe(false)
    expect(s.templates[0].media?.id).toBe('t0')
    expect(s.templates[1].masks).toEqual([])
    expect(s.templates[1].masksConfigured).toBe(false)
    expect(s.templates[2].media).toBeUndefined()
    // 组 0 有效切图为 1 个，selected 去重限 3 且限定 0..3
    expect(s.groups[0].status).toBe('ready')
    expect(s.groups[0].tiles).toHaveLength(1)
    expect(s.groups[0].selected).toEqual([0, 2, 3])
    expect(s.groups[0].transforms[0]).toEqual({ offsetX: 0.1, offsetY: 0, scale: 2 })
    expect(s.groups[0].transforms[1]).toEqual({ offsetX: 0, offsetY: 0, scale: 1 })
    expect(s.groups[0].transforms).toHaveLength(3)
    // 组 1 非法回退
    expect(s.groups[1].status).toBe('idle')
    expect(s.groups[1].selected).toEqual([])
    // gif 非法值回退默认
    expect(s.gif.status).toBe('ready')
    expect(s.gif.frameDurationMs).toBe(2000)
    expect(s.gif.outputLongEdge).toBe(1600)
    expect(s.gif.stale).toBe(false)
    // prompts 保留合法项
    expect(s.prompts).toHaveLength(1)
    expect(s.prompts[0].id).toBe('a')
  })

  it('restores per-prompt taglines and per-template text masks, falling back to defaults when invalid', () => {
    const custom = { x: 0.1, y: 0.05, width: 0.8, height: 0.2, radius: 0.3 }
    const s = normalizeProjectState({
      prompts: [
        { id: 'a', text: 't1', tagline: '第一行八个字呀呀\n第二行八个字呀呀' },
        { id: 'b', text: 't2', tagline: 123 },
        { id: 'c', text: 't3' }
      ],
      templates: [
        { index: 0, textMask: custom },
        { index: 1, textMask: { x: 2, y: 0, width: 0.2, height: 0.2, radius: 0 } }
      ]
    })
    expect(s.prompts.map((p) => p.tagline)).toEqual(['第一行八个字呀呀\n第二行八个字呀呀', '', ''])
    expect(s.templates[0].textMask).toEqual(custom)
    expect(s.templates[1].textMask).toEqual(DEFAULT_TEXT_MASK)
    expect(s.templates[2].textMask).toEqual(DEFAULT_TEXT_MASK)

    const bad = normalizeProjectState({ prompts: [{ text: 'x' }], templates: 'nope' })
    expect(bad.prompts[0].tagline).toBe('')
    expect(
      bad.templates.every((t) => JSON.stringify(t.textMask) === JSON.stringify(DEFAULT_TEXT_MASK))
    ).toBe(true)
  })
})

const TAGLINES = [
  '原木风客厅实拍图\n这款沙发坐着太舒服',
  '卧室暖光氛围感拉满\n面料柔软亲肤又耐看',
  '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
]

describe('parsePromptResponse', () => {
  const valid = {
    prompts: [
      { scene: '客厅', person: '年轻女性', prompt: '提示词一', tagline: TAGLINES[0] },
      { scene: '卧室', person: '中年男性', prompt: '提示词二', tagline: TAGLINES[1] },
      { scene: '阳台', person: '老人', prompt: '提示词三', tagline: TAGLINES[2] }
    ]
  }

  it('accepts plain JSON and returns 3 prompts each carrying its own two-line tagline', () => {
    const out = parsePromptResponse(JSON.stringify(valid))
    expect(out).toHaveLength(3)
    expect(out[0]).toEqual({
      scene: '客厅',
      person: '年轻女性',
      prompt: '提示词一',
      tagline: TAGLINES[0]
    })
    expect(out.map((p) => p.tagline)).toEqual(TAGLINES)
  })

  it('accepts JSON wrapped in a fenced code block', () => {
    const raw = '```json\n' + JSON.stringify(valid, null, 2) + '\n```'
    const out = parsePromptResponse(raw)
    expect(out.map((p) => p.prompt)).toEqual(['提示词一', '提示词二', '提示词三'])
    expect(out[1].tagline).toBe(TAGLINES[1])
  })

  it('accepts bare fenced code block with whitespace around', () => {
    const raw = '  \n```\n' + JSON.stringify(valid) + '\n```\n  '
    expect(parsePromptResponse(raw)).toHaveLength(3)
  })

  it('trims prompt text and tolerates missing scene/person', () => {
    const raw = JSON.stringify({
      prompts: [
        { prompt: '  A  ', tagline: TAGLINES[0] },
        { scene: null, person: 'b', prompt: 'B', tagline: TAGLINES[1] },
        { scene: 'c', prompt: 'C', tagline: TAGLINES[2] }
      ]
    })
    const out = parsePromptResponse(raw)
    expect(out[0]).toEqual({ scene: '', person: '', prompt: 'A', tagline: TAGLINES[0] })
    expect(out[1].person).toBe('b')
    expect(out[1].scene).toBe('')
  })

  it('rejects invalid JSON with a readable Chinese error', () => {
    expect(() => parsePromptResponse('not json at all')).toThrow(/^提示词生成结果格式无效：/)
  })

  it('rejects 2 or 4 prompts', () => {
    expect(() =>
      parsePromptResponse(JSON.stringify({ prompts: valid.prompts.slice(0, 2) }))
    ).toThrow(/^提示词生成结果格式无效：/)
    expect(() =>
      parsePromptResponse(
        JSON.stringify({
          prompts: [
            ...valid.prompts,
            { scene: 'x', person: 'y', prompt: 'z', tagline: TAGLINES[0] }
          ]
        })
      )
    ).toThrow(/^提示词生成结果格式无效：/)
  })

  it('rejects blank prompts', () => {
    const bad = JSON.parse(JSON.stringify(valid))
    bad.prompts[1].prompt = '   '
    expect(() => parsePromptResponse(JSON.stringify(bad))).toThrow(/^提示词生成结果格式无效：/)
  })

  it('rejects over-long prompts (> 4000 chars)', () => {
    const bad = JSON.parse(JSON.stringify(valid))
    bad.prompts[0].prompt = 'a'.repeat(4001)
    expect(() => parsePromptResponse(JSON.stringify(bad))).toThrow(/^提示词生成结果格式无效：/)
    const ok = JSON.parse(JSON.stringify(valid))
    ok.prompts[0].prompt = 'a'.repeat(4000)
    expect(parsePromptResponse(JSON.stringify(ok))[0].prompt).toHaveLength(4000)
  })

  it('rejects non-object payloads', () => {
    expect(() => parsePromptResponse('[]')).toThrow(/提示词生成结果格式无效/)
    expect(() => parsePromptResponse('"text"')).toThrow(/提示词生成结果格式无效/)
  })

  it('requires a non-empty two-line tagline of 8-12 chars per line on every prompt', () => {
    const withTagline = (tagline: unknown): string => {
      const copy = JSON.parse(JSON.stringify(valid))
      copy.prompts[1].tagline = tagline
      return JSON.stringify(copy)
    }
    // 缺少 tagline 或为空白
    expect(() => parsePromptResponse(withTagline(undefined))).toThrow(/^提示词生成结果格式无效：/)
    expect(() => parsePromptResponse(withTagline('   '))).toThrow(/^提示词生成结果格式无效：/)
    // 只有一行且字数不足 16
    expect(() => parsePromptResponse(withTagline('这款沙发坐着太舒服'))).toThrow(
      /^提示词生成结果格式无效：/
    )
    // 第一行只有 7 个字
    expect(() => parsePromptResponse(withTagline('这款沙发太舒服\n春夏秋冬东南西北'))).toThrow(
      /^提示词生成结果格式无效：/
    )
    // 第一行 13 个字
    expect(() =>
      parsePromptResponse(withTagline('一二三四五六七八九十十一二\n春夏秋冬东南西北'))
    ).toThrow(/^提示词生成结果格式无效：/)
    // 三行
    expect(() =>
      parsePromptResponse(withTagline('第一行八个字呀呀\n第二行八个字呀呀\n第三行'))
    ).toThrow(/^提示词生成结果格式无效：/)
    const err = (() => {
      try {
        parsePromptResponse(withTagline('太短了'))
      } catch (e) {
        return e as Error
      }
      return null
    })()
    expect(err?.message).toContain('推荐语')
  })

  it('normalizes CRLF, blank lines and single-line taglines into two balanced lines', () => {
    const withTagline = (tagline: string): string => {
      const copy = JSON.parse(JSON.stringify(valid))
      copy.prompts[0].tagline = tagline
      return JSON.stringify(copy)
    }
    expect(
      parsePromptResponse(withTagline('  原木风客厅实拍图\r\n\r\n这款沙发坐着太舒服  '))[0].tagline
    ).toBe(TAGLINES[0])
    // 24 字上限：12 + 12
    expect(
      parsePromptResponse(withTagline('春夏秋冬东南西北上下左右\n春夏秋冬东南西北上下左右'))[0]
        .tagline
    ).toBe('春夏秋冬东南西北上下左右\n春夏秋冬东南西北上下左右')
    // 单行 17 字：在中间附近拆成 9 + 8
    const single = parsePromptResponse(withTagline('原木风客厅实拍图这款沙发坐着太舒服'))[0].tagline
    expect(single).toBe('原木风客厅实拍图这\n款沙发坐着太舒服')
    expect(taglineStats(single).valid).toBe(true)
  })
})

describe('tagline rules', () => {
  it('counts non-whitespace characters and splits lines ignoring blank lines', () => {
    expect(taglineCharCount('原木风 客厅\n实拍图')).toBe(8)
    expect(splitTaglineLines('第一行\r\n\r\n第二行\n')).toEqual(['第一行', '第二行'])
    expect(splitTaglineLines('   ')).toEqual([])
  })

  it('accepts exactly two lines of 8-12 chars each (16-24 in total)', () => {
    const min = taglineStats('第一行八个字呀呀\n第二行八个字呀呀')
    expect(min).toMatchObject({
      lines: ['第一行八个字呀呀', '第二行八个字呀呀'],
      total: 16,
      valid: true
    })
    const max = taglineStats('春夏秋冬东南西北上下左右\n春夏秋冬东南西北上下左右')
    expect(max).toMatchObject({ lineCounts: [12, 12], total: 24, valid: true })
    // 标点也计为一个字
    const punct = taglineStats('真的好用，强烈推荐！\n春夏秋冬东南西北')
    expect(punct).toMatchObject({ lineCounts: [10, 8], total: 18, valid: true })
  })

  it('rejects empty, single-line, three-line, and out-of-range lines', () => {
    expect(taglineStats('')).toMatchObject({ lines: [], total: 0, valid: false })
    expect(taglineStats('春夏秋冬东南西北上下左右').valid).toBe(false)
    expect(taglineStats('第一行八个字呀呀\n第二行八个字呀呀\n第三行').valid).toBe(false)
    expect(taglineStats('一二三四五六七\n春夏秋冬东南西北').valid).toBe(false)
    expect(taglineStats('一二三四五六七八九十十一二\n春夏秋冬东南西北').valid).toBe(false)
  })

  it('normalizeTagline returns null when the input cannot be made valid', () => {
    expect(normalizeTagline('')).toBeNull()
    expect(normalizeTagline('这款沙发坐着太舒服')).toBeNull()
    expect(normalizeTagline('a\nb\nc')).toBeNull()
    expect(normalizeTagline('一二三四五六七八九十十一二\n春夏秋冬东南西北')).toBeNull()
  })
})

describe('default text mask', () => {
  it('provides a valid default text mask inside the template bounds as a fresh copy', () => {
    const a = createDefaultTextMask()
    const b = createDefaultTextMask()
    expect(isValidMask(a)).toBe(true)
    expect(DEFAULT_TEXT_MASK).toEqual({ x: 0.06, y: 0.8, width: 0.88, height: 0.16, radius: 0.25 })
    expect(a).toEqual(DEFAULT_TEXT_MASK)
    expect(a).not.toBe(b)
    expect(a).not.toBe(DEFAULT_TEXT_MASK)
  })
})

describe('tile selection rules', () => {
  it('appends unselected tile and removes selected tile', () => {
    expect(nextTileSelection([], 2)).toEqual({ selected: [2] })
    expect(nextTileSelection([2], 2)).toEqual({ selected: [] })
    expect(nextTileSelection([0, 3], 1)).toEqual({ selected: [0, 3, 1] })
  })

  it('rejects a 4th selection with the limit error and keeps original order', () => {
    const res = nextTileSelection([2, 0, 1], 3)
    expect(res.selected).toEqual([2, 0, 1])
    expect(res.error).toBe(SELECTION_LIMIT_ERROR)
  })

  it('does not mutate the input array', () => {
    const input = [0, 1]
    nextTileSelection(input, 2)
    expect(input).toEqual([0, 1])
  })

  it('moves a selected tile to another slot position', () => {
    expect(moveSelectedTile([0, 1, 2], 2, 0)).toEqual([2, 0, 1])
    expect(moveSelectedTile([0, 1, 2], 0, 2)).toEqual([1, 2, 0])
    expect(moveSelectedTile([0, 1, 2], 1, 1)).toEqual([0, 1, 2])
    // 越界返回副本
    const input = [0, 1, 2]
    expect(moveSelectedTile(input, 5, 0)).toEqual([0, 1, 2])
    expect(moveSelectedTile(input, 0, 9)).toEqual([0, 1, 2])
  })
})

describe('isValidMask', () => {
  it('accepts valid normalized masks and rejects out-of-range ones', () => {
    expect(isValidMask({ x: 0.1, y: 0.2, width: 0.3, height: 0.4, radius: 0.1 })).toBe(true)
    expect(isValidMask({ x: 0, y: 0, width: 1, height: 1, radius: 0 })).toBe(true)
    expect(isValidMask({ x: -0.01, y: 0, width: 0.3, height: 0.4, radius: 0.1 })).toBe(false)
    expect(isValidMask({ x: 0.8, y: 0, width: 0.3, height: 0.4, radius: 0.1 })).toBe(false)
    expect(isValidMask({ x: 0, y: 0, width: 0, height: 0.4, radius: 0.1 })).toBe(false)
    expect(isValidMask({ x: 0, y: 0, width: 0.3, height: 0.4, radius: 0.6 })).toBe(false)
    expect(isValidMask({ x: Number.NaN, y: 0, width: 0.3, height: 0.4, radius: 0.1 })).toBe(false)
  })
})

describe('canOpenCompositor', () => {
  it('rejects default state', () => {
    const res = canOpenCompositor(createDefaultProjectState('x', 'y'))
    expect(res.ok).toBe(false)
    expect(res.reason).toBeTruthy()
  })

  it('rejects when a template mask is not configured, a group is not ready, or selection is not 3', () => {
    let s = makeReadyState()
    expect(canOpenCompositor(s)).toEqual({ ok: true })

    s = makeReadyState()
    s.templates[1] = { ...s.templates[1], masksConfigured: false }
    expect(canOpenCompositor(s).ok).toBe(false)

    s = makeReadyState()
    s.templates[2] = { ...s.templates[2], masks: s.templates[2].masks.slice(0, 2) }
    expect(canOpenCompositor(s).ok).toBe(false)

    s = makeReadyState()
    s.templates[0] = { ...s.templates[0], masks: [{ ...s.templates[0].masks[0], width: 5 }] }
    expect(canOpenCompositor(s).ok).toBe(false)

    s = makeReadyState()
    s.groups[2] = { ...s.groups[2], status: 'failed' }
    expect(canOpenCompositor(s).ok).toBe(false)

    s = makeReadyState()
    s.groups[0] = { ...s.groups[0], tiles: s.groups[0].tiles!.slice(0, 2) }
    expect(canOpenCompositor(s).ok).toBe(false)

    // 上传模式允许每组只有 3 张图片（默认选中前三张）
    s = makeReadyState()
    s.mode = 'upload'
    s.groups[0] = {
      ...s.groups[0],
      result: undefined,
      tiles: s.groups[0].tiles!.slice(0, 3),
      selected: [0, 1, 2]
    }
    expect(canOpenCompositor(s)).toEqual({ ok: true })

    s = makeReadyState()
    s.groups[1] = { ...s.groups[1], selected: [0, 1] }
    expect(canOpenCompositor(s).ok).toBe(false)
  })
})

describe('invalidateGif & markInterruptedTasks', () => {
  it('invalidateGif marks stale while keeping the existing file', () => {
    const s = makeReadyState()
    s.gif = {
      ...s.gif,
      status: 'ready',
      file: asset('gif', 'exports/a.gif'),
      width: 100,
      height: 100,
      bytes: 10
    }
    const next = invalidateGif(s)
    expect(next.gif.stale).toBe(true)
    expect(next.gif.file).toEqual(asset('gif', 'exports/a.gif'))
    expect(next).not.toBe(s)
    // 没有 GIF 文件时不标记过期
    const noFile = invalidateGif(makeReadyState())
    expect(noFile.gif.stale).toBe(false)
  })

  it('markInterruptedTasks turns generating/splitting groups into interrupted and keeps old data', () => {
    const s = makeReadyState()
    s.groups[0] = { ...s.groups[0], status: 'generating', taskId: 't0', error: 'old' }
    s.groups[1] = { ...s.groups[1], status: 'splitting' }
    s.groups[2] = { ...s.groups[2], status: 'idle' }
    s.gif = { ...s.gif, status: 'encoding' }
    const next = markInterruptedTasks(s)
    expect(next.groups[0].status).toBe('interrupted')
    expect(next.groups[1].status).toBe('interrupted')
    expect(next.groups[2].status).toBe('idle')
    // 旧数据保留
    expect(next.groups[0].tiles).toHaveLength(4)
    expect(next.groups[0].selected).toEqual([0, 1, 2])
    expect(next.groups[0].result?.id).toBe('r0')
    expect(next.groups[0].transforms).toEqual(s.groups[0].transforms)
    expect(next.gif.status).toBe('failed')
    expect(next.gif.error).toBe('GIF 编码被中断，请重新合成')
    // 原状态不被修改
    expect(s.groups[0].status).toBe('generating')
    expect(s.gif.status).toBe('encoding')
  })
})

const VALID_TAGLINE = '原木风客厅实拍图\n这款沙发坐着太舒服'

describe('gif history & clear round', () => {
  function stateWithRound(): ProjectState {
    const s = makeReadyState()
    s.productRefs = [{ ...asset('ref1', 'assets/ref1.png'), order: 1 }]
    s.prompts = [
      { id: 'pr0', index: 0, scene: 'a', person: 'b', text: 't1', tagline: VALID_TAGLINE },
      {
        id: 'pr1',
        index: 1,
        scene: 'a',
        person: 'b',
        text: 't2',
        tagline: '第一行八个字呀呀\n第二行八个字呀呀'
      },
      { id: 'pr2', index: 2, scene: 'a', person: 'b', text: 't3', tagline: '' }
    ]
    s.settings = {
      textProviderId: 'text-1',
      imageProviderId: 'img-1',
      extraInstruction: '突出面料'
    }
    s.templates[0] = { ...s.templates[0], libraryEntryId: 'lib-0' }
    s.gif = {
      status: 'ready',
      file: asset('gif-1', 'exports/a.gif'),
      width: 100,
      height: 100,
      bytes: 10,
      frameDurationMs: 1000,
      outputLongEdge: 1080,
      stale: false
    }
    return s
  }

  it('default state has empty gifHistory and normalize keeps valid entries', () => {
    const s = createDefaultProjectState('x', 'y', '2026-01-01T00:00:00.000Z')
    expect(s.gifHistory).toEqual([])
    expect(normalizeProjectState({ ...makeReadyState(), gifHistory: 'oops' }).gifHistory).toEqual(
      []
    )

    const entry = {
      id: 'h1',
      label: '白色 L 码',
      savedAt: '2026-02-01T00:00:00.000Z',
      file: asset('gif-1', 'exports/a.gif'),
      width: 480,
      height: 640,
      frameDurationMs: 1000 as const,
      outputLongEdge: 1080 as const
    }
    const normalized = normalizeProjectState({
      ...makeReadyState(),
      gifHistory: [entry, { id: 'bad' }, null, { file: asset('gif-2', 'exports/b.gif') }]
    })
    expect(normalized.gifHistory).toHaveLength(2)
    expect(normalized.gifHistory[0]).toEqual(entry)
    expect(normalized.gifHistory[1]).toMatchObject({
      file: asset('gif-2', 'exports/b.gif'),
      label: '',
      width: 100,
      height: 100,
      frameDurationMs: 2000,
      outputLongEdge: 1600
    })
    expect(normalized.gifHistory[1].id).toBeTruthy()
  })

  it('recordGifHistory prepends a new entry, then updates the same gif in place on re-save', () => {
    const s = stateWithRound()
    const first = recordGifHistory([], s.gif, '  白色 L 码  ', '2026-02-01T00:00:00.000Z', 'h1')
    expect(first).toHaveLength(1)
    expect(first[0]).toEqual({
      id: 'h1',
      label: '白色 L 码',
      savedAt: '2026-02-01T00:00:00.000Z',
      file: s.gif.file,
      width: 100,
      height: 100,
      frameDurationMs: 1000,
      outputLongEdge: 1080
    })

    const updated = recordGifHistory(first, s.gif, '白色 XL', '2026-02-02T00:00:00.000Z', 'h2')
    expect(updated).toHaveLength(1)
    expect(updated[0]).toMatchObject({
      id: 'h1',
      label: '白色 XL',
      savedAt: '2026-02-01T00:00:00.000Z'
    })

    const secondGif = { ...s.gif, file: asset('gif-2', 'exports/b.gif') }
    const withTwo = recordGifHistory(updated, secondGif, '黑色 M', '2026-02-03T00:00:00.000Z', 'h3')
    expect(withTwo.map((h) => h.id)).toEqual(['h3', 'h1'])
    expect(withTwo[0].label).toBe('黑色 M')

    const none = recordGifHistory(
      withTwo,
      { ...s.gif, file: undefined },
      'x',
      '2026-02-04T00:00:00.000Z',
      'h4'
    )
    expect(none).toBe(withTwo)
  })

  it('clearRoundState clears the round but keeps templates, provider settings, gif preferences and history', () => {
    const s = stateWithRound()
    s.gifHistory = recordGifHistory([], s.gif, '白色 L 码', '2026-02-01T00:00:00.000Z', 'h1')
    const cleared = clearRoundState(s, '2026-03-01T00:00:00.000Z')

    expect(cleared.productRefs).toEqual([])
    expect(cleared.prompts).toEqual([])
    expect(cleared.promptRun).toEqual({ status: 'idle' })
    for (const g of cleared.groups) {
      expect(g.status).toBe('idle')
      expect(g.selected).toEqual([])
      expect(g.tiles).toBeUndefined()
      expect(g.result).toBeUndefined()
      expect(g.taskId).toBeUndefined()
      expect(g.error).toBeUndefined()
      expect(g.transforms).toEqual([
        { offsetX: 0, offsetY: 0, scale: 1 },
        { offsetX: 0, offsetY: 0, scale: 1 },
        { offsetX: 0, offsetY: 0, scale: 1 }
      ])
    }
    expect(cleared.gif).toEqual({
      status: 'idle',
      frameDurationMs: 1000,
      outputLongEdge: 1080,
      stale: false
    })
    expect(cleared.settings).toEqual({ textProviderId: 'text-1', imageProviderId: 'img-1' })
    expect(cleared.templates).toEqual(s.templates)
    // 推荐语随提示词属于本轮商品内容，清空后一并清除；模板上的文字蒙版保留
    expect(s.prompts[0].tagline).toBe(VALID_TAGLINE)
    expect(cleared.prompts).toEqual([])
    expect(cleared.gifHistory).toEqual(s.gifHistory)
    expect(cleared.id).toBe(s.id)
    expect(cleared.name).toBe(s.name)
    expect(cleared.createdAt).toBe(s.createdAt)
    expect(cleared.updatedAt).toBe('2026-03-01T00:00:00.000Z')
    // 原状态不被修改
    expect(s.productRefs).toHaveLength(1)
    expect(s.gif.status).toBe('ready')
  })
})

describe('parsePromptResponse single regeneration', () => {
  const valid = {
    prompts: [
      {
        scene: '客厅',
        person: '女生',
        prompt: '提示词一',
        tagline: '原木风客厅实拍图\n这款沙发坐着太舒服'
      },
      {
        scene: '卧室',
        person: '男生',
        prompt: '提示词二',
        tagline: '卧室暖光氛围感拉满\n面料柔软亲肤又耐看'
      },
      {
        scene: '阳台',
        person: '奶奶',
        prompt: '提示词三',
        tagline: '阳台晒太阳太惬意了\n配色百搭怎么摆都好看'
      }
    ]
  }

  it('accepts one or many prompts when only one is requested and returns the first', () => {
    const one = parsePromptResponse(JSON.stringify({ prompts: valid.prompts.slice(0, 1) }), 1)
    expect(one).toHaveLength(1)
    expect(one[0].prompt).toBe('提示词一')
    const many = parsePromptResponse(JSON.stringify(valid), 1)
    expect(many).toHaveLength(1)
    expect(many[0].prompt).toBe('提示词一')
  })

  it('keeps promptRun.index through normalization and drops invalid values', () => {
    const state = createDefaultProjectState('p', 'p1')
    const withIndex = normalizeProjectState({
      ...state,
      promptRun: { status: 'generating', index: 1 }
    })
    expect(withIndex.promptRun).toEqual({ status: 'generating', index: 1 })
    const bad = normalizeProjectState({
      ...state,
      promptRun: { status: 'generating', index: 9 }
    })
    expect(bad.promptRun).toEqual({ status: 'generating' })
  })
})

describe('workspace mode', () => {
  it('defaults to ai mode, restores upload mode, and keeps mode after clearing a round', () => {
    const base = createDefaultProjectState('模板', 'p1', '2026-01-01T00:00:00.000Z')
    expect(base.mode).toBe('ai')
    expect(normalizeProjectState({ ...base, mode: 'upload' }).mode).toBe('upload')
    expect(normalizeProjectState({ ...base, mode: 'weird' }).mode).toBe('ai')
    expect(clearRoundState({ ...base, mode: 'upload' }).mode).toBe('upload')
  })
})

describe('upload mode group tagline', () => {
  it('stores and normalizes per-group tagline, and effectiveTagline switches by mode', () => {
    const base = createDefaultProjectState('模板', 'p1')
    base.prompts = [0, 1, 2].map((i) => ({
      id: `pr${i}`,
      index: i as 0 | 1 | 2,
      scene: '',
      person: '',
      text: '',
      tagline: `AI 推荐语 ${i + 1}\n第二行八个字呀呀`
    }))
    base.groups[1].tagline = '上传推荐语第一行\n上传推荐语第二行'
    expect(effectiveTagline(base, 1)).toBe('AI 推荐语 2\n第二行八个字呀呀')
    const upload = normalizeProjectState({ ...base, mode: 'upload' })
    expect(upload.groups[1].tagline).toBe('上传推荐语第一行\n上传推荐语第二行')
    expect(effectiveTagline(upload, 1)).toBe('上传推荐语第一行\n上传推荐语第二行')
    expect(effectiveTagline(upload, 0)).toBe('')
  })
})
