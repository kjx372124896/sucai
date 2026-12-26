import { ProductRefsPanel } from './ProductRefsPanel'
import { TemplateSlots } from './TemplateSlots'

export type LeftPanelProps = {
  onOpenMaskEditor: (index: 0 | 1 | 2) => void
}

/** 左栏素材区：商品参考图 + 3 个模板槽位。 */
export function LeftPanel({ onOpenMaskEditor }: LeftPanelProps): React.JSX.Element {
  return (
    <div className="flex flex-col gap-5 p-4" data-testid="left-panel">
      <ProductRefsPanel />
      <div className="h-px bg-[var(--wb-border)]" aria-hidden="true" />
      <TemplateSlots onOpenMaskEditor={onOpenMaskEditor} />
    </div>
  )
}
