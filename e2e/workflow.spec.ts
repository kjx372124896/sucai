import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  makeQuadGridPng,
  makeSolidPng,
  startMockProvider,
  type MockProvider
} from './mock-provider'

const ROOT = process.cwd()
const MAIN_ENTRY = join(ROOT, 'out', 'main', 'index.js')
const ELECTRON_BIN = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')

type ProjectJson = {
  id: string
  name: string
  prompts: Array<{ text: string }>
  templates: Array<{
    media?: { path: string }
    masks: unknown[]
    masksConfigured: boolean
    libraryEntryId?: string
  }>
  groups: Array<{
    status: string
    result?: { path: string }
    tiles?: Array<{ index: number }>
    selected: number[]
    transforms: Array<{ offsetX: number; offsetY: number; scale: number }>
  }>
  gif: {
    status: string
    file?: { path: string }
    width?: number
    height?: number
    frameDurationMs: number
    outputLongEdge: number
    stale: boolean
  }
}

async function launchApp(userData: string): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: existsSync(ELECTRON_BIN) ? ELECTRON_BIN : undefined,
    args: [MAIN_ENTRY],
    env: {
      ...process.env,
      WORKBENCH_USER_DATA: userData
    }
  })
}

async function patchOpenDialog(app: ElectronApplication, filePaths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, paths) => {
    const d = dialog as unknown as { showOpenDialog: unknown }
    d.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
  }, filePaths)
}

async function patchSaveDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    const d = dialog as unknown as { showSaveDialog: unknown }
    d.showSaveDialog = async () => ({ canceled: false, filePath: target })
  }, filePath)
}

async function projectDirOf(userData: string): Promise<{ dir: string; json: ProjectJson }> {
  const projectsDir = join(userData, 'projects')
  const entries = await readdir(projectsDir, { withFileTypes: true })
  const dir = entries.find((e) => e.isDirectory())
  if (!dir) throw new Error('未找到项目目录')
  const dirPath = join(projectsDir, dir.name)
  const json = JSON.parse(await readFile(join(dirPath, 'project.json'), 'utf8')) as ProjectJson
  return { dir: dirPath, json }
}

async function readProject(userData: string): Promise<ProjectJson> {
  return (await projectDirOf(userData)).json
}

async function configureMockProviders(page: Page, mock: MockProvider): Promise<void> {
  await page.getByRole('button', { name: '供应商设置' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '添加文本模型' }).click()
  await dialog.getByRole('button', { name: '添加图片模型' }).click()
  await page.fill('#provider-0-name', 'Mock 文本')
  await page.fill('#provider-0-baseUrl', `${mock.url}/v1`)
  await page.fill('#provider-0-model', 'mock-text')
  await page.fill('#provider-0-apiKey', 'sk-e2e-text')
  await page.fill('#provider-1-name', 'Mock 图片')
  await page.fill('#provider-1-baseUrl', `${mock.url}/v1`)
  await page.fill('#provider-1-model', 'mock-image')
  await page.fill('#provider-1-apiKey', 'sk-e2e-image')
  await page.selectOption('#default-text-provider', { index: 1 })
  await page.selectOption('#default-image-provider', { index: 1 })
  await dialog.getByRole('button', { name: '保存设置' }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
}

test('完整流程：配置 → 素材与蒙版/模板库 → 提示词 → 并发出图选图 → 合成 → GIF → 重启恢复 → 失败重试 → 中断恢复', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'wb-e2e-'))
  const userData = join(workDir, 'userData')
  const fixtures = join(workDir, 'fixtures')
  await mkdir(userData, { recursive: true })
  await mkdir(fixtures, { recursive: true })

  const ref1 = join(fixtures, '商品参考-1.png')
  const ref2 = join(fixtures, '商品参考-2.png')
  const tpl1 = join(fixtures, '模板-1.png')
  const tpl2 = join(fixtures, '模板-2.png')
  const tpl3 = join(fixtures, '模板-3.png')
  await writeFile(ref1, makeSolidPng(500, 500, [210, 120, 90]))
  await writeFile(ref2, makeSolidPng(400, 400, [90, 140, 200]))
  await writeFile(tpl1, makeQuadGridPng('tpl-1', 480, 640))
  await writeFile(tpl2, makeQuadGridPng('tpl-2', 480, 640))
  await writeFile(tpl3, makeQuadGridPng('tpl-3', 480, 640))

  const mock = await startMockProvider()
  let app = await launchApp(userData)
  let page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')

  try {
    /* 1. 配置文本/图片供应商（指向本地 mock） */
    await configureMockProviders(page, mock)
    await expect(page.getByText('设置已保存')).toBeVisible()

    /* 2. 新建项目 */
    await page.fill('#new-project-name', 'E2E 买家秀项目')
    await page.getByRole('button', { name: '新建项目', exact: true }).click()
    await expect(page.getByTestId('left-panel')).toBeVisible()

    /* 3. 左栏导入 2 张商品参考图 */
    await patchOpenDialog(app, [ref1, ref2])
    await page.getByRole('button', { name: '导入商品参考图' }).click()
    await expect(page.getByTestId('product-ref-item')).toHaveCount(2)

    /* 4. 上传 3 张模板并保存默认蒙版 */
    for (const [i, tpl] of [tpl1, tpl2, tpl3].entries()) {
      await patchOpenDialog(app, [tpl])
      await page.getByRole('button', { name: `上传模板 ${i + 1}` }).click()
      const editor = page.getByRole('dialog')
      await expect(editor).toBeVisible()
      await expect(editor.getByTestId('mask-box-1')).toBeVisible()
      await expect(editor.getByTestId('mask-box-2')).toBeVisible()
      await expect(editor.getByTestId('mask-box-3')).toBeVisible()
      await editor.getByRole('button', { name: '保存蒙版' }).click()
      await expect(editor).toBeHidden({ timeout: 15_000 })
      await expect(page.getByTestId(`template-slot-${i + 1}`).getByText('蒙版已配置')).toBeVisible()
    }

    // 重新打开模板 1 编辑器确认配置保留，然后取消
    await page.getByTestId('template-slot-1').getByRole('button', { name: '编辑蒙版' }).click()
    const reopen = page.getByRole('dialog')
    await expect(reopen.getByTestId('mask-box-3')).toBeVisible()
    await reopen.getByRole('button', { name: '取消' }).click()
    await expect(reopen).toBeHidden()

    // 模板库复用：移除模板 3 后重新上传同一文件 → 自动带出蒙版，不自动打开编辑器
    await page.getByTestId('template-slot-3').getByRole('button', { name: '移除' }).click()
    const removeConfirm = page.getByRole('dialog')
    await removeConfirm.getByRole('button', { name: '移除模板' }).click()
    await expect(removeConfirm).toBeHidden()
    await patchOpenDialog(app, [tpl3])
    await page.getByRole('button', { name: '上传模板 3' }).click()
    await expect(page.getByTestId('template-slot-3').getByText('来自模板库')).toBeVisible()
    await expect(page.getByTestId('template-slot-3').getByText('蒙版已配置')).toBeVisible()
    await expect(page.getByRole('dialog')).toBeHidden()

    /* 5. 生成提示词并修改其中一份 */
    await page.getByRole('button', { name: '一键生成提示词' }).click()
    await expect(page.getByTestId('prompt-card-3')).toBeVisible({ timeout: 30_000 })
    const prompt1 = page.getByLabel('提示词 1 内容', { exact: true })
    await expect(prompt1).toHaveValue(/A1/)
    await prompt1.fill('修改后的提示词 A1：买家秀四宫格，原木客厅，年轻女性')

    /* 6. 3 路并发出图并切图 */
    mock.control.imageDelayMs = 400
    await page.getByRole('button', { name: '一键生成图片' }).click()
    for (const i of [1, 2, 3]) {
      await expect(page.getByTestId(`group-status-${i}`)).toHaveText(/已就绪/, { timeout: 40_000 })
    }
    expect(mock.maxConcurrentImages).toBe(3)
    for (const i of [1, 2, 3]) {
      for (const t of [1, 2, 3, 4]) {
        await expect(page.getByTestId(`group-${i}-tile-${t}`)).toBeVisible()
      }
      await expect(page.getByTestId(`group-${i}-selected-count`)).toHaveText('已选 3/3')
    }
    // 第一组提示词使用了修改后的内容
    expect(
      mock.requests.some((r) => r.kind === 'image' && r.prompt?.includes('修改后的提示词 A1'))
    ).toBe(true)
    // 切图保存为 PNG 素材：每组 1 张原图 + 4 张切图
    const { dir: projectDir } = await projectDirOf(userData)
    const assets = await readdir(join(projectDir, 'assets'))
    expect(assets.filter((f) => f.endsWith('-tile1.png'))).toHaveLength(3)

    /* 7. 选图：尝试选第 4 张被拒绝；取消一张后改选；调整槽位顺序 */
    await page.getByTestId('group-1-tile-4').click()
    await expect(page.getByTestId('selection-error')).toHaveText('每组只能选择 3 张，请先取消一张')
    await page.getByTestId('group-1-tile-2').click()
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 2/3')
    await page.getByTestId('group-1-tile-4').click()
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 3/3')
    await page
      .getByTestId('group-1-slot-2')
      .getByRole('button', { name: '组 1 槽位 2 上移' })
      .click()
    await expect(page.getByTestId('group-1-slot-1')).toContainText('第 3 格')
    await expect(page.getByTestId('group-1-slot-2')).toContainText('第 1 格')
    await expect(page.getByTestId('group-1-slot-3')).toContainText('第 4 格')

    /* 8. 合成编辑器：拖动槽位并缩放，确认变换保存 */
    const canvas = page.getByTestId('composite-canvas')
    await expect(canvas).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('正在载入图片…')).toBeHidden({ timeout: 20_000 })
    // 画布在可滚动区域内，先滚到顶部再取视口坐标（mouse 事件不做自动滚动）
    await canvas.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await page.waitForTimeout(150)
    const box = await canvas.boundingBox()
    if (!box) throw new Error('无法获取合成画布位置')
    // 默认蒙版 1：x 0.04..0.48，y 0.30..0.80 → 点击 (0.26, 0.55)
    const px = box.x + box.width * 0.26
    const py = box.y + box.height * 0.55
    await page.mouse.move(px, py)
    await page.mouse.down()
    await page.mouse.move(px + 30, py + 12, { steps: 6 })
    await page.mouse.up()
    await expect(page.getByText('已选中槽位')).toBeVisible()
    await page.getByTestId('zoom-in-button').click()
    await page.getByTestId('zoom-in-button').click()
    await expect(page.getByTestId('zoom-value')).toHaveText('×1.50')

    await expect
      .poll(async () => (await readProject(userData)).groups[0].transforms[0].scale, {
        timeout: 10_000
      })
      .toBe(1.5)
    const dragged = (await readProject(userData)).groups[0].transforms[0]
    expect(Math.abs(dragged.offsetX) + Math.abs(dragged.offsetY)).toBeGreaterThan(0)
    expect((await readProject(userData)).groups[0].selected).toEqual([2, 0, 3])

    /* 9. 选择帧间隔与输出长边并合成 GIF */
    await expect(page.getByTestId('compositor-output-size')).toContainText('480×640')
    await page.selectOption('[data-testid="gif-frame-duration"]', '1000')
    await page.selectOption('[data-testid="gif-output-long-edge"]', '1080')
    await page.getByTestId('encode-gif-button').click()
    await expect(page.getByTestId('gif-preview')).toBeVisible({ timeout: 90_000 })
    await expect(page.getByTestId('gif-ready-badge')).toBeVisible()
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const img = document.querySelector(
              '[data-testid="gif-preview"]'
            ) as HTMLImageElement | null
            return Boolean(img && img.complete && img.naturalWidth > 0)
          }),
        { timeout: 15_000 }
      )
      .toBe(true)

    const savedGif = await readProject(userData)
    expect(savedGif.gif.status).toBe('ready')
    expect(savedGif.gif.stale).toBe(false)
    expect(savedGif.gif.width).toBe(480)
    expect(savedGif.gif.height).toBe(640)
    expect(savedGif.gif.frameDurationMs).toBe(1000)
    expect(savedGif.gif.outputLongEdge).toBe(1080)
    const gifFile = savedGif.gif.file?.path ?? ''
    expect(gifFile).toMatch(/^exports\/gif-\d{8}-\d{6}\.gif$/)
    const gifBytes = await readFile(join(projectDir, gifFile))
    expect(gifBytes.subarray(0, 6).toString('ascii')).toBe('GIF89a')
    expect(gifBytes.length).toBeGreaterThan(1000)

    // 另存为…（拦截保存对话框到临时文件）
    const exported = join(workDir, 'exported-copy.gif')
    await patchSaveDialog(app, exported)
    await page.getByTestId('gif-saveas-button').click()
    await expect.poll(async () => existsSync(exported), { timeout: 10_000 }).toBe(true)
    expect((await readFile(exported)).equals(gifBytes)).toBe(true)

    /* 10. 关闭并重启应用：项目自动恢复（提示词/切图/选图/蒙版/变换/GIF） */
    await app.close()
    app = await launchApp(userData)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await expect(page.getByTestId('project-card')).toHaveCount(1)
    await page.getByRole('button', { name: '打开项目 E2E 买家秀项目' }).click()
    await expect(page.getByTestId('workflow')).toBeVisible()
    await expect(page.getByLabel('提示词 1 内容', { exact: true })).toHaveValue(/修改后的提示词 A1/)
    await expect(page.getByTestId('prompt-card-3')).toContainText('C3')
    await expect(page.getByTestId('template-slot-1').getByText('蒙版已配置')).toBeVisible()
    await expect(page.getByTestId('template-slot-3').getByText('来自模板库')).toBeVisible()
    await expect(page.getByTestId('group-1-tile-4')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 3/3')
    await expect(page.getByTestId('group-1-slot-1')).toContainText('第 3 格')
    await expect(page.getByTestId('gif-preview')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('gif-stale')).toHaveCount(0)
    await expect(page.getByTestId('zoom-value')).toHaveText('×1.00')
    const restored = await readProject(userData)
    expect(restored.groups[0].transforms[0].scale).toBe(1.5)
    expect(restored.groups[0].selected).toEqual([2, 0, 3])
    expect(restored.gif.status).toBe('ready')

    /* 11. 单组失败与单独重试：第 2 组返回 500，其余组就绪 */
    mock.reset()
    mock.control.failPromptIncludes = 'B2'
    await page.getByRole('button', { name: '一键生成图片' }).click()
    await expect(page.getByTestId('group-status-1')).toHaveText(/已就绪/, { timeout: 40_000 })
    await expect(page.getByTestId('group-status-3')).toHaveText(/已就绪/, { timeout: 40_000 })
    await expect(page.getByTestId('group-status-2')).toHaveText(/失败/, { timeout: 40_000 })
    await expect(page.getByTestId('group-card-2')).toContainText('HTTP 500')
    const imageCallsBefore = mock.requests.filter((r) => r.kind === 'image').length
    expect(imageCallsBefore).toBe(3)

    mock.control.failPromptIncludes = null
    await page.getByTestId('group-card-2').getByRole('button', { name: '重试本组' }).click()
    await expect(page.getByTestId('group-status-2')).toHaveText(/已就绪/, { timeout: 40_000 })
    // 只重新提交失败的那一组
    expect(mock.requests.filter((r) => r.kind === 'image').length).toBe(imageCallsBefore + 1)
    expect(mock.requests.filter((r) => r.kind === 'image')[imageCallsBefore].prompt).toContain('B2')
    // 新结果替换旧结果后旧 GIF 被标记为过期
    await expect(page.getByTestId('gif-stale')).toBeVisible()

    /* 12. 生成中重启：状态变为「已中断，请重试」，旧数据保留，可重试恢复 */
    mock.control.hang = true
    await page.getByRole('button', { name: '一键生成图片' }).click()
    await expect(page.getByTestId('group-status-1')).toHaveText(/生成中/, { timeout: 20_000 })
    await expect(page.getByTestId('group-status-2')).toHaveText(/生成中/)
    await expect(page.getByTestId('group-status-3')).toHaveText(/生成中/)
    await app.close()

    mock.control.hang = false
    app = await launchApp(userData)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.getByRole('button', { name: '打开项目 E2E 买家秀项目' }).click()
    await expect(page.getByTestId('group-status-1')).toHaveText(/已中断/, { timeout: 20_000 })
    await expect(page.getByTestId('group-status-2')).toHaveText(/已中断/)
    await expect(page.getByTestId('group-status-3')).toHaveText(/已中断/)
    // 旧切图与选图保留
    await expect(page.getByTestId('group-1-tile-4')).toBeVisible()
    await expect(page.getByTestId('group-2-tile-4')).toBeVisible()
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 3/3')
    await expect(page.getByTestId('gif-preview')).toBeVisible()

    // 重试本组恢复
    await page.getByTestId('group-card-1').getByRole('button', { name: '重试本组' }).click()
    await expect(page.getByTestId('group-status-1')).toHaveText(/已就绪/, { timeout: 40_000 })
    await expect(page.getByTestId('group-status-2')).toHaveText(/已中断/)
  } finally {
    await app.close().catch(() => undefined)
    await mock.close()
  }
})
