import { TopBar } from './TopBar'

/** 主工作区：顶部栏 + 左栏素材（320px）+ 右栏步骤区。各步骤面板在后续任务中接入。 */
export function Workspace({ onOpenSettings }: { onOpenSettings: () => void }): React.JSX.Element {
  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--wb-bg)]">
      <TopBar onOpenSettings={onOpenSettings} />
      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="素材区"
          className="w-[320px] shrink-0 overflow-y-auto border-r border-[var(--wb-border)] bg-[var(--wb-surface)]"
        >
          <div className="p-4 text-xs text-[var(--wb-text-muted)]">素材区</div>
        </aside>
        <section aria-label="工作流" className="min-w-0 flex-1 overflow-y-auto">
          <div className="p-4 text-xs text-[var(--wb-text-muted)]">工作区</div>
        </section>
      </div>
    </div>
  )
}
