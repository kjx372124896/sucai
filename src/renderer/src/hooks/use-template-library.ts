import { useMemo } from 'react'
import type { TemplateMask } from '@shared/contracts'
import { getBridge } from '../lib/bridge'

export type TemplateLibraryApi = {
  findByHash: ReturnType<typeof getBridge>['templates']['findByHash']
  upsertMasks: (input: {
    projectId: string
    assetPath: string
    masks: TemplateMask[]
  }) => ReturnType<ReturnType<typeof getBridge>['templates']['upsert']>
  saveMasks: ReturnType<typeof getBridge>['templates']['saveMasks']
  list: ReturnType<typeof getBridge>['templates']['list']
  remove: ReturnType<typeof getBridge>['templates']['remove']
}

/** 本机模板库操作封装：按图片哈希复用蒙版，保存蒙版时同步更新模板库。 */
export function useTemplateLibrary(): TemplateLibraryApi {
  return useMemo(() => {
    const lib = getBridge().templates
    return {
      findByHash: lib.findByHash,
      upsertMasks: (input) => lib.upsert(input),
      saveMasks: lib.saveMasks,
      list: lib.list,
      remove: lib.remove
    }
  }, [])
}
