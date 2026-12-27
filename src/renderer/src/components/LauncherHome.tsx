import { Film, Images, Settings, type LucideIcon } from 'lucide-react'
import { useProjectStore } from '../stores/project-store'
import { Button } from './ui/Button'

type FeatureTile = {
  id: string
  name: string
  description: string
  icon: LucideIcon
}

/** 首页功能图标；后续新增功能只需在列表里追加一项。 */
const FEATURES: FeatureTile[] = [
  {
    id: 'gif',
    name: '动图',
    description: '买家秀四宫格 · 三帧循环 GIF',
    icon: Film
  }
]

/** 图标首页：选择一个功能进入对应工作台（当前只有「动图」）。 */
export function LauncherHome({
  onOpenSettings
}: {
  onOpenSettings: () => void
}): React.JSX.Element {
  const showTemplateList = useProjectStore((s) => s.showTemplateList)

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--wb-bg)]">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--wb-border)] bg-[var(--wb-surface)] px-6">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--wb-primary)] text-[var(--wb-primary-contrast)]">
            <Images className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="text-[15px] font-semibold leading-tight tracking-tight">图片工作台</div>
            <div className="text-[11px] leading-tight text-[var(--wb-text-muted)]">
              选择要使用的功能
            </div>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={<Settings className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={onOpenSettings}
        >
          供应商设置
        </Button>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-8 py-16">
          <h1 className="text-base font-semibold tracking-tight text-[var(--wb-text)]">功能</h1>
          <p className="mt-1 text-xs text-[var(--wb-text-muted)]">点击图标进入对应工作台</p>
          <div
            className="mt-8 flex w-full max-w-xl flex-wrap justify-center gap-4"
            role="list"
            aria-label="功能列表"
          >
            {FEATURES.map((feature) => {
              const Icon = feature.icon
              return (
                <button
                  key={feature.id}
                  type="button"
                  role="listitem"
                  data-testid={`feature-${feature.id}`}
                  aria-label={`${feature.name}：${feature.description}`}
                  onClick={() => void showTemplateList()}
                  className="wb-card group flex w-48 shrink-0 flex-col items-center gap-2.5 px-4 py-6 text-center transition-[border-color,box-shadow] duration-150 hover:border-[var(--wb-primary)] hover:shadow-[var(--wb-shadow)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wb-primary)]"
                >
                  <span className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--wb-primary-soft)] text-[var(--wb-primary)] transition-transform duration-150 group-hover:scale-105">
                    <Icon className="h-8 w-8" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-semibold text-[var(--wb-text)]">
                    {feature.name}
                  </span>
                  <span className="text-[11px] leading-snug text-[var(--wb-text-muted)]">
                    {feature.description}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </main>
    </div>
  )
}
