import { describe, expect, it } from 'vitest'
import { createDefaultProjectState, type MediaAsset, type ProjectState } from '@shared/contracts'
import {
  advanceStep,
  allGroupsDone,
  gifFresh,
  initialWorkspaceStep,
  isStepDone,
  promptsReady,
  stepSnapshot
} from './workspace-steps'

function asset(id: string, path = `assets/${id}.png`): MediaAsset {
  return { id, path, name: `${id}.png`, mimeType: 'image/png', width: 100, height: 100, bytes: 10 }
}

function base(): ProjectState {
  return createDefaultProjectState('模板', 'p1', '2026-01-01T00:00:00.000Z')
}

function withPrompts(s: ProjectState): ProjectState {
  s.prompts = [0, 1, 2].map((i) => ({
    id: `pr${i}`,
    index: i as 0 | 1 | 2,
    scene: '场景',
    person: '人物',
    text: `提示词 ${i + 1}`,
    tagline: '第一行八个字呀呀\n第二行八个字呀呀'
  }))
  return s
}

function withGroups(s: ProjectState): ProjectState {
  s.groups = s.groups.map((g, i) => ({
    ...g,
    status: 'ready' as const,
    result: asset(`r-${i}`),
    tiles: [0, 1, 2, 3].map((n) => ({ index: n as 0 | 1 | 2 | 3, media: asset(`r-${i}-${n}`) })),
    selected: [0, 1, 2]
  })) as ProjectState['groups']
  return s
}

function withGif(
  s: ProjectState,
  opts: { stale?: boolean; status?: ProjectState['gif']['status'] } = {}
): ProjectState {
  s.gif = {
    ...s.gif,
    status: opts.status ?? 'ready',
    file: asset('gif', 'exports/a.gif'),
    width: 100,
    height: 50,
    bytes: 3,
    stale: opts.stale === true
  }
  return s
}

describe('workspace steps: completion checks', () => {
  it('promptsReady requires exactly 3 non-blank prompts', () => {
    expect(promptsReady(base())).toBe(false)
    const s = withPrompts(base())
    expect(promptsReady(s)).toBe(true)
    s.prompts = s.prompts.slice(0, 2)
    expect(promptsReady(s)).toBe(false)
    const blank = withPrompts(base())
    blank.prompts[1] = { ...blank.prompts[1], text: '   ' }
    expect(promptsReady(blank)).toBe(false)
  })

  it('allGroupsDone requires every group ready with tiles and exactly 3 selected', () => {
    expect(allGroupsDone(base())).toBe(false)
    const s = withGroups(base())
    expect(allGroupsDone(s)).toBe(true)
    const twoSelected = withGroups(base())
    twoSelected.groups[2] = { ...twoSelected.groups[2], selected: [0, 1] }
    expect(allGroupsDone(twoSelected)).toBe(false)
    const noTiles = withGroups(base())
    noTiles.groups[1] = { ...noTiles.groups[1], tiles: undefined }
    expect(allGroupsDone(noTiles)).toBe(false)
    const failed = withGroups(base())
    failed.groups[0] = { ...failed.groups[0], status: 'failed' }
    expect(allGroupsDone(failed)).toBe(false)
  })

  it('gifFresh is true only when a ready, non-stale gif file exists', () => {
    expect(gifFresh(base())).toBe(false)
    expect(gifFresh(withGif(base(), { status: 'idle' }))).toBe(false)
    expect(gifFresh(withGif(base(), { stale: true }))).toBe(false)
    expect(gifFresh(withGif(base()))).toBe(true)
  })

  it('isStepDone reports each step from project state', () => {
    const s = withGif(withGroups(withPrompts(base())))
    expect([1, 2, 3].map((n) => isStepDone(n as 1 | 2 | 3, s))).toEqual([true, true, true])
    expect(isStepDone(4, s)).toBe(false)
    s.gifHistory = [
      {
        id: 'h1',
        label: '',
        savedAt: '',
        file: s.gif.file!,
        width: 100,
        height: 50,
        frameDurationMs: 1000,
        outputLongEdge: 1080
      }
    ]
    expect(isStepDone(4, s)).toBe(true)
    expect([1, 2, 3].map((n) => isStepDone(n as 1 | 2 | 3, base()))).toEqual([false, false, false])
  })
})

describe('workspace steps: initial step', () => {
  it('opens on the first incomplete step and never jumps straight to history', () => {
    expect(initialWorkspaceStep(base())).toBe(1)
    expect(initialWorkspaceStep(withPrompts(base()))).toBe(2)
    expect(initialWorkspaceStep(withGroups(withPrompts(base())))).toBe(3)
    // GIF 已合成也停在「GIF 合并」，历史记录需要用户自己点进去
    expect(initialWorkspaceStep(withGif(withGroups(withPrompts(base()))))).toBe(3)
    expect(initialWorkspaceStep(withGif(withGroups(withPrompts(base())), { stale: true }))).toBe(3)
  })
})

describe('workspace steps: auto advance', () => {
  it('advances 1 → 2 when prompt generation succeeds, but not when cancelled/failed', () => {
    const running = withPrompts(base())
    running.promptRun = { status: 'generating' }
    const prev = stepSnapshot(running)

    const done = withPrompts(base())
    done.promptRun = { status: 'idle' }
    expect(advanceStep(prev, done, 1)).toBe(2)
    // 已经手动走到更后面的步骤时不回退
    expect(advanceStep(prev, done, 3)).toBe(3)

    const failed = withPrompts(base())
    failed.promptRun = { status: 'failed', error: '已取消' }
    expect(advanceStep(prev, failed, 1)).toBe(1)
  })

  it('advances 2 → 3 when all groups become ready with 3 selected each', () => {
    const prev = stepSnapshot(withPrompts(base()))
    const done = withGroups(withPrompts(base()))
    expect(advanceStep(prev, done, 2)).toBe(3)
    expect(advanceStep(prev, done, 1)).toBe(3)
    expect(advanceStep(prev, done, 4)).toBe(4)
    // 选图变化但早已完成：不触发跳转
    const toggled = withGroups(withPrompts(base()))
    toggled.groups[0] = { ...toggled.groups[0], selected: [1, 2, 3] }
    expect(advanceStep(stepSnapshot(done), toggled, 2)).toBe(2)
    // 仍有失败组：不跳转
    const partial = withGroups(withPrompts(base()))
    partial.groups[1] = { ...partial.groups[1], status: 'failed' }
    expect(advanceStep(prev, partial, 2)).toBe(2)
  })

  it('does not jump to history when gif encoding finishes', () => {
    const before = withGif(withGroups(withPrompts(base())), { status: 'encoding', stale: false })
    const prev = stepSnapshot(before)
    const done = withGif(withGroups(withPrompts(base())))
    expect(advanceStep(prev, done, 3)).toBe(3)
    const stale = withGif(withGroups(withPrompts(base())), { stale: true })
    expect(advanceStep(prev, stale, 3)).toBe(3)
    const failed = withGif(withGroups(withPrompts(base())), { status: 'failed' })
    expect(advanceStep(prev, failed, 3)).toBe(3)
  })

  it('keeps the current step when nothing completed', () => {
    const s = base()
    expect(advanceStep(stepSnapshot(s), base(), 1)).toBe(1)
    expect(advanceStep(stepSnapshot(s), withPrompts(base()), 1)).toBe(1)
  })
})

describe('workspace steps: upload mode', () => {
  it('skips the prompt step and opens on upload/select step', () => {
    const s = base()
    s.mode = 'upload'
    expect(initialWorkspaceStep(s)).toBe(2)
    expect(initialWorkspaceStep(withGroups(s))).toBe(3)
  })

  it('does not auto-advance from prompt generation in upload mode', () => {
    const running = withPrompts(base())
    running.mode = 'upload'
    running.promptRun = { status: 'generating' }
    const done = withPrompts(base())
    done.mode = 'upload'
    done.promptRun = { status: 'idle' }
    expect(advanceStep(stepSnapshot(running), done, 1)).toBe(1)
  })
})
