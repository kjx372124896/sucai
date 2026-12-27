import { useState } from 'react'
import { Eraser, Film, Square } from 'lucide-react'
import {
  canOpenCompositor,
  type GifFrameDurationMs,
  type ProjectState,
  type SlotTransform
} from '@shared/contracts'
import type { ActionResult } from '../../hooks/use-workspace-controller'
import { Button } from '../ui/Button'
import { SectionHeading } from '../ui/Field'
import { ConfirmDialog } from '../ui/Modal'
import { toast } from '../ui/Toast'
import { Compositor } from './Compositor'
import { GifPanel, computeAspectState } from './GifPanel'

export type GifMergeStepProps = {
  state: ProjectState
  gifBusy: boolean
  gifProgress: number | null
  /** 提示词/出图/切图中：此时不能清空本轮 */
  roundBusy: boolean
  onTransformChange: (groupIndex: 0 | 1 | 2, slotIndex: 0 | 1 | 2, transform: SlotTransform) => void
  /** 直接编辑推荐语（两行，\n 分行） */
  onTaglineChange: (value: string) => void
  onSetFrameDuration: (ms: GifFrameDurationMs) => void
  onEncode: () => void
  onCancel: () => void
  /** 清空本轮商品数据，保留模板、蒙版与历史记录 */
  onClearRound: () => ActionResult
  onOpenMaskEditor: (index: 0 | 1 | 2) => void
}

/**
 * 第 3 步「GIF 合并」：
 * 步骤说明右侧放「清空本轮」与「合成 GIF / 取消合成」；
 * 下方左侧为模板 1/2/3 合成预览，右侧为合成参数与结果。
 */
export function GifMergeStep({
  state,
  gifBusy,
  gifProgress,
  roundBusy,
  onTransformChange,
  onTaglineChange,
  onSetFrameDuration,
  onEncode,
  onCancel,
  onClearRound,
  onOpenMaskEditor
}: GifMergeStepProps): React.JSX.Element {
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)

  const { aspectError, outputSize } = computeAspectState(state)
  const check = canOpenCompositor(state)
  const blockReason = !check.ok ? check.reason : aspectError ? aspectError : undefined
  const hasRoundContent =
    state.productRefs.length > 0 ||
    state.prompts.length > 0 ||
    state.gif.status !== 'idle' ||
    Boolean(state.gif.file) ||
    state.groups.some(
      (g) =>
        g.status !== 'idle' || Boolean(g.result) || Boolean(g.tiles?.length) || Boolean(g.error)
    )
  const clearBlocked = roundBusy || gifBusy || !hasRoundContent

  const confirmClear = (): void => {
    setClearConfirmOpen(false)
    const res = onClearRound()
    if (res.error) {
      toast('warning', res.error)
      return
    }
    toast('success', '已清空本轮，可继续用同一模板生成下一个商品')
  }

  return (
    <section aria-label="GIF 合并" data-testid="merge-step">
      <SectionHeading
        step="3"
        title="GIF 合并"
        description="左侧拖动/缩放图片、直接编辑推荐语完成模板预览；右侧设置参数并合成 3 帧循环 GIF，完成后自动进入第 4 步。"
        actions={
          <>
            <span
              className="text-xs text-[var(--wb-text-muted)]"
              data-testid="compositor-output-size"
            >
              {outputSize
                ? `输出尺寸 ${outputSize.width}×${outputSize.height}`
                : `长边上限 ${state.gif.outputLongEdge}px`}
            </span>
            <Button
              variant="secondary"
              icon={<Eraser className="h-3.5 w-3.5" aria-hidden="true" />}
              disabled={clearBlocked}
              onClick={() => setClearConfirmOpen(true)}
              data-testid="clear-round-button"
              title={
                roundBusy || gifBusy
                  ? '任务进行中，完成或取消后才能清空本轮'
                  : '清空本轮商品数据，保留模板、蒙版与历史记录'
              }
            >
              清空本轮
            </Button>
            {gifBusy ? (
              <Button
                variant="secondary"
                icon={<Square className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={onCancel}
                data-testid="cancel-gif-button"
              >
                取消合成
              </Button>
            ) : (
              <Button
                variant="primary"
                icon={<Film className="h-4 w-4" aria-hidden="true" />}
                disabled={Boolean(blockReason)}
                onClick={onEncode}
                data-testid="encode-gif-button"
              >
                合成 GIF
              </Button>
            )}
          </>
        }
      />

      {/* 左右两栏等高：左侧模板预览卡片决定高度，右侧合成参数卡片拉伸填满，动图展示区随之拉长 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_320px]">
        <Compositor
          state={state}
          onTransformChange={onTransformChange}
          onTaglineChange={onTaglineChange}
          onOpenMaskEditor={onOpenMaskEditor}
        />
        <GifPanel
          state={state}
          aspectError={aspectError}
          gifBusy={gifBusy}
          gifProgress={gifProgress}
          onSetFrameDuration={onSetFrameDuration}
        />
      </div>

      <ConfirmDialog
        open={clearConfirmOpen}
        title="清空本轮"
        message={
          <>
            将清空本轮的<strong>商品参考图、提示词、三组生成结果与 GIF 记录</strong>
            ，模板 1–3 的图片与蒙版、供应商设置和历史记录会保留。本轮文件仍保留在模板文件夹中。
          </>
        }
        confirmLabel="清空，换下一个商品"
        danger
        onConfirm={confirmClear}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </section>
  )
}
