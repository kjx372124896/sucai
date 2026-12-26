import { useMemo } from 'react'
import { Sparkles, Square, Wand2 } from 'lucide-react'
import type { ProjectState, PromptDraft } from '@shared/contracts'
import {
  useSettingsStore,
  type PublicImageProvider,
  type PublicTextProvider
} from '../../stores/settings-store'
import { Button } from '../ui/Button'
import { Field, InlineError, SectionHeading } from '../ui/Field'

const MAX_PROMPT_LENGTH = 4000

export type PromptPanelProps = {
  state: ProjectState
  disabled?: boolean
  onTextProviderChange: (providerId: string) => void
  onImageProviderChange: (providerId: string) => void
  onExtraInstructionChange: (value: string) => void
  onGeneratePrompts: () => void
  onCancelPrompts: () => void
  onPromptChange: (
    index: number,
    patch: Partial<Pick<PromptDraft, 'scene' | 'person' | 'text'>>
  ) => void
}

export function PromptPanel({
  state,
  disabled = false,
  onTextProviderChange,
  onImageProviderChange,
  onExtraInstructionChange,
  onGeneratePrompts,
  onCancelPrompts,
  onPromptChange
}: PromptPanelProps): React.JSX.Element {
  const allProviders = useSettingsStore((s) => s.settings.providers)
  const textProviders = useMemo(
    () => allProviders.filter((p): p is PublicTextProvider => p.kind === 'text'),
    [allProviders]
  )
  const imageProviders = useMemo(
    () => allProviders.filter((p): p is PublicImageProvider => p.kind === 'image'),
    [allProviders]
  )
  const defaultText = useSettingsStore((s) => s.settings.defaultTextProviderId)
  const defaultImage = useSettingsStore((s) => s.settings.defaultImageProviderId)

  const textValue =
    state.settings.textProviderId &&
    textProviders.some((p) => p.id === state.settings.textProviderId)
      ? state.settings.textProviderId
      : defaultText && textProviders.some((p) => p.id === defaultText)
        ? defaultText
        : (textProviders[0]?.id ?? '')
  const imageValue =
    state.settings.imageProviderId &&
    imageProviders.some((p) => p.id === state.settings.imageProviderId)
      ? state.settings.imageProviderId
      : defaultImage && imageProviders.some((p) => p.id === defaultImage)
        ? defaultImage
        : (imageProviders[0]?.id ?? '')

  const generating = state.promptRun.status === 'generating'
  const hasRefs = state.productRefs.length > 0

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
        description="用文本模型一次生成 3 份场景与人物互不相同的四宫格买家秀提示词，可逐份编辑。"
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
            正在生成 3 份提示词，通常需要十几秒…
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-3">
        {state.prompts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--wb-border-strong)] px-4 py-4 text-center text-xs text-[var(--wb-text-muted)]">
            还没有提示词。点击「一键生成提示词」，将在这里出现 3 份可编辑的提示词。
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
                  <span className="ml-auto text-[11px] text-[var(--wb-text-faint)]">
                    → 买家秀组 {i + 1} · 模板 {i + 1}
                  </span>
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
              </article>
            )
          })
        )}
      </div>
    </section>
  )
}
