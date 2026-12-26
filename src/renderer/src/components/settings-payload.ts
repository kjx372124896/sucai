import type { ProviderInput, ProviderSaveInput } from '@shared/contracts'

/**
 * 组装保存设置请求：默认供应商只有在仍存在且类型匹配时才会发送。
 * 与下拉框的显示规则一致（例如把默认文本模型的协议改成图片后，下拉框显示「未设置」，请求里也不再携带旧 ID），
 * 避免主进程因「默认供应商不存在或类型不匹配」拒绝整份设置。
 */
export function buildSettingsSavePayload(
  providers: ProviderInput[],
  defaultTextId: string,
  defaultImageId: string
): ProviderSaveInput {
  const textDefault = providers.find((p) => p.id === defaultTextId && p.kind === 'text')
  const imageDefault = providers.find((p) => p.id === defaultImageId && p.kind === 'image')
  return {
    providers,
    ...(textDefault ? { defaultTextProviderId: defaultTextId } : {}),
    ...(imageDefault ? { defaultImageProviderId: defaultImageId } : {})
  }
}
