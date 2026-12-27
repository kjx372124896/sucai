import { describe, expect, it } from 'vitest'
import { IPC, validateIpcInput, type SaveBytesInput, type SettingsSaveInput } from './ipc-contract'

const validState = {
  schemaVersion: 1,
  id: 'proj-1',
  name: '项目',
  templates: [{}, {}, {}],
  groups: [{}, {}, {}]
}

const validMasks = [
  { x: 0.1, y: 0.1, width: 0.2, height: 0.2, radius: 0.1 },
  { x: 0.4, y: 0.1, width: 0.2, height: 0.2, radius: 0.1 },
  { x: 0.7, y: 0.1, width: 0.2, height: 0.2, radius: 0.1 }
]

describe('validateIpcInput', () => {
  it('accepts valid project inputs', () => {
    expect(validateIpcInput(IPC.projectsCreate, { name: '新项目' })).toEqual({ name: '新项目' })
    expect(validateIpcInput(IPC.projectsOpen, { id: 'proj-1' })).toEqual({ id: 'proj-1' })
    expect(validateIpcInput(IPC.projectsSave, { id: 'proj-1', state: validState })).toMatchObject({
      id: 'proj-1'
    })
    expect(validateIpcInput(IPC.projectsRename, { id: 'proj-1', name: '新名' })).toEqual({
      id: 'proj-1',
      name: '新名'
    })
    expect(validateIpcInput(IPC.projectsDelete, { id: 'proj-1' })).toEqual({ id: 'proj-1' })
    expect(validateIpcInput(IPC.projectsList, undefined)).toBeUndefined()
  })

  it('rejects path-like project ids and empty names', () => {
    expect(() => validateIpcInput(IPC.projectsOpen, { id: '../evil' })).toThrow(/IPC 参数无效/)
    expect(() => validateIpcInput(IPC.projectsCreate, { name: '   ' })).toThrow(/IPC 参数无效/)
    expect(() => validateIpcInput(IPC.projectsRename, { id: 'p1', name: '' })).toThrow(
      /IPC 参数无效/
    )
  })

  it('rejects malformed project state on save', () => {
    expect(() =>
      validateIpcInput(IPC.projectsSave, {
        id: 'p1',
        state: { ...validState, templates: [{}, {}] }
      })
    ).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.projectsSave, { id: 'p1', state: { ...validState, schemaVersion: 2 } })
    ).toThrow(/IPC 参数无效/)
    expect(() => validateIpcInput(IPC.projectsSave, { id: 'p1', state: 'nope' })).toThrow(
      /IPC 参数无效/
    )
  })

  it('validates assets.importImages dialog and drop payloads', () => {
    expect(
      validateIpcInput(IPC.assetsImportImages, {
        projectId: 'proj-1',
        role: 'product',
        source: 'dialog'
      })
    ).toMatchObject({ source: 'dialog' })
    expect(
      validateIpcInput(IPC.assetsImportImages, {
        projectId: 'proj-1',
        role: 'template',
        source: 'drop',
        paths: ['C:\\a.png']
      })
    ).toMatchObject({ paths: ['C:\\a.png'] })
    // drop 必须带非空字符串数组
    expect(() =>
      validateIpcInput(IPC.assetsImportImages, {
        projectId: 'proj-1',
        role: 'product',
        source: 'drop'
      })
    ).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.assetsImportImages, {
        projectId: 'proj-1',
        role: 'product',
        source: 'drop',
        paths: []
      })
    ).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.assetsImportImages, {
        projectId: 'proj-1',
        role: 'product',
        source: 'drop',
        paths: ['']
      })
    ).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.assetsImportImages, {
        projectId: 'proj-1',
        role: 'other',
        source: 'dialog'
      })
    ).toThrow(/IPC 参数无效/)
  })

  it('validates assets.saveBytes bytes, ext and dest', () => {
    const base = { projectId: 'proj-1', ext: 'png', dest: 'exports' }
    expect(
      validateIpcInput(IPC.assetsSaveBytes, { ...base, bytes: new ArrayBuffer(4) })
    ).toMatchObject(base)
    expect(
      validateIpcInput(IPC.assetsSaveBytes, { ...base, bytes: new Uint8Array(4), ext: 'gif' })
    ).toMatchObject({ ext: 'gif' })
    expect(
      validateIpcInput(IPC.assetsSaveBytes, {
        ...base,
        bytes: new Uint8Array(4),
        ext: 'jpg',
        name: 'a.jpg'
      })
    ).toMatchObject({ name: 'a.jpg' })
    expect(() => validateIpcInput(IPC.assetsSaveBytes, { ...base, bytes: 'hello' })).toThrow(
      /IPC 参数无效/
    )
    expect(() => validateIpcInput(IPC.assetsSaveBytes, { ...base, bytes: [1, 2, 3] })).toThrow(
      /IPC 参数无效/
    )
    expect(() =>
      validateIpcInput(IPC.assetsSaveBytes, { ...base, bytes: new Uint8Array(4), ext: 'exe' })
    ).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.assetsSaveBytes, { ...base, bytes: new Uint8Array(4), dest: '../x' })
    ).toThrow(/IPC 参数无效/)
  })

  it('validates template channels', () => {
    expect(validateIpcInput(IPC.templatesFindByHash, { hash: 'abc123' })).toEqual({
      hash: 'abc123'
    })
    expect(
      validateIpcInput(IPC.templatesSaveMasks, { hash: 'abc', masks: validMasks })
    ).toMatchObject({
      hash: 'abc'
    })
    expect(
      validateIpcInput(IPC.templatesUpsert, {
        projectId: 'proj-1',
        assetPath: 'assets/a.png',
        masks: validMasks,
        textMask: { x: 0.06, y: 0.8, width: 0.88, height: 0.16, radius: 0.25 }
      })
    ).toMatchObject({
      assetPath: 'assets/a.png',
      textMask: { x: 0.06, y: 0.8, width: 0.88, height: 0.16, radius: 0.25 }
    })
    // 缺少 textMask 仍兼容（使用默认文字蒙版）
    expect(
      validateIpcInput(IPC.templatesUpsert, {
        projectId: 'proj-1',
        assetPath: 'assets/a.png',
        masks: validMasks
      })
    ).toMatchObject({ assetPath: 'assets/a.png' })
    // 越界的文字蒙版被拒绝
    expect(() =>
      validateIpcInput(IPC.templatesUpsert, {
        projectId: 'p1',
        assetPath: 'assets/a.png',
        masks: validMasks,
        textMask: { x: 0.9, y: 0.8, width: 0.88, height: 0.16, radius: 0.25 }
      })
    ).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.templatesSaveMasks, { hash: 'abc', masks: validMasks.slice(0, 2) })
    ).toThrow(/IPC 参数无效/)
    expect(() => validateIpcInput(IPC.templatesFindByHash, { hash: '' })).toThrow(/IPC 参数无效/)
    expect(() => validateIpcInput(IPC.templatesRemove, { id: '' })).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.templatesUpsert, {
        projectId: 'p1',
        assetPath: '../evil.png',
        masks: validMasks
      })
    ).toThrow(/IPC 参数无效/)
  })

  it('validates provider channels', () => {
    expect(
      validateIpcInput(IPC.providersGeneratePrompts, { projectId: 'p1', providerId: 't1' })
    ).toMatchObject({ providerId: 't1' })
    expect(
      validateIpcInput(IPC.providersGenerateImage, {
        projectId: 'p1',
        providerId: 'i1',
        taskId: 'task-1',
        prompt: 'hello',
        referencePaths: ['assets/a.png']
      })
    ).toMatchObject({ taskId: 'task-1' })
    expect(() =>
      validateIpcInput(IPC.providersGenerateImage, {
        projectId: 'p1',
        providerId: 'i1',
        taskId: 'task-1',
        prompt: '   ',
        referencePaths: []
      })
    ).toThrow(/IPC 参数无效/)
    expect(() =>
      validateIpcInput(IPC.providersGenerateImage, {
        projectId: 'p1',
        providerId: 'i1',
        taskId: 'task-1',
        prompt: 'x',
        referencePaths: ['../project.json']
      })
    ).toThrow(/IPC 参数无效/)
    expect(validateIpcInput(IPC.providersCancelTask, { taskId: 'task-1' })).toEqual({
      taskId: 'task-1'
    })
  })

  it('settings.save rejects non-square image defaultSize and invalid providers', () => {
    const imageProvider = {
      kind: 'image' as const,
      protocol: 'openai-images' as const,
      name: '图片',
      baseUrl: 'https://api.example.com/v1',
      model: 'img-model',
      defaultSize: '1024x1024'
    }
    const textProvider = {
      kind: 'text' as const,
      protocol: 'openai-chat' as const,
      name: '文本',
      baseUrl: 'https://api.example.com/v1',
      model: 'text-model'
    }
    expect(
      validateIpcInput(IPC.settingsSave, { providers: [textProvider, imageProvider] })
    ).toMatchObject({
      providers: expect.arrayContaining([expect.objectContaining({ name: '图片' })])
    })
    const bad: SettingsSaveInput = {
      providers: [{ ...imageProvider, defaultSize: '1024x1536' }]
    }
    expect(() => validateIpcInput(IPC.settingsSave, bad)).toThrow(/IPC 参数无效/)
    expect(() => validateIpcInput(IPC.settingsSave, { providers: 'nope' })).toThrow(/IPC 参数无效/)
  })

  it('validates files channels and rejects unknown channels', () => {
    expect(
      validateIpcInput(IPC.filesRevealInFolder, { projectId: 'p1', relativePath: 'exports/a.gif' })
    ).toEqual({ projectId: 'p1', relativePath: 'exports/a.gif' })
    expect(() =>
      validateIpcInput(IPC.filesRevealInFolder, { projectId: 'p1', relativePath: '../a.gif' })
    ).toThrow(/IPC 参数无效/)
    expect(
      validateIpcInput(IPC.filesSaveAs, {
        projectId: 'p1',
        relativePath: 'exports/a.gif',
        suggestedName: 'x.gif'
      })
    ).toMatchObject({ projectId: 'p1' })
    expect(() => validateIpcInput('unknown:channel', {})).toThrow(/IPC 参数无效|未知/)
    // 类型导出可用
    const _bytes: SaveBytesInput | null = null
    expect(_bytes).toBeNull()
  })
})
