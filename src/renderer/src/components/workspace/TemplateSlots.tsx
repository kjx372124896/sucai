import { useState } from 'react'
import { Eye, Replace, Trash2, Upload } from 'lucide-react'
import { invalidateGif, type ProjectState, type TemplateSlot } from '@shared/contracts'
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { getProjectStore, useProjectStore } from '../../stores/project-store'
import { Button } from '../ui/Button'
import { Badge, InlineError } from '../ui/Field'
import { ConfirmDialog } from '../ui/Modal'
import { toast } from '../ui/Toast'
import {
  REPLACE_TEMPLATE_CONFIRM_MESSAGE,
  applyTemplateUpload,
  needsReplaceConfirm,
  shouldAutoOpenMaskEditor
} from './template-slots'

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

export type TemplateSlotsProps = {
  onOpenMaskEditor: (index: 0 | 1 | 2) => void
}

export function TemplateSlots({ onOpenMaskEditor }: TemplateSlotsProps): React.JSX.Element {
  const project = useProjectStore((s) => s.currentProject)
  const updateState = useProjectStore((s) => s.updateState)
  const [busyIndex, setBusyIndex] = useState<number | null>(null)
  const [confirmReplace, setConfirmReplace] = useState<0 | 1 | 2 | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<0 | 1 | 2 | null>(null)
  const [error, setError] = useState<string>()
  const [missing, setMissing] = useState<Set<number>>(new Set())

  if (!project) return <></>
  const projectId = project.id

  const markMissing = (index: number): void => {
    setMissing((prev) => {
      if (prev.has(index)) return prev
      const next = new Set(prev)
      next.add(index)
      return next
    })
  }

  const runUpload = async (index: 0 | 1 | 2): Promise<void> => {
    setBusyIndex(index)
    setError(undefined)
    try {
      const current = getProjectStore().getState().currentProject
      if (!current) return
      const res = await getBridge().assets.importImages(current.id, 'template', 'dialog')
      if (res.errors.length > 0) {
        const msg = res.errors.map((e) => `${baseName(e.path)}：${e.error}`).join('；')
        setError(msg)
        toast('error', msg)
      }
      const first = res.imported[0]
      if (!first) return

      let hit = null
      if (first.sha256) {
        try {
          hit = await getBridge().templates.findByHash(first.sha256)
        } catch {
          hit = null
        }
      }

      const latest = getProjectStore().getState().currentProject
      if (!latest || latest.id !== current.id) return
      const prevSlot = latest.templates[index]
      const nextSlot = applyTemplateUpload(prevSlot, index, first, hit)

      updateState((p) => {
        const templates = [...p.templates] as ProjectState['templates']
        templates[index] = nextSlot
        let next: ProjectState = { ...p, templates }
        if (prevSlot.media) next = invalidateGif(next)
        return next
      })

      if (shouldAutoOpenMaskEditor(nextSlot)) {
        onOpenMaskEditor(index)
      } else {
        setMissing((prev) => {
          if (!prev.has(index)) return prev
          const next = new Set(prev)
          next.delete(index)
          return next
        })
        toast('success', `已复用模板库中「${first.asset.name}」的蒙版配置`)
      }
    } catch (err) {
      const msg = ipcErrorMessage(err)
      setError(msg)
      toast('error', msg)
    } finally {
      setBusyIndex(null)
    }
  }

  const handleUploadClick = (index: 0 | 1 | 2): void => {
    const slot = getProjectStore().getState().currentProject?.templates[index]
    if (slot && needsReplaceConfirm(slot)) {
      setConfirmReplace(index)
      return
    }
    void runUpload(index)
  }

  const replaceSlot = (index: 0 | 1 | 2, slot: TemplateSlot): void => {
    updateState((p) => {
      const templates = [...p.templates] as ProjectState['templates']
      templates[index] = slot
      return invalidateGif({ ...p, templates })
    })
  }

  const doRemove = (index: 0 | 1 | 2): void => {
    const empty: TemplateSlot = { index, masks: [], masksConfigured: false }
    replaceSlot(index, empty)
    setMissing((prev) => {
      if (!prev.has(index)) return prev
      const next = new Set(prev)
      next.delete(index)
      return next
    })
    setConfirmRemove(null)
  }

  return (
    <section aria-label="模板图" data-testid="template-slots">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">模板图</h2>
        <span className="text-[11px] text-[var(--wb-text-muted)]">3 个槽位，对应 3 份提示词</span>
      </div>

      <div className="flex flex-col gap-2.5">
        {project.templates.map((slot, i) => {
          const index = i as 0 | 1 | 2
          const busy = busyIndex === index
          const isMissing = missing.has(index)
          return (
            <div
              key={index}
              className="rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)]/50 p-2.5"
              data-testid={`template-slot-${index + 1}`}
            >
              <div className="flex gap-3">
                <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-3)]">
                  {slot.media && !isMissing ? (
                    <img
                      src={`${mediaUrl(projectId, slot.media.path)}?v=${encodeURIComponent(slot.media.id)}`}
                      alt={`模板 ${index + 1}`}
                      loading="lazy"
                      className="h-full w-full object-cover"
                      onError={() => markMissing(index)}
                    />
                  ) : (
                    <span
                      className={
                        slot.media
                          ? 'flex h-full w-full items-center justify-center px-1 text-center text-[11px] leading-tight text-[var(--wb-danger)]'
                          : 'flex h-full w-full items-center justify-center text-[11px] text-[var(--wb-text-faint)]'
                      }
                    >
                      {slot.media ? '素材缺失，请替换' : '未上传'}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">模板 {index + 1}</span>
                    {slot.media && (
                      <span className="shrink-0 text-[11px] text-[var(--wb-text-muted)]">
                        {slot.media.width}×{slot.media.height}
                      </span>
                    )}
                  </div>
                  <div
                    className="truncate text-[11px] text-[var(--wb-text-muted)]"
                    title={slot.media?.name}
                  >
                    {slot.media ? slot.media.name : '支持 PNG / JPG / WebP，≤ 50MB'}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {slot.media &&
                      (slot.masksConfigured ? (
                        <Badge tone="success">蒙版已配置</Badge>
                      ) : (
                        <Badge tone="warning">未配置蒙版</Badge>
                      ))}
                    {slot.libraryEntryId && slot.masksConfigured && (
                      <Badge tone="primary">来自模板库</Badge>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {slot.media ? (
                  <>
                    <Button
                      size="sm"
                      variant={slot.masksConfigured ? 'secondary' : 'primary'}
                      icon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                      onClick={() => onOpenMaskEditor(index)}
                      disabled={busyIndex !== null}
                    >
                      {slot.masksConfigured ? '编辑蒙版' : '配置蒙版'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busy}
                      icon={<Replace className="h-3.5 w-3.5" aria-hidden="true" />}
                      onClick={() => handleUploadClick(index)}
                      disabled={busyIndex !== null && !busy}
                    >
                      替换
                    </Button>
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                      onClick={() => setConfirmRemove(index)}
                      disabled={busyIndex !== null}
                    >
                      移除
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    loading={busy}
                    icon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => handleUploadClick(index)}
                    disabled={busyIndex !== null && !busy}
                  >
                    上传模板 {index + 1}
                  </Button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div className="mt-1.5 min-h-4">
        <InlineError message={error} />
      </div>

      <ConfirmDialog
        open={confirmReplace !== null}
        title="替换模板"
        message={
          <>
            {REPLACE_TEMPLATE_CONFIRM_MESSAGE}。模板{' '}
            {confirmReplace !== null ? confirmReplace + 1 : ''}{' '}
            当前的蒙版配置将在选择新图片后被清空。
          </>
        }
        confirmLabel="继续替换"
        danger
        onConfirm={() => {
          const idx = confirmReplace
          setConfirmReplace(null)
          if (idx !== null) void runUpload(idx)
        }}
        onCancel={() => setConfirmReplace(null)}
      />

      <ConfirmDialog
        open={confirmRemove !== null}
        title="移除模板"
        message={
          <>
            确定移除模板 {confirmRemove !== null ? confirmRemove + 1 : ''}{' '}
            吗？该槽位的蒙版配置会一并清除（本机模板库中的配置不受影响）。
          </>
        }
        confirmLabel="移除模板"
        danger
        onConfirm={() => {
          if (confirmRemove !== null) doRemove(confirmRemove)
        }}
        onCancel={() => setConfirmRemove(null)}
      />
    </section>
  )
}
