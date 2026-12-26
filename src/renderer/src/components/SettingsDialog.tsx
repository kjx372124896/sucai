import { useEffect, useState } from 'react'
import { KeyRound, Plus, Trash2 } from 'lucide-react'
import type {
  ProviderInput,
  ProviderProtocol,
  ProviderSaveInput,
  PublicProviderConfig
} from '@shared/contracts'
import { isSquareSize } from '@shared/schemas'
import { getBridge, ipcErrorMessage } from '../lib/bridge'
import { cn } from '../lib/cn'
import { useSettingsStore } from '../stores/settings-store'
import { Button, IconButton } from './ui/Button'
import { Badge, Field, InlineError } from './ui/Field'
import { Modal } from './ui/Modal'
import { toast } from './ui/Toast'

export type ThemeMode = 'system' | 'light' | 'dark'

type Draft = {
  id: string
  protocol: ProviderProtocol
  name: string
  baseUrl: string
  model: string
  apiKeyInput: string
  hasApiKey: boolean
  clearKey: boolean
  supportsImages: boolean
  supportsReferences: boolean
  defaultSize: string
  customSize: boolean
}

const SIZE_PRESETS = ['1:1', '1024x1024', '1536x1536', '2048x2048']

const PROTOCOL_OPTIONS: Array<{ value: ProviderProtocol; label: string }> = [
  { value: 'openai-chat', label: '文本 · OpenAI Chat（/chat/completions）' },
  { value: 'openai-images', label: '图片 · OpenAI Images（/images/*）' },
  { value: 'openai-chat-image', label: '图片 · OpenAI Chat Image（对话接口返回图片）' }
]

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]

function makeId(): string {
  return `prov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function fromPublic(p: PublicProviderConfig): Draft {
  const base: Draft = {
    id: p.id,
    protocol: p.protocol,
    name: p.name,
    baseUrl: p.baseUrl,
    model: p.model,
    apiKeyInput: '',
    hasApiKey: p.hasApiKey,
    clearKey: false,
    supportsImages: false,
    supportsReferences: false,
    defaultSize: '1024x1024',
    customSize: false
  }
  if (p.protocol === 'openai-chat') return { ...base, supportsImages: p.supportsImages }
  if (p.protocol === 'openai-images') {
    return {
      ...base,
      defaultSize: p.defaultSize,
      customSize: !SIZE_PRESETS.includes(p.defaultSize)
    }
  }
  return { ...base, supportsReferences: p.supportsReferences }
}

function newDraft(kind: 'text' | 'image'): Draft {
  return {
    id: makeId(),
    protocol: kind === 'text' ? 'openai-chat' : 'openai-images',
    name: '',
    baseUrl: 'https://api.openai.com/v1',
    model: '',
    apiKeyInput: '',
    hasApiKey: false,
    clearKey: false,
    supportsImages: false,
    supportsReferences: false,
    defaultSize: '1024x1024',
    customSize: false
  }
}

function isProtocolImage(protocol: ProviderProtocol): boolean {
  return protocol === 'openai-images' || protocol === 'openai-chat-image'
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function toProviderInput(d: Draft): ProviderInput {
  const common = {
    id: d.id,
    name: d.name.trim(),
    baseUrl: d.baseUrl.trim(),
    model: d.model.trim(),
    ...(d.clearKey
      ? { apiKey: null }
      : d.apiKeyInput.trim()
        ? { apiKey: d.apiKeyInput.trim() }
        : {})
  }
  if (d.protocol === 'openai-chat') {
    return { ...common, kind: 'text', protocol: 'openai-chat', supportsImages: d.supportsImages }
  }
  if (d.protocol === 'openai-images') {
    return {
      ...common,
      kind: 'image',
      protocol: 'openai-images',
      defaultSize: d.customSize ? d.defaultSize.trim() : d.defaultSize
    }
  }
  return {
    ...common,
    kind: 'image',
    protocol: 'openai-chat-image',
    supportsReferences: d.supportsReferences
  }
}

export type SettingsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  theme: ThemeMode
  onThemeChange: (theme: ThemeMode) => void
}

export function SettingsDialog({
  open,
  onOpenChange,
  theme,
  onThemeChange
}: SettingsDialogProps): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings)
  const setSettings = useSettingsStore((s) => s.setSettings)

  const [drafts, setDrafts] = useState<Draft[]>([])
  const [defaultTextId, setDefaultTextId] = useState('')
  const [defaultImageId, setDefaultImageId] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setDrafts(settings.providers.map(fromPublic))
    setDefaultTextId(settings.defaultTextProviderId ?? '')
    setDefaultImageId(settings.defaultImageProviderId ?? '')
    setError(undefined)
  }, [open, settings])

  const updateDraft = (id: string, patch: Partial<Draft>): void => {
    setDrafts((list) => list.map((d) => (d.id === id ? { ...d, ...patch } : d)))
  }

  const removeDraft = (id: string): void => {
    setDrafts((list) => list.filter((d) => d.id !== id))
    if (defaultTextId === id) setDefaultTextId('')
    if (defaultImageId === id) setDefaultImageId('')
  }

  const textDrafts = drafts.filter((d) => d.protocol === 'openai-chat')
  const imageDrafts = drafts.filter((d) => isProtocolImage(d.protocol))

  const validate = (): string | undefined => {
    for (const d of drafts) {
      const label = d.name.trim() || '未命名供应商'
      if (!d.name.trim()) return '请填写供应商名称'
      if (!isHttpUrl(d.baseUrl.trim()))
        return `「${label}」的 Base URL 必须是 http:// 或 https:// 地址`
      if (!d.model.trim()) return `「${label}」的模型名不能为空`
      if (d.protocol === 'openai-images') {
        const size = d.customSize ? d.defaultSize.trim() : d.defaultSize
        if (!isSquareSize(size)) {
          return `「${label}」的图片尺寸必须为方形：1:1 或 W×W（如 1024x1024）`
        }
      }
    }
    return undefined
  }

  const handleSave = async (): Promise<void> => {
    const invalid = validate()
    if (invalid) {
      setError(invalid)
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      const payload: ProviderSaveInput = {
        providers: drafts.map(toProviderInput),
        ...(defaultTextId ? { defaultTextProviderId: defaultTextId } : {}),
        ...(defaultImageId ? { defaultImageProviderId: defaultImageId } : {})
      }
      await getBridge().settings.save(payload)
      const fresh = await getBridge().settings.getPublic()
      setSettings(fresh)
      toast('success', '设置已保存')
      onOpenChange(false)
    } catch (err) {
      setError(ipcErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!saving) onOpenChange(o)
      }}
      title="设置"
      description="配置文本与图片模型供应商。API Key 仅保存在本机并由系统安全存储加密，不会回显。"
      size="lg"
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            取消
          </Button>
          <Button variant="primary" onClick={() => void handleSave()} loading={saving}>
            保存设置
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-label="外观与默认">
          <div>
            <span className="mb-1 block text-xs font-medium text-[var(--wb-text-muted)]">外观</span>
            <div
              className="inline-flex w-full rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)] p-0.5"
              role="group"
              aria-label="外观主题"
            >
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={theme === opt.value}
                  onClick={() => onThemeChange(opt.value)}
                  className={cn(
                    'h-7 flex-1 rounded-md px-2 text-xs font-medium transition-colors',
                    theme === opt.value
                      ? 'bg-[var(--wb-surface)] text-[var(--wb-text)] shadow-[var(--wb-shadow-sm)]'
                      : 'text-[var(--wb-text-muted)] hover:text-[var(--wb-text)]'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <Field label="默认文本模型" htmlFor="default-text-provider">
            <select
              id="default-text-provider"
              className="wb-input"
              value={textDrafts.some((d) => d.id === defaultTextId) ? defaultTextId : ''}
              onChange={(e) => setDefaultTextId(e.target.value)}
            >
              <option value="">未设置</option>
              {textDrafts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name || d.model || '未命名文本模型'}
                </option>
              ))}
            </select>
          </Field>
          <Field label="默认图片模型" htmlFor="default-image-provider">
            <select
              id="default-image-provider"
              className="wb-input"
              value={imageDrafts.some((d) => d.id === defaultImageId) ? defaultImageId : ''}
              onChange={(e) => setDefaultImageId(e.target.value)}
            >
              <option value="">未设置</option>
              {imageDrafts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name || d.model || '未命名图片模型'}
                </option>
              ))}
            </select>
          </Field>
        </section>

        <section aria-label="供应商列表" className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">模型供应商</h3>
            <div className="flex gap-2">
              <Button
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => setDrafts((l) => [...l, newDraft('text')])}
              >
                添加文本模型
              </Button>
              <Button
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => setDrafts((l) => [...l, newDraft('image')])}
              >
                添加图片模型
              </Button>
            </div>
          </div>

          {drafts.length === 0 && (
            <div className="rounded-lg border border-dashed border-[var(--wb-border-strong)] px-4 py-6 text-center text-xs text-[var(--wb-text-muted)]">
              还没有供应商。先添加一个文本模型和一个图片模型，再回到工作台生成提示词与买家秀。
            </div>
          )}

          {drafts.map((d, idx) => {
            const prefix = `provider-${idx}`
            return (
              <div
                key={d.id}
                className="rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)]/60 p-4"
                data-testid="provider-card"
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge tone={d.protocol === 'openai-chat' ? 'primary' : 'neutral'}>
                      {d.protocol === 'openai-chat' ? '文本模型' : '图片模型'}
                    </Badge>
                    <span className="text-sm font-medium">
                      {d.name.trim() || `供应商 ${idx + 1}`}
                    </span>
                    {d.hasApiKey && !d.clearKey && (
                      <Badge tone="success">
                        <KeyRound className="h-3 w-3" aria-hidden="true" />
                        已配置密钥
                      </Badge>
                    )}
                  </div>
                  <IconButton
                    label={`删除供应商 ${d.name || idx + 1}`}
                    onClick={() => removeDraft(d.id)}
                    className="hover:bg-[var(--wb-danger-soft)] hover:text-[var(--wb-danger)]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="名称" htmlFor={`${prefix}-name`}>
                    <input
                      id={`${prefix}-name`}
                      className="wb-input"
                      value={d.name}
                      placeholder="例如：OpenAI 文本 / 我的网关"
                      onChange={(e) => updateDraft(d.id, { name: e.target.value })}
                    />
                  </Field>
                  <Field label="协议" htmlFor={`${prefix}-protocol`}>
                    <select
                      id={`${prefix}-protocol`}
                      className="wb-input"
                      value={d.protocol}
                      onChange={(e) =>
                        updateDraft(d.id, { protocol: e.target.value as ProviderProtocol })
                      }
                    >
                      {PROTOCOL_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label="Base URL"
                    htmlFor={`${prefix}-baseUrl`}
                    hint="例如 https://api.openai.com/v1，将自动拼接接口路径"
                  >
                    <input
                      id={`${prefix}-baseUrl`}
                      className="wb-input"
                      value={d.baseUrl}
                      placeholder="https://api.example.com/v1"
                      onChange={(e) => updateDraft(d.id, { baseUrl: e.target.value })}
                    />
                  </Field>
                  <Field label="模型名" htmlFor={`${prefix}-model`}>
                    <input
                      id={`${prefix}-model`}
                      className="wb-input"
                      value={d.model}
                      placeholder="例如 gpt-4o / gpt-image-1"
                      onChange={(e) => updateDraft(d.id, { model: e.target.value })}
                    />
                  </Field>
                  <Field
                    label="API Key"
                    htmlFor={`${prefix}-apiKey`}
                    className="sm:col-span-2"
                    hint={
                      d.clearKey
                        ? '保存后将清除已存密钥'
                        : d.hasApiKey
                          ? '已配置密钥：留空保持不变，输入新值则替换'
                          : '密钥仅保存在本机，不会回显'
                    }
                  >
                    <div className="flex items-center gap-2">
                      <input
                        id={`${prefix}-apiKey`}
                        type="password"
                        autoComplete="new-password"
                        className="wb-input"
                        value={d.apiKeyInput}
                        disabled={d.clearKey}
                        placeholder={d.hasApiKey ? '••••••••（已配置）' : '输入 API Key'}
                        onChange={(e) => updateDraft(d.id, { apiKeyInput: e.target.value })}
                      />
                      {d.hasApiKey && (
                        <label className="flex shrink-0 items-center gap-1.5 text-xs text-[var(--wb-text-muted)]">
                          <input
                            type="checkbox"
                            className="wb-checkbox"
                            checked={d.clearKey}
                            onChange={(e) => updateDraft(d.id, { clearKey: e.target.checked })}
                          />
                          清除密钥
                        </label>
                      )}
                    </div>
                  </Field>

                  {d.protocol === 'openai-chat' && (
                    <label className="flex items-start gap-2 text-xs text-[var(--wb-text)] sm:col-span-2">
                      <input
                        type="checkbox"
                        className="wb-checkbox mt-0.5"
                        checked={d.supportsImages}
                        onChange={(e) => updateDraft(d.id, { supportsImages: e.target.checked })}
                      />
                      <span>
                        支持图片输入
                        <span className="block text-[11px] text-[var(--wb-text-faint)]">
                          开启后生成提示词时会把商品参考图随消息一起发送，帮助模型准确描述商品外观
                        </span>
                      </span>
                    </label>
                  )}

                  {d.protocol === 'openai-images' && (
                    <Field
                      label="默认输出尺寸"
                      htmlFor={`${prefix}-size`}
                      className="sm:col-span-2"
                      hint="图片模型输出必须为 1:1 方形，非方形尺寸不可用"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          id={`${prefix}-size`}
                          className="wb-input w-auto"
                          value={d.customSize ? '__custom__' : d.defaultSize}
                          onChange={(e) => {
                            if (e.target.value === '__custom__')
                              updateDraft(d.id, { customSize: true })
                            else
                              updateDraft(d.id, { customSize: false, defaultSize: e.target.value })
                          }}
                        >
                          {SIZE_PRESETS.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                          <option value="__custom__">自定义 W×W…</option>
                        </select>
                        {d.customSize && (
                          <input
                            aria-label="自定义方形尺寸"
                            className="wb-input w-40"
                            value={d.defaultSize}
                            placeholder="1024x1024"
                            onChange={(e) => updateDraft(d.id, { defaultSize: e.target.value })}
                          />
                        )}
                        {d.customSize && !isSquareSize(d.defaultSize) && (
                          <span className="text-xs text-[var(--wb-danger)]">
                            必须为方形，如 1024x1024
                          </span>
                        )}
                      </div>
                    </Field>
                  )}

                  {d.protocol === 'openai-chat-image' && (
                    <label className="flex items-start gap-2 text-xs text-[var(--wb-text)] sm:col-span-2">
                      <input
                        type="checkbox"
                        className="wb-checkbox mt-0.5"
                        checked={d.supportsReferences}
                        onChange={(e) =>
                          updateDraft(d.id, { supportsReferences: e.target.checked })
                        }
                      />
                      <span>
                        支持参考图输入
                        <span className="block text-[11px] text-[var(--wb-text-faint)]">
                          开启后会把商品参考图以 image_url 形式随提示词一起发送
                        </span>
                      </span>
                    </label>
                  )}
                </div>
              </div>
            )
          })}
        </section>

        <InlineError message={error} />
      </div>
    </Modal>
  )
}
