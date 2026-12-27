import { useCallback, useState } from 'react'
import {
  invalidateGif,
  type ProjectState,
  type PromptDraft,
  type TemplateMask
} from '@shared/contracts'
import { useWorkspaceController } from '../hooks/use-workspace-controller'
import { getBridge, ipcErrorMessage } from '../lib/bridge'
import { getProjectStore, useProjectStore } from '../stores/project-store'
import { TopBar } from './TopBar'
import { Compositor } from './workspace/Compositor'
import { GroupsPanel } from './workspace/GroupsPanel'
import { LeftPanel } from './workspace/LeftPanel'
import { MaskEditor } from './workspace/MaskEditor'
import { PromptPanel } from './workspace/PromptPanel'
import { toast } from './ui/Toast'

/** 主工作区：顶部栏 + 左栏素材（320px）+ 右栏步骤区。 */
export function Workspace({ onOpenSettings }: { onOpenSettings: () => void }): React.JSX.Element {
  const project = useProjectStore((s) => s.currentProject)
  const [maskEditorIndex, setMaskEditorIndex] = useState<0 | 1 | 2 | null>(null)
  const [selectionError, setSelectionError] = useState<string>()
  const [gifProgress, setGifProgress] = useState<number | null>(null)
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
    async (index: 0 | 1 | 2, masks: TemplateMask[]): Promise<void> => {
      const state = getProjectStore().getState()
      const current = state.currentProject
      if (!current) return
      const slot = current.templates[index]
      if (!slot.media) return
      const cloned = masks.map((m) => ({ ...m }))

      // 先写入项目状态（立即落盘），保证即使模板库同步失败也不丢蒙版
      state.updateState(
        (p) => {
          const templates = [...p.templates] as ProjectState['templates']
          templates[index] = { ...p.templates[index], masks: cloned, masksConfigured: true }
          return invalidateGif({ ...p, templates })
        },
        { immediate: true }
      )

      try {
        const entry = await getBridge().templates.upsert({
          projectId: current.id,
          assetPath: slot.media.path,
          masks: cloned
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

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--wb-text-muted)]">
        正在打开项目…
      </div>
    )
  }

  const editingTemplate = maskEditorIndex !== null ? project.templates[maskEditorIndex] : null

  const handlePromptChange = (
    index: number,
    patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text'>>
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
          aria-label="工作流"
          className="min-w-0 flex-1 overflow-y-auto"
          data-testid="workflow"
        >
          <div className="mx-auto flex max-w-[980px] flex-col gap-8 p-5">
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
              onCancelPrompts={() => void controller.cancelPrompts()}
              onPromptChange={handlePromptChange}
            />

            <GroupsPanel
              state={project}
              selectionError={selectionError}
              onGenerateImages={() => void handleGenerateImages()}
              onCancelImages={() => void controller.cancelImages()}
              onRetryGroup={(i) => void handleRetryGroup(i)}
              onRetrySplit={(i) => void controller.retrySplit(i)}
              onToggleTile={handleToggleTile}
              onMoveTile={(g, from, to) => {
                controller.moveTile(g, from, to)
                setSelectionError(undefined)
              }}
            />

            <Compositor
              state={project}
              gifBusy={project.gif.status === 'encoding'}
              gifProgress={gifProgress}
              roundBusy={
                project.promptRun.status === 'generating' ||
                project.groups.some((g) => g.status === 'generating' || g.status === 'splitting')
              }
              onTransformChange={(g, s, t) => controller.updateSlotTransform(g, s, t)}
              onSetFrameDuration={(ms) => controller.setGifFrameDuration(ms)}
              onSetOutputLongEdge={(px) => controller.setGifOutputLongEdge(px)}
              onEncodeGif={() => void controller.encodeGif()}
              onCancelGif={() => void controller.cancelGif()}
              onSaveGif={(label) => controller.saveGifToHistory(label)}
              onClearRound={() => {
                const res = controller.clearRound()
                if (!res.error) {
                  setSelectionError(undefined)
                  setGifProgress(null)
                }
                return res
              }}
              onOpenMaskEditor={(i) => setMaskEditorIndex(i)}
            />
          </div>
        </section>
      </div>

      {editingTemplate && editingTemplate.media && maskEditorIndex !== null && (
        <MaskEditor
          key={`${maskEditorIndex}-${editingTemplate.media.id}`}
          projectId={project.id}
          template={editingTemplate}
          onSave={(masks) => handleSaveMasks(maskEditorIndex, masks)}
          onCancel={() => setMaskEditorIndex(null)}
        />
      )}
    </div>
  )
}
