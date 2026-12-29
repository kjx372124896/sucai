import { copyFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import type { ProjectState } from '@shared/contracts'
import {
  IPC,
  isSafeRelativePath,
  validateIpcInput,
  type GenerateImageRequest,
  type GeneratePromptsRequest,
  type ImportImagesResult,
  type SaveAsResult,
  type SaveBytesInput,
  type SettingsSaveInput
} from '@shared/ipc-contract'
import {
  buildPromptSystemInstruction,
  buildPromptUserText,
  createPromptPlans,
  detectUsedPromptAngles,
  detectUsedPromptScenes,
  promptHasPerson
} from '@shared/schemas'
import { extForImageMime } from '../providers/http'
import type { ProviderRegistry } from '../providers/registry'
import type { SettingsStore } from '../settings-store'
import type { DialogPathStore } from '../dialog-paths'
import type { AssetStore } from '../storage/asset-store'
import { resolveWithinRoot } from '../storage/media-path'
import type { ProjectStore } from '../storage/project-store'
import type { TemplateLibrary } from '../storage/template-library'
import type { TaskManager } from '../task-manager'

export type IpcContext = {
  getWindow: () => BrowserWindow | null
  projectStore: ProjectStore
  assetStore: AssetStore
  dialogPaths: DialogPathStore
  templateLibrary: TemplateLibrary
  settingsStore: SettingsStore
  registry: ProviderRegistry
  taskManager: TaskManager
}

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const TEMPLATE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp'])

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err)
}

/** 每个 handler 先经 Zod 校验入参，再调用主进程服务。 */
export function registerIpc(ctx: IpcContext): void {
  function handle<T, R>(
    channel: string,
    fn: (payload: T, event: IpcMainInvokeEvent) => Promise<R> | R
  ): void {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, payload) => {
      // 只接受主窗口主文档发来的请求（防止被替换/嵌入的其它文档调用预加载桥）
      const win = ctx.getWindow()
      if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        !event.senderFrame ||
        event.senderFrame !== win.webContents.mainFrame
      ) {
        throw new Error('拒绝来自不受信任页面的请求')
      }
      const data = validateIpcInput<T>(channel, payload)
      return fn(data, event)
    })
  }

  /* ---------------- projects ---------------- */

  handle(IPC.projectsList, () => ctx.projectStore.list())

  handle<{ name: string }, ProjectState>(IPC.projectsCreate, ({ name }) =>
    ctx.projectStore.create(name)
  )

  handle<{ id: string }, ProjectState>(IPC.projectsOpen, ({ id }) => ctx.projectStore.open(id))

  handle<{ id: string; state: ProjectState }, void>(IPC.projectsSave, async ({ id, state }) => {
    if (state.id !== id) throw new Error('项目状态与项目 ID 不一致')
    await ctx.projectStore.save(id, state)
  })

  handle<{ id: string; name: string }, ProjectState>(IPC.projectsRename, ({ id, name }) =>
    ctx.projectStore.rename(id, name)
  )

  handle<{ id: string }, void>(IPC.projectsDelete, ({ id }) => ctx.projectStore.remove(id))

  /* ---------------- assets ---------------- */

  handle<
    {
      projectId: string
      role: 'product' | 'template'
      source: 'dialog' | 'drop'
      paths?: string[]
    },
    ImportImagesResult
  >(IPC.assetsImportImages, async (input) => {
    let paths: string[]
    if (input.source === 'dialog') {
      const lastDir = await ctx.dialogPaths.getLastDir(input.role)
      const title =
        input.role === 'product'
          ? '导入商品参考图'
          : input.role === 'template'
            ? '选择模板图'
            : '选择本组图片'
      const options: Electron.OpenDialogOptions = {
        title,
        ...(lastDir ? { defaultPath: lastDir } : {}),
        properties: input.role === 'template' ? ['openFile'] : ['openFile', 'multiSelections'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      }
      const win = ctx.getWindow() ?? BrowserWindow.getFocusedWindow()
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      if (result.canceled) return { imported: [], errors: [] }
      paths = result.filePaths
      const first = paths[0]
      if (first) await ctx.dialogPaths.rememberFile(input.role, first)
    } else {
      paths = input.paths ?? []
    }
    const imported: ImportImagesResult['imported'] = []
    const errors: ImportImagesResult['errors'] = []
    for (const p of paths) {
      try {
        imported.push(await ctx.assetStore.importImage(input.projectId, p, { role: input.role }))
      } catch (err) {
        errors.push({ path: p, error: errorMessage(err) })
      }
    }
    return { imported, errors }
  })

  handle<SaveBytesInput, Awaited<ReturnType<AssetStore['saveBytes']>>>(
    IPC.assetsSaveBytes,
    (input) => {
      const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes)
      return ctx.assetStore.saveBytes(input.projectId, bytes, input.ext, input.dest, input.name)
    }
  )

  /* ---------------- templates ---------------- */

  handle(IPC.templatesFindByHash, ({ hash }: { hash: string }) =>
    ctx.templateLibrary.findByHash(hash)
  )

  handle<
    {
      projectId: string
      assetPath: string
      masks: Parameters<TemplateLibrary['saveMasks']>[1]
      textMask?: Parameters<TemplateLibrary['saveMasks']>[2]
    },
    unknown
  >(IPC.templatesUpsert, async ({ projectId, assetPath, masks, textMask }) => {
    const project = await ctx.projectStore.open(projectId)
    const slot = project.templates.find((t) => t.media?.path === assetPath)
    if (!slot || !slot.media) throw new Error('项目中没有找到该模板图')
    if (!slot.media.sha256) throw new Error('模板图缺少哈希信息，请重新上传模板')
    const ext = extname(assetPath).slice(1).toLowerCase()
    if (!TEMPLATE_EXTS.has(ext)) throw new Error('不支持的模板图片格式')
    const imageBytes = await ctx.assetStore.readFileBytes(projectId, assetPath)
    const entry = await ctx.templateLibrary.upsertFromImage({
      hash: slot.media.sha256,
      name: slot.media.name,
      imageBytes,
      ext: ext as 'png' | 'jpg' | 'jpeg' | 'webp',
      width: slot.media.width,
      height: slot.media.height
    })
    await ctx.templateLibrary.saveMasks(entry.hash, masks, textMask)
    return (await ctx.templateLibrary.findByHash(entry.hash)) ?? entry
  })

  handle<{ hash: string; masks: Parameters<TemplateLibrary['saveMasks']>[1] }, void>(
    IPC.templatesSaveMasks,
    ({ hash, masks }) => ctx.templateLibrary.saveMasks(hash, masks)
  )

  handle(IPC.templatesList, () => ctx.templateLibrary.list())

  handle<{ id: string }, void>(IPC.templatesRemove, ({ id }) => ctx.templateLibrary.remove(id))

  /* ---------------- providers ---------------- */

  handle<GeneratePromptsRequest, unknown>(IPC.providersGeneratePrompts, async (input) => {
    const project = await ctx.projectStore.open(input.projectId)
    const provider = await ctx.registry.getTextProvider(input.providerId)

    const productImages: Array<{ bytes: Uint8Array; mimeType: string }> = []
    const names: string[] = []
    for (const ref of project.productRefs) {
      let bytes: Uint8Array
      try {
        bytes = await ctx.assetStore.readFileBytes(input.projectId, ref.path)
      } catch {
        throw new Error(`商品参考图文件缺失：${ref.name}`)
      }
      productImages.push({ bytes, mimeType: ref.mimeType })
      names.push(ref.name)
    }
    const extraInstruction = input.extraInstruction ?? project.settings.extraInstruction
    const regenerate = input.regenerateIndex !== undefined
    const existing = regenerate ? (input.existingPrompts ?? []) : []
    const count = regenerate ? 1 : 3
    const plans = createPromptPlans({
      count,
      avoidAngles: regenerate ? detectUsedPromptAngles(existing.map((p) => p.prompt)) : [],
      avoidScenes: regenerate ? detectUsedPromptScenes(existing.map((p) => p.scene)) : [],
      avoidHasPerson: regenerate ? existing.map((p) => promptHasPerson(p.person)) : []
    })
    const genInput = {
      promptSystem: buildPromptSystemInstruction(count),
      userText: buildPromptUserText({
        imageCount: project.productRefs.length,
        imageNames: names,
        extraInstruction,
        plans,
        regenerate,
        avoidPrompts: regenerate ? existing : undefined
      }),
      extraInstruction,
      productImages,
      expectedCount: count
    }
    const run = (signal: AbortSignal) => provider.generatePrompts(genInput, signal)
    try {
      if (input.taskId) {
        return await ctx.taskManager.startTask(input.taskId, input.providerId, 'text', (signal) =>
          run(signal)
        )
      }
      return await run(new AbortController().signal)
    } catch (err) {
      throw new Error(errorMessage(err))
    }
  })

  handle<GenerateImageRequest, Awaited<ReturnType<AssetStore['saveBytes']>>>(
    IPC.providersGenerateImage,
    async (input) => {
      const project = await ctx.projectStore.open(input.projectId)
      const cfg = await ctx.settingsStore.getProviderConfig(input.providerId)
      if (!cfg || cfg.kind !== 'image') throw new Error('未找到图片供应商，请先在设置中配置')
      const size = ctx.registry.resolveImageSize(cfg, input.size)
      // 提前校验供应商可用（缺少 API Key 等）
      await ctx.registry.getImageProvider(input.providerId)

      const referenceImages: Array<{ bytes: Uint8Array; mimeType: string; fileName: string }> = []
      for (const relPath of input.referencePaths) {
        const ref = project.productRefs.find((r) => r.path === relPath)
        let bytes: Uint8Array
        try {
          bytes = await ctx.assetStore.readFileBytes(input.projectId, relPath)
        } catch {
          throw new Error(`商品参考图文件缺失：${ref?.name ?? relPath}`)
        }
        referenceImages.push({
          bytes,
          mimeType: ref?.mimeType ?? 'image/png',
          fileName: ref?.name ?? basename(relPath)
        })
      }

      const imageInput = { prompt: input.prompt, referenceImages, size }
      const { bytes, mimeType } = await ctx.taskManager.startImageTask(
        input.taskId,
        input.providerId,
        imageInput
      )
      const ext = extForImageMime(mimeType)
      const saveExt = ext === 'gif' ? 'png' : (ext as 'png' | 'jpg' | 'webp')
      return ctx.assetStore.saveBytes(input.projectId, bytes, saveExt, 'assets')
    }
  )

  handle<{ taskId: string }, boolean>(IPC.providersCancelTask, ({ taskId }) =>
    ctx.taskManager.cancelTask(taskId)
  )

  /* ---------------- settings ---------------- */

  handle(IPC.settingsGetPublic, () => ctx.settingsStore.getPublic())

  handle<SettingsSaveInput, void>(IPC.settingsSave, (input) => ctx.settingsStore.save(input))

  /* ---------------- files ---------------- */

  handle<{ projectId: string; relativePath: string }, void>(
    IPC.filesRevealInFolder,
    async ({ projectId, relativePath }) => {
      if (!PROJECT_ID_RE.test(projectId) || !isSafeRelativePath(relativePath)) {
        throw new Error('非法的文件路径')
      }
      const full = resolveWithinRoot(ctx.projectStore.projectDir(projectId), relativePath)
      if (!full) throw new Error('非法的文件路径')
      shell.showItemInFolder(full)
    }
  )

  handle<{ projectId: string; relativePath: string; suggestedName?: string }, SaveAsResult>(
    IPC.filesSaveAs,
    async ({ projectId, relativePath, suggestedName }) => {
      if (!PROJECT_ID_RE.test(projectId) || !isSafeRelativePath(relativePath)) {
        throw new Error('非法的文件路径')
      }
      const full = resolveWithinRoot(ctx.projectStore.projectDir(projectId), relativePath)
      if (!full) throw new Error('非法的文件路径')
      const safeName =
        suggestedName && !/[\\/:*?"<>|]/.test(suggestedName) && !suggestedName.includes('..')
          ? suggestedName
          : basename(relativePath)
      const options: Electron.SaveDialogOptions = { title: '另存为', defaultPath: safeName }
      const win = ctx.getWindow()
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return { saved: false }
      await copyFile(full, result.filePath)
      return { saved: true, path: result.filePath }
    }
  )
}
