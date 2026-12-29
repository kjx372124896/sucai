import { useMemo } from 'react'
import { RefreshCw, Sparkles, Square, Type, Wand2 } from 'lucide-react'
import type { ProjectState, PromptDraft } from '@shared/contracts'
import { resolveProviderId } from '../../lib/provider-resolution'
import {
  useSettingsStore,
  type PublicImageProvider,
  type PublicTextProvider
} from '../../stores/settings-store'
import { Button } from '../ui/Button'
import { Field, InlineError, SectionHeading } from '../ui/Field'
import { TaglineEditor } from './TaglineEditor'

const MAX_PROMPT_LENGTH = 4000

export type PromptPanelProps = {
  state: ProjectState
  disabled?: boolean
  onTextProviderChange: (providerId: string) => void
  onImageProviderChange: (providerId: string) => void
  onExtraInstructionChange: (value: string) => void
  onGeneratePrompts: () => void
  onRegeneratePrompt: (index: 0 | 1 | 2) => void
  onCancelPrompts: () => void
  onPromptChange: (
    index: number,
    patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text' | 'tagline'>>
  ) => void
}

export function PromptPanel({
  state,
  disabled = false,
  onTextProviderChange,
  onImageProviderChange,
  onExtraInstructionChange,
  onGeneratePrompts,
  onRegeneratePrompt,
  onCancelPrompts,
  onPromptChange
}: PromptPanelProps): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings)
  const textProviders = useMemo(
    () => settings.providers.filter((p): p is PublicTextProvider => p.kind === 'text'),
    [settings.providers]
  )
  const imageProviders = useMemo(
    () => settings.providers.filter((p): p is PublicImageProvider => p.kind === 'image'),
    [settings.providers]
  )

  // 与控制器共用同一解析规则（项目选择 → 默认 → 第一个供应商），下拉框显示的就是实际会用的模型
  const textValue = resolveProviderId('text', state.settings.textProviderId, settings) ?? ''
  const imageValue = resolveProviderId('image', state.settings.imageProviderId, settings) ?? ''

  const generating = state.promptRun.status === 'generating'
  const regeneratingIndex = generating ? state.promptRun.index : undefined
  const hasRefs = state.productRefs.length > 0
  const canRegenerateOne =
    !generating && !disabled && hasRefs && textProviders.length > 0 && Boolean(textValue)

  const blockReason = !textProviders.length
    ? '请先在设置中配置文本模型'
    : !hasRefs
      ? '请先在左栏导入至少 1 张商品参考图'
      : undefined

  return (
    <section aria-label="提示词" data-testid="prompt-panel">
      <SectionHeading
        step="1"
        title="提示词"
        description="用文本模型一次生成 3 份四宫格买家秀提示词：每份随机分配 4 个互不重复的拍照角度，场景与人物（有人/无人）各不相同，每份各带 1 条两行推荐语，均可直接编辑或单独重新生成。"
        actions={
          generating ? (
            <Button
              variant="secondary"
              icon={<Square className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onCancelPrompts}
            >
              取消生成
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={generating}
              disabled={disabled || Boolean(blockReason) || !textValue}
              icon={<Wand2 className="h-4 w-4" aria-hidden="true" />}
              onClick={onGeneratePrompts}
            >
              一键生成提示词
            </Button>
          )
        }
      />

      <div className="wb-card flex flex-col gap-3 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="文本模型" htmlFor="text-provider-select">
            <select
              id="text-provider-select"
              className="wb-input"
              value={textValue}
              disabled={generating || disabled}
              onChange={(e) => onTextProviderChange(e.target.value)}
            >
              {textProviders.length === 0 && <option value="">未配置文本模型</option>}
              {textProviders.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}（{p.model}）{p.supportsImages ? ' · 支持图片输入' : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="图片模型" htmlFor="image-provider-select">
            <select
              id="image-provider-select"
              className="wb-input"
              value={imageValue}
              disabled={disabled}
              onChange={(e) => onImageProviderChange(e.target.value)}
            >
              {imageProviders.length === 0 && <option value="">未配置图片模型</option>}
              {imageProviders.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}（{p.model}）
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field
          label="补充要求（可选）"
          htmlFor="extra-instruction"
          hint="会附加到文本模型的指令中，例如：突出商品面料细节、人物偏年轻化。"
        >
          <input
            id="extra-instruction"
            className="wb-input"
            maxLength={2000}
            disabled={generating || disabled}
            value={state.settings.extraInstruction ?? ''}
            placeholder="例如：场景偏原木风家居，人物以 25–35 岁为主"
            onChange={(e) => onExtraInstructionChange(e.target.value)}
          />
        </Field>

        {blockReason && !generating && (
          <p className="text-xs text-[var(--wb-warning)]">{blockReason}</p>
        )}
        {state.promptRun.status === 'failed' && state.promptRun.error && (
          <div className="rounded-lg border border-[var(--wb-danger)] bg-[var(--wb-danger-soft)] px-3 py-2">
            <InlineError message={`提示词生成失败：${state.promptRun.error}`} />
            {state.prompts.length > 0 && (
              <p className="mt-0.5 text-[11px] text-[var(--wb-text-muted)]">
                已保留原有提示词，可直接重试。
              </p>
            )}
          </div>
        )}
        {generating && (
          <p
            className="flex items-center gap-1.5 text-xs text-[var(--wb-text-muted)]"
            role="status"
          >
            <Sparkles
              className="h-3.5 w-3.5 animate-pulse text-[var(--wb-primary)]"
              aria-hidden="true"
            />
            {regeneratingIndex !== undefined
              ? `正在重新生成提示词 ${regeneratingIndex + 1}，通常需要十几秒…`
              : '正在生成 3 份提示词与 3 条推荐语，通常需要十几秒…'}
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-3">
        {state.prompts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--wb-border-strong)] px-4 py-4 text-center text-xs text-[var(--wb-text-muted)]">
            还没有提示词。点击「一键生成提示词」，将在这里出现 3 份可编辑的提示词，每份各带 1
            条两行推荐语。
          </p>
        ) : (
          state.prompts.map((p, i) => {
            const over = p.text.length > MAX_PROMPT_LENGTH
            return (
              <article
                key={p.id ?? i}
                className="wb-card p-3.5"
                data-testid={`prompt-card-${i + 1}`}
                aria-label={`提示词 ${i + 1}`}
              >
                <div className="mb-2 flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--wb-primary-soft)] text-[11px] font-semibold text-[var(--wb-primary)]">
                    {i + 1}
                  </span>
                  <span className="text-sm font-medium">提示词 {i + 1}</span>
                  <div className="ml-auto flex items-center gap-2">
                    <span className="text-[11px] text-[var(--wb-text-faint)]">
                      → 买家秀组 {i + 1} · 模板 {i + 1}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={regeneratingIndex === i}
                      disabled={!canRegenerateOne}
                      icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                      onClick={() => onRegeneratePrompt(i as 0 | 1 | 2)}
                      data-testid={`prompt-regenerate-${i + 1}`}
                    >
                      重新生成
                    </Button>
                  </div>
                </div>
                <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    aria-label={`提示词 ${i + 1} 场景`}
                    className="wb-input h-8 py-0 text-xs"
                    placeholder="场景简述"
                    disabled={generating}
                    value={p.scene}
                    onChange={(e) => onPromptChange(i, { scene: e.target.value })}
                  />
                  <input
                    aria-label={`提示词 ${i + 1} 人物`}
                    className="wb-input h-8 py-0 text-xs"
                    placeholder="人物简述"
                    disabled={generating}
                    value={p.person}
                    onChange={(e) => onPromptChange(i, { person: e.target.value })}
                  />
                </div>
                <textarea
                  aria-label={`提示词 ${i + 1} 内容`}
                  className="wb-input min-h-[96px] leading-relaxed"
                  disabled={generating}
                  value={p.text}
                  onChange={(e) => onPromptChange(i, { text: e.target.value })}
                />
                <div className="mt-1 flex justify-between text-[11px] text-[var(--wb-text-faint)]">
                  <span>可直接修改，修改后用于本组图片生成</span>
                  <span className={over ? 'text-[var(--wb-danger)]' : undefined}>
                    {p.text.length} / {MAX_PROMPT_LENGTH}
                  </span>
                </div>

                {/* 每份提示词各带 1 条推荐语：渲染在对应模板（帧）的文字蒙版区域内 */}
                <div className="mt-2.5 border-t border-[var(--wb-border)] pt-2.5">
                  <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <Type className="h-3.5 w-3.5 text-[var(--wb-primary)]" aria-hidden="true" />
                    <label htmlFor={`prompt-tagline-${i}`} className="text-xs font-medium">
                      推荐语 {i + 1}
                    </label>
                    <span className="text-[11px] text-[var(--wb-text-faint)]">
                      显示在模板 {i + 1}（第 {i + 1} 帧）的文字蒙版区域 · 两行 · 每行 8–12 字 · 共
                      16–24 字
                    </span>
                  </div>
                  <TaglineEditor
                    id={`prompt-tagline-${i}`}
                    testIdPrefix={`prompt-tagline-${i + 1}`}
                    ariaLabel={`提示词 ${i + 1} 推荐语`}
                    value={p.tagline}
                    onChange={(v) => onPromptChange(i, { tagline: v })}
                    disabled={generating}
                  />
                </div>
              </article>
            )
          })
        )}
      </div>
    </section>
  )
}
