import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  IPC,
  TASK_UPDATE_EVENT,
  type GenerateImageRequest,
  type GeneratePromptsRequest,
  type SaveBytesInput,
  type TaskUpdate,
  type WorkbenchApi
} from '@shared/ipc-contract'

const invoke = <T>(channel: string, payload?: unknown): Promise<T> =>
  payload === undefined
    ? ipcRenderer.invoke(channel, undefined)
    : ipcRenderer.invoke(channel, payload)

const api: WorkbenchApi = {
  projects: {
    list: () => invoke(IPC.projectsList),
    create: (name) => invoke(IPC.projectsCreate, { name }),
    open: (id) => invoke(IPC.projectsOpen, { id }),
    saveState: (id, state) => invoke(IPC.projectsSave, { id, state }),
    rename: (id, name) => invoke(IPC.projectsRename, { id, name }),
    delete: (id) => invoke(IPC.projectsDelete, { id })
  },

  assets: {
    importImages: (projectId, role, source, paths) =>
      invoke(
        IPC.assetsImportImages,
        source === 'drop'
          ? { projectId, role, source, paths: paths ?? [] }
          : { projectId, role, source }
      ),
    saveBytes: (projectId, bytes, ext: SaveBytesInput['ext'], dest: SaveBytesInput['dest'], name) =>
      invoke(IPC.assetsSaveBytes, {
        projectId,
        bytes,
        ext,
        dest,
        ...(name ? { name } : {})
      }),
    getMediaUrl: (projectId, relativePath) =>
      `wb-media://project/${encodeURIComponent(projectId)}/${relativePath
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`,
    getFilePath: (file) => webUtils.getPathForFile(file)
  },

  templates: {
    findByHash: (hash) => invoke(IPC.templatesFindByHash, { hash }),
    upsert: (input) => invoke(IPC.templatesUpsert, input),
    saveMasks: (hash, masks) => invoke(IPC.templatesSaveMasks, { hash, masks }),
    list: () => invoke(IPC.templatesList),
    remove: (id) => invoke(IPC.templatesRemove, { id }),
    getImageUrl: (imageFile) => `wb-media://template/${encodeURIComponent(imageFile)}`
  },

  providers: {
    generatePrompts: (input: GeneratePromptsRequest) => invoke(IPC.providersGeneratePrompts, input),
    generateImage: (input: GenerateImageRequest) => invoke(IPC.providersGenerateImage, input),
    cancelTask: (taskId) => invoke(IPC.providersCancelTask, { taskId })
  },

  settings: {
    getPublic: () => invoke(IPC.settingsGetPublic),
    save: (input) => invoke(IPC.settingsSave, input)
  },

  files: {
    revealInFolder: (projectId, relativePath) =>
      invoke(IPC.filesRevealInFolder, { projectId, relativePath }),
    saveAs: (projectId, relativePath, suggestedName) =>
      invoke(IPC.filesSaveAs, {
        projectId,
        relativePath,
        ...(suggestedName ? { suggestedName } : {})
      })
  },

  onTaskUpdate: (cb: (update: TaskUpdate) => void): (() => void) => {
    const listener = (_event: unknown, update: TaskUpdate): void => cb(update)
    ipcRenderer.on(TASK_UPDATE_EVENT, listener)
    return () => {
      ipcRenderer.removeListener(TASK_UPDATE_EVENT, listener)
    }
  }
}

contextBridge.exposeInMainWorld('workbench', api)
