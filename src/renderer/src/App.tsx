import { useEffect, useState } from 'react'
import { LauncherHome } from './components/LauncherHome'
import { ProjectHome } from './components/ProjectHome'
import { SettingsDialog, type ThemeMode } from './components/SettingsDialog'
import { Toaster } from './components/ui/Toast'
import { Workspace } from './components/Workspace'
import { useProjectAutosave } from './hooks/use-project-autosave'
import { useProjectStore } from './stores/project-store'
import { useSettingsStore } from './stores/settings-store'

function readTheme(): ThemeMode {
  try {
    const v = localStorage.getItem('wb-theme')
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system'
  } catch {
    return 'system'
  }
}

export default function App(): React.JSX.Element {
  const view = useProjectStore((s) => s.view)
  const hasProject = useProjectStore((s) => s.currentProject !== null)
  const loadProjects = useProjectStore((s) => s.loadProjects)
  const loadSettings = useSettingsStore((s) => s.load)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [theme, setTheme] = useState<ThemeMode>(readTheme)

  useProjectAutosave()

  useEffect(() => {
    void loadProjects()
    void loadSettings()
  }, [loadProjects, loadSettings])

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'system') delete root.dataset.theme
    else root.dataset.theme = theme
    try {
      localStorage.setItem('wb-theme', theme)
    } catch {
      // 忽略存储失败
    }
  }, [theme])

  const openSettings = (): void => setSettingsOpen(true)

  return (
    <>
      {view === 'launcher' ? (
        <LauncherHome onOpenSettings={openSettings} />
      ) : view === 'workspace' && hasProject ? (
        <Workspace onOpenSettings={openSettings} />
      ) : (
        <ProjectHome onOpenSettings={openSettings} />
      )}
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        theme={theme}
        onThemeChange={setTheme}
      />
      <Toaster />
    </>
  )
}
