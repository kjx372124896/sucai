import type { PublicProviderConfig } from '@shared/contracts'

export type ProviderSettingsLike = {
  providers?: PublicProviderConfig[]
  defaultTextProviderId?: string
  defaultImageProviderId?: string
}

/**
 * 统一的「当前生效供应商」解析，界面下拉框与控制器共用，保证显示与请求一致：
 * 项目显式选择（仍存在）→ 设置里的默认（仍存在）→ 同类型第一个供应商。
 * 若提供了 providers 但列表中已没有该类型供应商，则返回 undefined。
 * providers 缺省表示调用方不知道完整列表（仅提供默认值的旧调用方），此时直接信任给定 ID。
 */
export function resolveProviderId(
  kind: 'text' | 'image',
  projectProviderId: string | undefined,
  settings: ProviderSettingsLike
): string | undefined {
  const providers = settings.providers
  const candidates = providers ? providers.filter((p) => p.kind === kind) : []
  const isValid = (id: string | undefined): id is string =>
    typeof id === 'string' && id.length > 0 && (!providers || candidates.some((p) => p.id === id))
  const preferred =
    kind === 'text' ? settings.defaultTextProviderId : settings.defaultImageProviderId

  if (isValid(projectProviderId)) return projectProviderId
  if (isValid(preferred)) return preferred
  return providers ? candidates[0]?.id : undefined
}
