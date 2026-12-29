import { app, BrowserWindow, Menu, shell } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerIpc } from './ipc/register'
import { handleMediaProtocol, registerMediaScheme } from './media-protocol'
import { isAllowedNavigationUrl } from './navigation'
import { createElectronSafeStorageCipher, createSettingsStore } from './settings-store'
import { createProviderRegistry } from './providers/registry'
import { createDialogPathStore } from './dialog-paths'
import { createAssetStore } from './storage/asset-store'
import { createProjectStore } from './storage/project-store'
import { createTemplateLibrary } from './storage/template-library'
import { createTaskManager } from './task-manager'
import { migrateLegacyUserData } from './user-data'
import type { TaskUpdate } from '@shared/ipc-contract'

const isDev = !app.isPackaged

// E2E / 自动化测试可通过环境变量指定隔离的数据目录
if (process.env['WORKBENCH_USER_DATA']) {
  app.setPath('userData', process.env['WORKBENCH_USER_DATA'])
} else {
  // 应用由「图片工作台」改名为「素材工作台」：把旧数据目录迁移到新名称下，保留已有模板、历史与供应商配置
  migrateLegacyUserData(app.getPath('appData'))
}

// 与 electron-builder appId 保持一致，让 Windows 任务栏使用应用自身图标而非 Electron 默认图标
if (process.platform === 'win32') app.setAppUserModelId('com.yingce.image-workbench')

// 自定义协议必须在 app ready 之前注册权限
registerMediaScheme()

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    title: '素材工作台',
    // 窗口标题栏与任务栏图标：开发时读项目 build/icon.png，打包后读 asar 内的 build/icon.png
    icon: join(__dirname, '../../build/icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#f5f5f4',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // 禁止打开新窗口与导航到外部地址
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  const devUrl = isDev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  const appFileUrl = pathToFileURL(join(__dirname, '../renderer/index.html')).href
  mainWindow.webContents.on('will-navigate', (event, url) => {
    // 只允许停留在应用入口页面：其它 file:// 页面（如误拖入的文件）或外部地址一律拒绝
    if (!isAllowedNavigationUrl(url, { appFileUrl, devUrl })) {
      event.preventDefault()
    }
  })

  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  // 不显示原生菜单栏（File/Edit/View/Window），返回操作由界面左上角「返回上一级」完成
  Menu.setApplicationMenu(null)

  const baseDir = app.getPath('userData')
  const projectsRoot = join(baseDir, 'projects')
  const templatesRoot = join(baseDir, 'templates')

  const projectStore = createProjectStore(baseDir)
  const assetStore = createAssetStore(baseDir, projectStore)
  const dialogPaths = createDialogPathStore(baseDir)
  const templateLibrary = createTemplateLibrary(templatesRoot)
  const settingsStore = createSettingsStore(baseDir, createElectronSafeStorageCipher())
  const registry = createProviderRegistry(settingsStore)
  const taskManager = createTaskManager({
    generateImage: async (providerId, _taskId, input, signal) => {
      const provider = await registry.getImageProvider(providerId)
      return provider.generate(input, signal)
    },
    notify: (update: TaskUpdate) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('task:update', update)
      }
    }
  })

  handleMediaProtocol({ projectsRoot, templatesRoot })
  registerIpc({
    getWindow: () => mainWindow,
    projectStore,
    assetStore,
    dialogPaths,
    templateLibrary,
    settingsStore,
    registry,
    taskManager
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
