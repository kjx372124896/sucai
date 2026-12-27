import type { ReactNode } from 'react'
import { Modal } from '../ui/Modal'

export type GifZoomDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** GIF 的 wb-media 地址 */
  src: string
  title: string
  meta?: string
  footer?: ReactNode
}

/** 动图放大预览对话框：点击步骤 3 的合成预览或历史卡片时打开，GIF 以原始比例尽量放大显示。 */
export function GifZoomDialog({
  open,
  onOpenChange,
  src,
  title,
  meta,
  footer
}: GifZoomDialogProps): React.JSX.Element {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={meta}
      size="xl"
      footer={footer}
    >
      <div className="flex items-center justify-center rounded-lg bg-[var(--wb-surface-2)] p-3">
        <img
          src={src}
          alt={title}
          className="mx-auto block max-h-[72vh] w-auto max-w-full rounded-md object-contain shadow-[var(--wb-shadow-sm)]"
          data-testid="gif-zoom-image"
        />
      </div>
    </Modal>
  )
}
