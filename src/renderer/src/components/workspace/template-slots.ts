import { isValidMask, type TemplateSlot } from '@shared/contracts'
import type { ImportedImage, TemplateLibraryEntry } from '@shared/ipc-contract'

export const REPLACE_TEMPLATE_CONFIRM_MESSAGE = '替换模板将清空该模板的蒙版配置'

/** 槽位已有图或已配置蒙版时，替换模板需要用户确认。 */
export function needsReplaceConfirm(slot: TemplateSlot): boolean {
  return Boolean(slot.media) || slot.masksConfigured || slot.masks.length > 0
}

/**
 * 计算上传/替换模板后的槽位状态：
 * - 模板库命中且蒙版合法 → 自动填入 3 个蒙版并标记已配置、记录 libraryEntryId；
 *   命中且文字蒙版合法时一并复用文字蒙版；
 * - 否则清空蒙版，等待用户进入蒙版编辑器配置（文字蒙版使用默认位置）。
 */
export function applyTemplateUpload(
  _previousSlot: TemplateSlot,
  index: 0 | 1 | 2,
  imported: ImportedImage,
  libraryHit: TemplateLibraryEntry | null
): TemplateSlot {
  const next: TemplateSlot = {
    index,
    media: imported.asset,
    masks: [],
    masksConfigured: false
  }
  if (libraryHit) next.libraryEntryId = libraryHit.id
  if (libraryHit && libraryHit.textMask && isValidMask(libraryHit.textMask)) {
    next.textMask = { ...libraryHit.textMask }
  }
  if (
    libraryHit &&
    Array.isArray(libraryHit.masks) &&
    libraryHit.masks.length === 3 &&
    libraryHit.masks.every((m) => isValidMask(m))
  ) {
    next.masks = libraryHit.masks.map((m) => ({ ...m }))
    next.masksConfigured = true
  }
  return next
}

/** 上传后未命中有效的模板库蒙版时，自动打开蒙版编辑器。 */
export function shouldAutoOpenMaskEditor(slot: TemplateSlot): boolean {
  return !slot.masksConfigured
}
