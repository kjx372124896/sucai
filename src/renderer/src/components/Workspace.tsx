import { useCallback, useEffect, useRef, useState } from 'react'
import {
  effectiveTagline,
  invalidateGif,
  type ProjectState,
  type PromptDraft,
  type TemplateMask
} from '@shared/contracts'
import { useWorkspaceController, type ActionResult } from '../hooks/use-workspace-controller'
import { getBridge, ipcErrorMessage } from '../lib/bridge'
import {
  advanceStep,
  initialWorkspaceStep,
  stepSnapshot,
  type StepSnapshot,
  type WorkspaceStep
} from '../lib/workspace-steps'
import { getProjectStore, useProjectStore } from '../stores/project-store'
import { TopBar } from './TopBar'
import { GifMergeStep } from './workspace/GifMergeStep'
import { GroupsPanel } from './workspace/GroupsPanel'
import { HistoryPanel } from './workspace/HistoryPanel'
import { LeftPanel } from './workspace/LeftPanel'
import { MaskEditor } from './workspace/MaskEditor'
import { PromptPanel } from './workspace/PromptPanel'
import { StepNav } from './workspace/StepNav'
import { toast } from './ui/Toast'

/** 主工作区：顶部栏 + 左栏素材（320px，始终可见）+ 右栏步骤导航与当前步骤内容。 */
export function Workspace({ onOpenSettings }: { onOpenSettings: () => void }): React.JSX.Element {
  const project = useProjectStore((s) => s.currentProject)
  const [maskEditorIndex, setMaskEditorIndex] = useState<0 | 1 | 2 | null>(null)
  const [selectionError, setSelectionError] = useState<string>()
  const [gifProgress, setGifProgress] = useState<number | null>(null)
  const [step, setStep] = useState<WorkspaceStep>(1)
  const scrollRef = useRef<HTMLElement>(null)
  const initialisedFor = useRef<string | null>(null)
  const prevSnapshot = useRef<StepSnapshot | null>(null)
  const controller = useWorkspaceController({
    onGifProgress: (p) => setGifProgress(p ? p.done / p.total : null)
  })

  const updateProject = useCallback(
    (updater: (p: ProjectState) => ProjectState, immediate = false): void => {
      getProjectStore().getState().updateState(updater, { immediate })
    },
    []
  )

  const handleSaveMasks = useCallback(
    async (index: 0 | 1 | 2, masks: TemplateMask[], textMask: TemplateMask): Promise<void> => {
      const state = getProjectStore().getState()
      const current = state.currentProject
      if (!current) return
      const slot = current.templates[index]
      if (!slot.media) return
      const cloned = masks.map((m) => ({ ...m }))
      const clonedTextMask = { ...textMask }

      // 先写入项目状态（立即落盘），保证即使模板库同步失败也不丢蒙版
      state.updateState(
        (p) => {
          const templates = [...p.templates] as ProjectState['templates']
          templates[index] = {
            ...p.templates[index],
            masks: cloned,
            masksConfigured: true,
            textMask: clonedTextMask
          }
          return invalidateGif({ ...p, templates })
        },
        { immediate: true }
      )

      try {
        const entry = await getBridge().templates.upsert({
          projectId: current.id,
          assetPath: slot.media.path,
          masks: cloned,
          textMask: clonedTextMask
        })
        getProjectStore()
          .getState()
          .updateState((p) => {
            if (p.id !== current.id) return p
            const templates = [...p.templates] as ProjectState['templates']
            templates[index] = { ...p.templates[index], libraryEntryId: entry.id }
            return { ...p, templates }
          })
        toast('success', `模板 ${index + 1} 的蒙版已保存，并同步到本机模板库`)
      } catch (err) {
        toast('warning', `蒙版已保存到项目，但同步模板库失败：${ipcErrorMessage(err)}`)
      }
      setMaskEditorIndex(null)
    },
    []
  )

  /**
   * 「应用到其他模板」：把当前模板编辑器里的 3 个图片蒙版与文字蒙版保存到当前模板，
   * 并复制到同一项目里其他已上传图片的模板（立即落盘，再逐个尽力同步模板库）。
   */
  const handleApplyMasksToOthers = useCallback(
    async (index: 0 | 1 | 2, masks: TemplateMask[], textMask: TemplateMask): Promise<void> => {
      const state = getProjectStore().getState()
      const current = state.currentProject
      if (!current) return
      const targets = current.templates
        .filter((t, i) => i === index || (i !== index && Boolean(t.media)))
        .map((t) => t.index)
      const cloned = masks.map((m) => ({ ...m }))
      const clonedTextMask = { ...textMask }

      state.updateState(
        (p) => {
          const templates = [...p.templates] as ProjectState['templates']
          for (const target of targets) {
            templates[target] = {
              ...p.templates[target],
              masks: cloned.map((m) => ({ ...m })),
              masksConfigured: true,
              textMask: { ...clonedTextMask }
            }
          }
          return invalidateGif({ ...p, templates })
        },
        { immediate: true }
      )

      let libraryError: string | undefined
      for (const target of targets) {
        const slot = current.templates[target]
        if (!slot.media) continue
        try {
          const entry = await getBridge().templates.upsert({
            projectId: current.id,
            assetPath: slot.media.path,
            masks: cloned.map((m) => ({ ...m })),
            textMask: { ...clonedTextMask }
          })
          getProjectStore()
            .getState()
            .updateState((p) => {
              if (p.id !== current.id) return p
              const templates = [...p.templates] as ProjectState['templates']
              templates[target] = { ...p.templates[target], libraryEntryId: entry.id }
              return { ...p, templates }
            })
        } catch (err) {
          libraryError ??= ipcErrorMessage(err)
        }
      }
      const labels = targets.map((t) => t + 1).join('、')
      if (libraryError) {
        toast(
          'warning',
          `蒙版已应用到模板 ${labels} 并保存到项目，但同步模板库失败：${libraryError}`
        )
      } else {
        toast('success', `蒙版已应用到模板 ${labels}，并同步到本机模板库`)
      }
      setMaskEditorIndex(null)
    },
    []
  )

  // 打开模板时进入首个未完成的步骤；每次状态变化后判断是否完成了一步并自动前进
  useEffect(() => {
    if (!project) return
    if (initialisedFor.current !== project.id) {
      initialisedFor.current = project.id
      prevSnapshot.current = stepSnapshot(project)
      setStep(initialWorkspaceStep(project))
      return
    }
    const prev = prevSnapshot.current
    const snap = stepSnapshot(project)
    prevSnapshot.current = snap
    if (!prev) return
    if (prev.gifStatus === 'encoding' && project.gif.status === 'ready' && project.gif.file) {
      toast('success', 'GIF 已合成，并自动保存到历史记录')
    }
    const target = advanceStep(prev, project, step)
    if (target !== step) setStep(target)
  }, [project, step])

  // 切换步骤时回到内容顶部
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [step])

  // 上传模式没有提示词步骤：停留在第 1 步时自动进入上传并选图
  useEffect(() => {
    if (project?.mode === 'upload' && step === 1) setStep(2)
  }, [project?.mode, step])

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--wb-text-muted)]">
        正在打开模板…
      </div>
    )
  }

  const editingTemplate = maskEditorIndex !== null ? project.templates[maskEditorIndex] : null
  const gifBusy = project.gif.status === 'encoding'
  const roundBusy =
    project.promptRun.status === 'generating' ||
    project.groups.some((g) => g.status === 'generating' || g.status === 'splitting')

  const handlePromptChange = (
    index: number,
    patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text' | 'tagline'>>
  ): void => controller.updatePrompt(index, patch)

  const handleToggleTile = (groupIndex: 0 | 1 | 2, tileIndex: number): void => {
    const res = controller.toggleTile(groupIndex, tileIndex)
    if (!res.ok && res.error) {
      setSelectionError(res.error)
      toast('warning', res.error)
    } else {
      setSelectionError(undefined)
    }
  }

  const handleGenerateImages = async (): Promise<void> => {
    setSelectionError(undefined)
    const res = await controller.generateImages()
    if (res.error) toast('warning', res.error)
  }

  const handleRetryGroup = async (index: 0 | 1 | 2): Promise<void> => {
    const res = await controller.retryGroup(index)
    if (res.error) toast('warning', res.error)
  }

  const handleClearRound = (): ActionResult => {
    const res = controller.clearRound()
    if (!res.error) {
      setSelectionError(undefined)
      setGifProgress(null)
      setStep(getProjectStore().getState().currentProject?.mode === 'upload' ? 2 : 1)
    }
    return res
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--wb-bg)]">
      <TopBar onOpenSettings={onOpenSettings} />
      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="素材区"
          className="w-[320px] shrink-0 overflow-y-auto border-r border-[var(--wb-border)] bg-[var(--wb-surface)]"
        >
          <LeftPanel onOpenMaskEditor={(i) => setMaskEditorIndex(i)} />
        </aside>
        <section
          ref={scrollRef}
          aria-label="工作流"
          className="min-w-0 flex-1 overflow-y-auto"
          data-testid="workflow"
        >
          <div className="sticky top-0 z-10 border-b border-[var(--wb-border)] bg-[var(--wb-bg)]/95 backdrop-blur">
            <div className="mx-auto max-w-[1080px] px-5 py-2.5">
              <StepNav state={project} step={step} onSelect={(s) => setStep(s)} />
            </div>
          </div>
          <div className="mx-auto flex max-w-[1080px] flex-col gap-6 p-5">
            {step === 1 && (
              <PromptPanel
                state={project}
                onTextProviderChange={(id) =>
                  updateProject((p) => ({
                    ...p,
                    settings: { ...p.settings, textProviderId: id || undefined }
                  }))
                }
                onImageProviderChange={(id) =>
                  updateProject((p) => ({
                    ...p,
                    settings: { ...p.settings, imageProviderId: id || undefined }
                  }))
                }
                onExtraInstructionChange={(value) =>
                  updateProject((p) => ({
                    ...p,
                    settings: { ...p.settings, extraInstruction: value }
                  }))
                }
                onGeneratePrompts={() => void controller.generatePrompts()}
                onRegeneratePrompt={(i) => void controller.regeneratePrompt(i)}
                onCancelPrompts={() => void controller.cancelPrompts()}
                onPromptChange={handlePromptChange}
              />
            )}

            {step === 2 && (
              <GroupsPanel
                state={project}
                selectionError={selectionError}
                onGenerateImages={() => void handleGenerateImages()}
                onCancelImages={() => void controller.cancelImages()}
                onRetryGroup={(i) => void handleRetryGroup(i)}
                onSetGroupImages={(i, assets) => controller.setGroupImages(i, assets)}
                onGroupTaglineChange={(i, value) => controller.updateGroupTagline(i, value)}
                onRetrySplit={(i) => void controller.retrySplit(i)}
                onToggleTile={handleToggleTile}
                onMoveTile={(g, from, to) => {
                  controller.moveTile(g, from, to)
                  setSelectionError(undefined)
                }}
              />
            )}

            {step === 3 && (
              <GifMergeStep
                state={project}
                gifBusy={gifBusy}
                gifProgress={gifProgress}
                roundBusy={roundBusy}
                onTransformChange={(g, s, t) => controller.updateSlotTransform(g, s, t)}
                onSetFrameDuration={(ms) => controller.setGifFrameDuration(ms)}
                onEncode={() => void controller.encodeGif()}
                onCancel={() => void controller.cancelGif()}
                onClearRound={handleClearRound}
                onOpenMaskEditor={(i) => setMaskEditorIndex(i)}
              />
            )}

            {step === 4 && (
              <HistoryPanel
                state={project}
                onDeleteHistory={(id) => controller.deleteGifHistoryEntry(id)}
              />
            )}
          </div>
        </section>
      </div>

      {editingTemplate && editingTemplate.media && maskEditorIndex !== null && (
        <MaskEditor
          key={`${maskEditorIndex}-${editingTemplate.media.id}`}
          projectId={project.id}
          template={editingTemplate}
          tagline={effectiveTagline(project, maskEditorIndex)}
          otherTemplateIndexes={project.templates
            .filter((t, i) => i !== maskEditorIndex && Boolean(t.media))
            .map((t) => t.index)}
          onSave={(masks, textMask) => handleSaveMasks(maskEditorIndex, masks, textMask)}
          onApplyToOthers={(masks, textMask) =>
            handleApplyMasksToOthers(maskEditorIndex, masks, textMask)
          }
          onCancel={() => setMaskEditorIndex(null)}
        />
      )}
    </div>
  )
}
