import {
  ArrowDown,
  ArrowUp,
  ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Scissors,
  Square
} from 'lucide-react'
import type { BuyerShowGroup, GroupStatus, ProjectState } from '@shared/contracts'
import { mediaUrl } from '../../lib/media'
import { useSettingsStore } from '../../stores/settings-store'
import { cn } from '../../lib/cn'
import { Button } from '../ui/Button'
import { Badge, InlineError, SectionHeading } from '../ui/Field'

export type GroupsPanelProps = {
  state: ProjectState
  disabled?: boolean
  selectionError?: string
  onGenerateImages: () => void
  onCancelImages: () => void
  onRetryGroup: (index: 0 | 1 | 2) => void
  onRetrySplit: (index: 0 | 1 | 2) => void
  onToggleTile: (groupIndex: 0 | 1 | 2, tileIndex: number) => void
  onMoveTile: (groupIndex: 0 | 1 | 2, from: number, to: number) => void
}

const STATUS_META: Record<
  GroupStatus,
  { label: string; tone: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' }
> = {
  idle: { label: '待生成', tone: 'neutral' },
  generating: { label: '生成中', tone: 'primary' },
  splitting: { label: '切图中', tone: 'primary' },
  ready: { label: '已就绪', tone: 'success' },
  failed: { label: '失败', tone: 'danger' },
  interrupted: { label: '已中断，请重试', tone: 'warning' }
}

function GroupCard({
  group,
  projectId,
  canRetry,
  onRetryGroup,
  onRetrySplit,
  onToggleTile,
  onMoveTile
}: {
  group: BuyerShowGroup
  projectId: string
  canRetry: boolean
  onRetryGroup: () => void
  onRetrySplit: () => void
  onToggleTile: (tileIndex: number) => void
  onMoveTile: (from: number, to: number) => void
}): React.JSX.Element {
  const meta = STATUS_META[group.status]
  const busy = group.status === 'generating' || group.status === 'splitting'
  const tiles = [...(group.tiles ?? [])].sort((a, b) => a.index - b.index)
  const selectedCount = group.selected.length

  return (
    <article
      className="wb-card p-3.5"
      data-testid={`group-card-${group.index + 1}`}
      aria-label={`买家秀组 ${group.index + 1}`}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--wb-primary-soft)] text-xs font-semibold text-[var(--wb-primary)]">
          {group.index + 1}
        </span>
        <h3 className="text-sm font-semibold">组 {group.index + 1}</h3>
        <Badge tone={meta.tone} testId={`group-status-${group.index + 1}`}>
          {busy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
          {meta.label}
        </Badge>
        <span className="text-[11px] text-[var(--wb-text-faint)]">对应模板 {group.index + 1}</span>
        <div className="ml-auto flex items-center gap-1.5">
          {(group.status === 'failed' || group.status === 'interrupted') && (
            <Button
              size="sm"
              variant="secondary"
              disabled={!canRetry || busy}
              icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onRetryGroup}
            >
              重试本组
            </Button>
          )}
          {group.status === 'failed' && group.result && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Scissors className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onRetrySplit}
            >
              重试切图
            </Button>
          )}
        </div>
      </div>

      {group.status === 'interrupted' && (
        <p className="mb-2 rounded-md bg-[var(--wb-warning-soft)] px-2.5 py-1.5 text-xs text-[var(--wb-warning)]">
          上次生成被中断，请重试本组。已保留下方原有结果与选图。
        </p>
      )}
      {group.error && (
        <div className="mb-2 rounded-md bg-[var(--wb-danger-soft)] px-2.5 py-1.5">
          <InlineError message={group.error} />
        </div>
      )}
      {group.status === 'generating' && (
        <p
          className="mb-2 flex items-center gap-1.5 text-xs text-[var(--wb-text-muted)]"
          role="status"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          正在生成 2×2 四宫格买家秀图…
        </p>
      )}
      {group.status === 'splitting' && (
        <p
          className="mb-2 flex items-center gap-1.5 text-xs text-[var(--wb-text-muted)]"
          role="status"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          正在把四宫格切成 4 张…
        </p>
      )}

      {tiles.length === 0 && !busy && !group.result && (
        <p className="rounded-lg border border-dashed border-[var(--wb-border-strong)] px-3 py-4 text-center text-xs text-[var(--wb-text-muted)]">
          点击上方「一键生成图片」，3 组会同时各生成 1 张 2×2 四宫格并自动切成 4 张。
        </p>
      )}

      {group.result && (
        <details className="mb-3 rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)]/50">
          <summary className="cursor-pointer select-none px-2.5 py-1.5 text-xs font-medium text-[var(--wb-text-muted)]">
            四宫格原图（{group.result.width}×{group.result.height}）
          </summary>
          <div className="flex justify-center p-2">
            <img
              src={`${mediaUrl(projectId, group.result.path)}?v=${encodeURIComponent(group.result.id)}`}
              alt={`组 ${group.index + 1} 四宫格原图`}
              className="max-h-56 rounded-md object-contain"
              loading="lazy"
            />
          </div>
        </details>
      )}

      {tiles.length > 0 && (
        <>
          <div
            className="grid grid-cols-4 gap-2"
            role="group"
            aria-label={`组 ${group.index + 1} 切图`}
          >
            {tiles.map((tile) => {
              const pos = group.selected.indexOf(tile.index)
              const selected = pos >= 0
              return (
                <button
                  key={tile.index}
                  type="button"
                  aria-label={`组 ${group.index + 1} 第 ${tile.index + 1} 格${selected ? `（槽位 ${pos + 1}）` : ''}`}
                  aria-pressed={selected}
                  data-testid={`group-${group.index + 1}-tile-${tile.index + 1}`}
                  onClick={() => onToggleTile(tile.index)}
                  className={cn(
                    'group relative aspect-square overflow-hidden rounded-lg border-2 bg-[var(--wb-surface-2)] transition-shadow',
                    selected
                      ? 'border-[var(--wb-primary)] shadow-[0_0_0_2px_var(--wb-primary-soft)]'
                      : 'border-[var(--wb-border)] opacity-80 hover:opacity-100'
                  )}
                >
                  <img
                    src={`${mediaUrl(projectId, tile.media.path)}?v=${encodeURIComponent(tile.media.id)}`}
                    alt=""
                    loading="lazy"
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute left-1 top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-black/60 px-1 text-[11px] font-semibold text-white">
                    {tile.index + 1}
                  </span>
                  {selected && (
                    <span
                      className="absolute right-1 top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--wb-primary)] px-1 text-[11px] font-bold text-[var(--wb-primary-contrast)]"
                      title={`槽位 ${pos + 1}`}
                    >
                      槽位{pos + 1}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span
              className={cn(
                'text-xs font-medium',
                selectedCount === 3 ? 'text-[var(--wb-success)]' : 'text-[var(--wb-warning)]'
              )}
              data-testid={`group-${group.index + 1}-selected-count`}
            >
              已选 {selectedCount}/3
            </span>
            <span className="text-[11px] text-[var(--wb-text-faint)]">
              选中顺序即槽位 1→3；每组只能选 3 张
            </span>
          </div>

          <ol className="mt-2 flex flex-col gap-1" aria-label={`组 ${group.index + 1} 槽位顺序`}>
            {group.selected.map((tileIdx, pos) => (
              <li
                key={tileIdx}
                className="flex items-center gap-2 rounded-md bg-[var(--wb-surface-2)] px-2 py-1 text-xs"
                data-testid={`group-${group.index + 1}-slot-${pos + 1}`}
              >
                <span className="font-medium text-[var(--wb-text-muted)]">槽位 {pos + 1}</span>
                <span className="text-[var(--wb-text-faint)]">←</span>
                <span className="flex-1">第 {tileIdx + 1} 格</span>
                <button
                  type="button"
                  aria-label={`组 ${group.index + 1} 槽位 ${pos + 1} 上移`}
                  disabled={pos === 0}
                  onClick={() => onMoveTile(pos, pos - 1)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--wb-text-muted)] hover:bg-[var(--wb-surface-3)] hover:text-[var(--wb-text)] disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`组 ${group.index + 1} 槽位 ${pos + 1} 下移`}
                  disabled={pos === group.selected.length - 1}
                  onClick={() => onMoveTile(pos, pos + 1)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--wb-text-muted)] hover:bg-[var(--wb-surface-3)] hover:text-[var(--wb-text)] disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </article>
  )
}

export function GroupsPanel({
  state,
  disabled = false,
  selectionError,
  onGenerateImages,
  onCancelImages,
  onRetryGroup,
  onRetrySplit,
  onToggleTile,
  onMoveTile
}: GroupsPanelProps): React.JSX.Element {
  const running = state.groups.some((g) => g.status === 'generating' || g.status === 'splitting')
  const promptsReady =
    state.prompts.length === 3 && state.prompts.every((p) => p.text.trim().length > 0)
  const hasRefs = state.productRefs.length > 0
  const hasDefaultImageProvider = useSettingsStore((s) =>
    Boolean(
      s.settings.defaultImageProviderId || s.settings.providers.some((p) => p.kind === 'image')
    )
  )
  const hasImageProvider = Boolean(state.settings.imageProviderId) || hasDefaultImageProvider

  const blockReason = !promptsReady
    ? '请先完成步骤 1：生成 3 份提示词'
    : !hasRefs
      ? '请先在左栏导入至少 1 张商品参考图'
      : !hasImageProvider
        ? '请先在设置中配置图片模型'
        : undefined

  const canRetry = !blockReason && !disabled && !running

  return (
    <section aria-label="生成图片与选图" data-testid="groups-panel">
      <SectionHeading
        step="2"
        title="生成图片与选图"
        description="3 份提示词并发生成 3 张 2×2 四宫格，各切成 4 张；每组选 3 张，选中顺序即槽位 1→3。"
        actions={
          running ? (
            <Button
              variant="secondary"
              icon={<Square className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onCancelImages}
            >
              取消生成
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={disabled || Boolean(blockReason)}
              icon={<ImageIcon className="h-4 w-4" aria-hidden="true" />}
              onClick={onGenerateImages}
            >
              一键生成图片
            </Button>
          )
        }
      />

      {(blockReason || selectionError) && (
        <div className="mb-3 flex flex-col gap-1">
          {blockReason && !running && (
            <p className="text-xs text-[var(--wb-warning)]" data-testid="groups-block-reason">
              {blockReason}
            </p>
          )}
          {selectionError && (
            <p
              role="alert"
              className="rounded-md bg-[var(--wb-warning-soft)] px-2.5 py-1.5 text-xs text-[var(--wb-warning)]"
              data-testid="selection-error"
            >
              {selectionError}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {state.groups.map((g) => (
          <GroupCard
            key={g.index}
            group={g}
            projectId={state.id}
            canRetry={canRetry}
            onRetryGroup={() => onRetryGroup(g.index)}
            onRetrySplit={() => onRetrySplit(g.index)}
            onToggleTile={(tileIndex) => onToggleTile(g.index, tileIndex)}
            onMoveTile={(from, to) => onMoveTile(g.index, from, to)}
          />
        ))}
      </div>

      {disabled && (
        <p className="mt-2 flex items-center gap-1 text-[11px] text-[var(--wb-text-faint)]">
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          生成结果会自动保存，重启后可继续选图与合成。
        </p>
      )}
    </section>
  )
}
