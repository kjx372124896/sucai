import { create } from 'zustand'
import type { PublicProviderConfig } from '@shared/contracts'
import type { PublicSettings } from '@shared/ipc-contract'
import { getBridge, ipcErrorMessage } from '../lib/bridge'

type SettingsStoreState = {
  settings: PublicSettings
  loaded: boolean
  error?: string
  load(): Promise<void>
  setSettings(settings: PublicSettings): void
}

const EMPTY: PublicSettings = { providers: [] }

/** 供应商设置（不含密钥）在渲染进程中的共享缓存。 */
export const useSettingsStore = create<SettingsStoreState>((set) => ({
  settings: EMPTY,
  loaded: false,
  error: undefined,

  async load(): Promise<void> {
    try {
      const settings = await getBridge().settings.getPublic()
      set({ settings, loaded: true, error: undefined })
    } catch (err) {
      set({ error: ipcErrorMessage(err), loaded: true })
    }
  },

  setSettings(settings: PublicSettings): void {
    set({ settings, loaded: true, error: undefined })
  }
}))

export type PublicTextProvider = Extract<PublicProviderConfig, { kind: 'text' }>
export type PublicImageProvider = Extract<PublicProviderConfig, { kind: 'image' }>

export function selectTextProviders(s: SettingsStoreState): PublicTextProvider[] {
  return s.settings.providers.filter((p): p is PublicTextProvider => p.kind === 'text')
}

export function selectImageProviders(s: SettingsStoreState): PublicImageProvider[] {
  return s.settings.providers.filter((p): p is PublicImageProvider => p.kind === 'image')
}
