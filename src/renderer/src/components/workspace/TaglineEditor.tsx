import { useMemo } from 'react'
import {
  TAGLINE_LINE_MAX_CHARS,
  TAGLINE_LINE_MIN_CHARS,
  TAGLINE_MAX_CHARS,
  TAGLINE_MIN_CHARS,
  taglineStats,
  type TaglineStats
} from '@shared/contracts'
import { cn } from '../../lib/cn'

const RULE_HINT = `每行 ${TAGLINE_LINE_MIN_CHARS}–${TAGLINE_LINE_MAX_CHARS} 字，共 ${TAGLINE_MIN_CHARS}–${TAGLINE_MAX_CHARS} 字`

function statusText(stats: TaglineStats, hasText: boolean): string {
  if (!hasText) return RULE_HINT
  if (stats.valid) return '符合要求'
  if (stats.lines.length !== 2) return `需分两行（当前 ${stats.lines.length} 行，按回车换行）`
  const first = stats.lineCounts[0] ?? 0
  const second = stats.lineCounts[1] ?? 0
  return `每行需 ${TAGLINE_LINE_MIN_CHARS}–${TAGLINE_LINE_MAX_CHARS} 字（第 1 行 ${first} 字、第 2 行 ${second} 字）`
}

function countsText(stats: TaglineStats, hasText: boolean): string {
  if (!hasText) return '尚未填写推荐语（不显示文字）'
  if (stats.lines.length > 2) return `共 ${stats.lines.length} 行 · ${stats.total} 字`
  const first = stats.lineCounts[0] ?? 0
  const second = stats.lineCounts[1] ?? 0
  return `第 1 行 ${first} 字 · 第 2 行 ${second} 字 · 共 ${stats.total} 字`
}

export type TaglineEditorProps = {
  id: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  placeholder?: string
  ariaLabel?: string
  /** 测试用 id 前缀：渲染 `${prefix}-input` / `${prefix}-counts` / `${prefix}-status` */
  testIdPrefix?: string
  className?: string
}

/**
 * 推荐语编辑框：两行文本框（回车换行）+ 每行字数与合规提示。
 * 第 1 步每张提示词卡片各有一个，输入即写入该提示词的 tagline 并影响合成画面。
 */
export function TaglineEditor({
  id,
  value,
  onChange,
  disabled = false,
  placeholder,
  ariaLabel = '推荐语',
  testIdPrefix = 'tagline',
  className
}: TaglineEditorProps): React.JSX.Element {
  const stats = useMemo(() => taglineStats(value), [value])
  const hasText = stats.lines.length > 0
  return (
    <div className={className}>
      <textarea
        id={id}
        aria-label={ariaLabel}
        data-testid={`${testIdPrefix}-input`}
        rows={2}
        className="wb-input min-h-[60px] resize-y leading-relaxed"
        disabled={disabled}
        value={value}
        placeholder={placeholder ?? '两行推荐语，按回车换行；例如：\n原木风客厅实拍图'}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px]">
        <span className="text-[var(--wb-text-faint)]" data-testid={`${testIdPrefix}-counts`}>
          {countsText(stats, hasText)}
        </span>
        <span
          className={cn(
            !hasText
              ? 'text-[var(--wb-text-faint)]'
              : stats.valid
                ? 'text-[var(--wb-success)]'
                : 'text-[var(--wb-warning)]'
          )}
          data-testid={`${testIdPrefix}-status`}
          data-valid={hasText ? String(stats.valid) : 'empty'}
        >
          {statusText(stats, hasText)}
        </span>
      </div>
    </div>
  )
}
