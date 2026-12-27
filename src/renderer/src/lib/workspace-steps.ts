import type { GifState, ProjectState, PromptRunState } from '@shared/contracts'

/** 操作页的四个步骤：1 生成提示词 → 2 生成并选图 → 3 GIF 合并 → 4 历史记录 */
export type WorkspaceStep = 1 | 2 | 3 | 4

export function promptsReady(project: ProjectState): boolean {
  return project.prompts.length === 3 && project.prompts.every((p) => p.text.trim().length > 0)
}

export function allGroupsDone(project: ProjectState): boolean {
  return project.groups.every(
    (g) => g.status === 'ready' && g.selected.length === 3 && (g.tiles?.length ?? 0) > 0
  )
}

/** GIF 已合成且相对当前内容未过期。 */
export function gifFresh(project: ProjectState): boolean {
  return Boolean(project.gif.file) && project.gif.status === 'ready' && !project.gif.stale
}

export function isStepDone(step: WorkspaceStep, project: ProjectState): boolean {
  switch (step) {
    case 1:
      return promptsReady(project)
    case 2:
      return allGroupsDone(project)
    case 3:
      return gifFresh(project)
    case 4:
      return project.gifHistory.length > 0
  }
}

/** 打开模板时进入的步骤：第一个未完成的步骤；GIF 已合成且未过期时直接进入历史记录（可保存/查看）。 */
export function initialWorkspaceStep(project: ProjectState): WorkspaceStep {
  if (!promptsReady(project)) return 1
  if (!allGroupsDone(project)) return 2
  return gifFresh(project) ? 4 : 3
}

export type StepSnapshot = {
  promptStatus: PromptRunState['status']
  groupsDone: boolean
  gifStatus: GifState['status']
}

export function stepSnapshot(project: ProjectState): StepSnapshot {
  return {
    promptStatus: project.promptRun.status,
    groupsDone: allGroupsDone(project),
    gifStatus: project.gif.status
  }
}

/**
 * 根据变化前的快照与当前项目状态计算自动跳转后的步骤：
 * 提示词生成成功 → 2；三组全部就绪且各选满 3 张 → 3；GIF 编码成功且未过期 → 4。
 * 只向前跳转：当前步骤已经更靠后（用户手动前进过）时保持不变。
 */
export function advanceStep(
  prev: StepSnapshot,
  project: ProjectState,
  current: WorkspaceStep
): WorkspaceStep {
  const next = stepSnapshot(project)
  let target = current
  if (
    prev.promptStatus === 'generating' &&
    next.promptStatus === 'idle' &&
    promptsReady(project) &&
    target < 2
  ) {
    target = 2
  }
  if (!prev.groupsDone && next.groupsDone && target < 3) target = 3
  if (
    prev.gifStatus === 'encoding' &&
    next.gifStatus === 'ready' &&
    gifFresh(project) &&
    target < 4
  ) {
    target = 4
  }
  return target
}
