import { useCallback, useState } from 'react'
import { invalidateGif, type ProjectState, type TemplateMask } from '@shared/contracts'
import { getBridge, ipcErrorMessage } from '../lib/bridge'
import { getProjectStore, useProjectStore } from '../stores/project-store'
import { TopBar } from './TopBar'
import { LeftPanel } from './workspace/LeftPanel'
import { MaskEditor } from './workspace/MaskEditor'
import { toast } from './ui/Toast'

/** 主工作区：顶部栏 + 左栏素材（320px）+ 右栏步骤区。 */
export function Workspace({ onOpenSettings }: { onOpenSettings: () => void }): React.JSX.Element {
  const project = useProjectStore((s) => s.currentProject)
  const [maskEditorIndex, setMaskEditorIndex] = useState<0 | 1 | 2 | null>(null)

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

  const editingTemplate =
    project && maskEditorIndex !== null ? project.templates[maskEditorIndex] : null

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
        <section aria-label="工作流" className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[980px] flex-col gap-5 p-5">
            <div className="wb-card p-6 text-center text-xs text-[var(--wb-text-muted)]">
              在工作区完成：① 生成提示词 → ② 并发四宫格出图与选图 → ③ 模板合成与 GIF
            </div>
          </div>
        </section>
      </div>

      {project && editingTemplate && editingTemplate.media && maskEditorIndex !== null && (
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
