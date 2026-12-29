import { useState, type DragEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Scissors,
  Square,
  Upload
} from 'lucide-react'
import type { BuyerShowGroup, GroupStatus, MediaAsset, ProjectState } from '@shared/contracts'
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { resolveProviderId } from '../../lib/provider-resolution'
import { useSettingsStore } from '../../stores/settings-store'
import { cn } from '../../lib/cn'
import { Button } from '../ui/Button'
import { Badge, InlineError, SectionHeading } from '../ui/Field'
import { toast } from '../ui/Toast'
import { TaglineEditor } from './TaglineEditor'

export type GroupsPanelProps = {
  state: ProjectState
  disabled?: boolean
  selectionError?: string
  onGenerateImages: () => void
  onCancelImages: () => void
  onRetryGroup: (index: 0 | 1 | 2) => void
  onSetGroupImages: (index: 0 | 1 | 2, assets: MediaAsset[]) => { error?: string }
  onGroupTaglineChange: (index: 0 | 1 | 2, tagline: string) => void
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
  uploadMode,
  uploading,
  onRetryGroup,
  onRetrySplit,
  onToggleTile,
  onMoveTile,
  onPickImages,
  onDropFiles,
  onTaglineChange
}: {
  group: BuyerShowGroup
  projectId: string
  canRetry: boolean
  uploadMode: boolean
  uploading: boolean
  onRetryGroup: () => void
  onRetrySplit: () => void
  onToggleTile: (tileIndex: number) => void
  onMoveTile: (from: number, to: number) => void
  onPickImages: () => void
  onDropFiles: (paths: string[]) => void
  onTaglineChange: (value: string) => void
}): React.JSX.Element {
  const [dragOver, setDragOver] = useState(false)
  const meta = STATUS_META[group.status]
  const busy = group.status === 'generating' || group.status === 'splitting'
  const tiles = [...(group.tiles ?? [])].sort((a, b) => a.index - b.index)
  const selectedCount = group.selected.length

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length === 0) return
    const paths: string[] = []
    for (const f of files) {
      try {
        const p = getBridge().assets.getFilePath(f)
        if (typeof p === 'string' && p.length > 0) paths.push(p)
      } catch {
        // 忽略无法读取路径的文件
      }
    }
    if (paths.length === 0) {
      toast('warning', '无法读取拖入文件的路径，请点击「选择图片」按钮选择文件')
      return
    }
    onDropFiles(paths)
  }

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
          {!uploadMode && group.status === 'ready' && (
            <Button
              size="sm"
              variant="secondary"
              disabled={!canRetry || busy}
              icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onRetryGroup}
              data-testid={`group-regenerate-${group.index + 1}`}
            >
              重新生成
            </Button>
          )}
          {!uploadMode && (group.status === 'failed' || group.status === 'interrupted') && (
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
          {!uploadMode && group.status === 'failed' && group.result && (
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

      {uploadMode && (
        <div
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.types ?? []).includes('Files')) {
              e.preventDefault()
              setDragOver(true)
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          data-testid={`group-upload-zone-${group.index + 1}`}
          className={
            dragOver
              ? 'mb-3 flex flex-col items-center gap-1.5 rounded-lg border-2 border-dashed border-[var(--wb-primary)] bg-[var(--wb-primary-soft)] px-3 py-3 text-center'
              : 'mb-3 flex flex-col items-center gap-1.5 rounded-lg border-2 border-dashed border-[var(--wb-border-strong)] px-3 py-3 text-center'
          }
        >
          <Upload className="h-4 w-4 text-[var(--wb-text-muted)]" aria-hidden="true" />
          <p className="text-xs text-[var(--wb-text-muted)]">
            {tiles.length > 0
              ? '把本组图片拖到这里可替换现有图片（3–4 张）'
              : '把本组 3–4 张图片拖到这里'}
          </p>
          <Button
            size="sm"
            variant="secondary"
            loading={uploading}
            disabled={uploading}
            onClick={onPickImages}
            data-testid={`group-upload-pick-${group.index + 1}`}
          >
            选择图片
          </Button>
        </div>
      )}

      {!uploadMode && tiles.length === 0 && !busy && !group.result && (
        <p className="rounded-lg border border-dashed border-[var(--wb-border-strong)] px-3 py-4 text-center text-xs text-[var(--wb-text-muted)]">
          点击上方「一键生成图片」，3 组会同时各生成 1 张 2×2 四宫格并自动切成 4 张。
        </p>
      )}

      {!uploadMode && group.result && (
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

      {uploadMode && (
        <div className="mt-3 border-t border-[var(--wb-border)] pt-2.5">
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <label htmlFor={`group-tagline-${group.index + 1}`} className="text-xs font-medium">
              推荐语 {group.index + 1}
            </label>
            <span className="text-[11px] text-[var(--wb-text-faint)]">
              显示在模板 {group.index + 1}（第 {group.index + 1} 帧）的文字蒙版区域 · 两行 · 每行
              8–12 字 · 共 16–24 字
            </span>
          </div>
          <TaglineEditor
            id={`group-tagline-${group.index + 1}`}
            testIdPrefix={`group-tagline-${group.index + 1}`}
            ariaLabel={`组 ${group.index + 1} 推荐语`}
            value={group.tagline ?? ''}
            onChange={onTaglineChange}
            disabled={uploading}
          />
        </div>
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
  onSetGroupImages,
  onGroupTaglineChange,
  onRetrySplit,
  onToggleTile,
  onMoveTile
}: GroupsPanelProps): React.JSX.Element {
  const uploadMode = state.mode === 'upload'
  const [importingIndex, setImportingIndex] = useState<0 | 1 | 2 | null>(null)
  const [uploadError, setUploadError] = useState<string>()
  const running = state.groups.some((g) => g.status === 'generating' || g.status === 'splitting')

  const runImport = async (
    index: 0 | 1 | 2,
    source: 'dialog' | 'drop',
    paths?: string[]
  ): Promise<void> => {
    setImportingIndex(index)
    setUploadError(undefined)
    try {
      const res = await getBridge().assets.importImages(state.id, 'group', source, paths)
      if (res.errors.length > 0) {
        const msg = res.errors
          .map((e) => `${e.path.split(/[\\/]/).pop() ?? e.path}：${e.error}`)
          .join('；')
        setUploadError(msg)
        toast('error', msg)
      }
      const assets = res.imported.map((it) => it.asset)
      if (assets.length > 0) {
        const result = onSetGroupImages(index, assets)
        if (result.error) {
          setUploadError(result.error)
          toast('warning', result.error)
        } else {
          toast('success', `已为组 ${index + 1} 上传 ${assets.length} 张图片`)
        }
      }
    } catch (err) {
      const msg = ipcErrorMessage(err)
      setUploadError(msg)
      toast('error', msg)
    } finally {
      setImportingIndex(null)
    }
  }
  const promptsReady =
    state.prompts.length === 3 && state.prompts.every((p) => p.text.trim().length > 0)
  const hasRefs = state.productRefs.length > 0
  // 与控制器/提示词面板共用同一解析规则，避免按钮可点但实际解析不到图片模型
  const hasImageProvider = useSettingsStore((s) =>
    Boolean(resolveProviderId('image', state.settings.imageProviderId, s.settings))
  )

  const blockReason = !promptsReady
    ? '请先完成步骤 1：生成 3 份提示词'
    : !hasRefs
      ? '请先在左栏导入至少 1 张商品参考图'
      : !hasImageProvider
        ? '请先在设置中配置图片模型'
        : undefined

  const canRetry = !uploadMode && !blockReason && !disabled && !running

  return (
    <section aria-label="生成图片与选图" data-testid="groups-panel">
      <SectionHeading
        step="2"
        title={uploadMode ? '上传图片与选图' : '生成图片与选图'}
        description={
          uploadMode
            ? '上传模式：为每一组拖入或选择 3–4 张图片，每组选出 3 张，选中顺序即槽位 1→3。'
            : '3 份提示词并发生成 3 张 2×2 四宫格，各切成 4 张；每组选 3 张，选中顺序即槽位 1→3。'
        }
        actions={
          uploadMode ? undefined : running ? (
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

      {(blockReason || selectionError || uploadError) && (
        <div className="mb-3 flex flex-col gap-1">
          {!uploadMode && blockReason && !running && (
            <p className="text-xs text-[var(--wb-warning)]" data-testid="groups-block-reason">
              {blockReason}
            </p>
          )}
          {uploadError && (
            <p
              role="alert"
              className="rounded-md bg-[var(--wb-danger-soft)] px-2.5 py-1.5 text-xs text-[var(--wb-danger)]"
              data-testid="upload-error"
            >
              {uploadError}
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
            uploadMode={uploadMode}
            uploading={importingIndex === g.index}
            onRetryGroup={() => onRetryGroup(g.index)}
            onRetrySplit={() => onRetrySplit(g.index)}
            onToggleTile={(tileIndex) => onToggleTile(g.index, tileIndex)}
            onMoveTile={(from, to) => onMoveTile(g.index, from, to)}
            onPickImages={() => void runImport(g.index, 'dialog')}
            onDropFiles={(paths) => void runImport(g.index, 'drop', paths)}
            onTaglineChange={(value) => onGroupTaglineChange(g.index, value)}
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
