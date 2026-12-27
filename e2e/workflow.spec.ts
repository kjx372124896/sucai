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
  MOCK_TAGLINE,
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
  productRefs?: unknown[]
  prompts: Array<{ text: string }>
  tagline?: string
  templates: Array<{
    media?: { path: string }
    masks: unknown[]
    masksConfigured: boolean
    textMask?: { x: number; y: number; width: number; height: number; radius: number }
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
    file?: { path: string; name: string }
    width?: number
    height?: number
    frameDurationMs: number
    outputLongEdge: number
    stale: boolean
  }
  gifHistory?: Array<{
    id: string
    label: string
    savedAt: string
    file: { id: string; path: string; name: string }
    width: number
    height: number
    frameDurationMs: number
    outputLongEdge: number
  }>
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
  // 故意不选择「默认文本/图片模型」：验证未设置默认值时回退到同类型第一个供应商（C1 回归）
  await dialog.getByRole('button', { name: '保存设置' }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
}

test('完整流程：配置 → 图标首页 → 新建模板 → 蒙版/模板库 → 步骤导航（提示词→出图选图→GIF）→ 自动保存历史卡片与删除 → 重启恢复 → 失败重试 → 中断恢复 → 清空换下一个商品 → 返回上一级', async () => {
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
  // 原生菜单栏（File/Edit/View/Window）已移除
  expect(
    await app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMenuBarVisible() ?? true
    )
  ).toBe(false)

  try {
    /* 1. 配置文本/图片供应商（指向本地 mock） */
    await configureMockProviders(page, mock)
    await expect(page.getByText('设置已保存')).toBeVisible()

    /* 1.5 图标首页 → 点「动图」进入模板列表 */
    await expect(page.getByTestId('feature-gif')).toBeVisible()
    await page.getByTestId('feature-gif').click()

    /* 2. 新建模板 */
    await page.fill('#new-template-name', 'E2E 买家秀项目')
    await page.getByRole('button', { name: '新建模板', exact: true }).click()
    await expect(page.getByTestId('left-panel')).toBeVisible()

    /* 3. 左栏导入 2 张商品参考图 */
    await patchOpenDialog(app, [ref1, ref2])
    await page.getByRole('button', { name: '导入商品参考图' }).click()
    await expect(page.getByTestId('product-ref-item')).toHaveCount(2)

    /* 4. 上传 3 张模板并保存默认蒙版（含文字蒙版；模板 1/3 的文字蒙版拖动后保存，模板 3 随后验证模板库复用） */
    for (const [i, tpl] of [tpl1, tpl2, tpl3].entries()) {
      await patchOpenDialog(app, [tpl])
      await page.getByRole('button', { name: `上传模板 ${i + 1}` }).click()
      const editor = page.getByRole('dialog')
      await expect(editor).toBeVisible()
      await expect(editor.getByTestId('mask-box-1')).toBeVisible()
      await expect(editor.getByTestId('mask-box-2')).toBeVisible()
      await expect(editor.getByTestId('mask-box-3')).toBeVisible()
      // 新增的文字蒙版区域：默认是一条位于底部的横幅，可拖动与缩放
      const textBox = editor.getByTestId('text-mask-box')
      await expect(textBox).toBeVisible()
      await expect(editor.getByTestId('text-mask-handle')).toBeVisible()
      if (i === 0 || i === 2) {
        const box = await textBox.boundingBox()
        if (!box) throw new Error('无法获取文字蒙版位置')
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 24, {
          steps: 6
        })
        await page.mouse.up()
        await expect(textBox).toHaveAttribute('aria-pressed', 'true')
        await expect(editor.getByText('当前选中：文字蒙版')).toBeVisible()
      }
      await editor.getByRole('button', { name: '保存蒙版' }).click()
      await expect(editor).toBeHidden({ timeout: 15_000 })
      await expect(page.getByTestId(`template-slot-${i + 1}`).getByText('蒙版已配置')).toBeVisible()
    }
    // 文字蒙版随蒙版一起保存：模板 1/3 被向上拖动（y < 0.8），模板 2 保持默认位置
    await expect
      .poll(
        async () => {
          const ts = (await readProject(userData)).templates.map((t) => t.textMask)
          return (
            ts.every((m) => Boolean(m)) &&
            ts[0]!.y < 0.8 &&
            ts[0]!.width === 0.88 &&
            Math.abs(ts[1]!.y - 0.8) < 1e-6 &&
            ts[2]!.y < 0.8
          )
        },
        { timeout: 10_000 }
      )
      .toBe(true)
    const savedTextMasks = (await readProject(userData)).templates.map((t) => t.textMask)

    // 重新打开模板 1 编辑器确认配置保留（含文字蒙版），然后取消
    await page.getByTestId('template-slot-1').getByRole('button', { name: '编辑蒙版' }).click()
    const reopen = page.getByRole('dialog')
    await expect(reopen.getByTestId('mask-box-3')).toBeVisible()
    await expect(reopen.getByTestId('text-mask-box')).toBeVisible()
    await reopen.getByRole('button', { name: '取消' }).click()
    await expect(reopen).toBeHidden()

    // 模板库复用：移除模板 3 后重新上传同一文件 → 自动带出蒙版与文字蒙版，不自动打开编辑器
    await page.getByTestId('template-slot-3').getByRole('button', { name: '移除' }).click()
    const removeConfirm = page.getByRole('dialog')
    await removeConfirm.getByRole('button', { name: '移除模板' }).click()
    await expect(removeConfirm).toBeHidden()
    await patchOpenDialog(app, [tpl3])
    await page.getByRole('button', { name: '上传模板 3' }).click()
    await expect(page.getByTestId('template-slot-3').getByText('来自模板库')).toBeVisible()
    await expect(page.getByTestId('template-slot-3').getByText('蒙版已配置')).toBeVisible()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect
      .poll(async () => (await readProject(userData)).templates[2].textMask, { timeout: 10_000 })
      .toEqual(savedTextMasks[2])

    /* 5. 第 1 步「生成提示词」：生成完成后自动跳到第 2 步；返回第 1 步修改其中一份 */
    await expect(page.getByTestId('step-nav-1')).toHaveAttribute('aria-current', 'step')
    await page.getByRole('button', { name: '一键生成提示词' }).click()
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step', {
      timeout: 30_000
    })
    await page.getByTestId('step-nav-1').click()
    await expect(page.getByTestId('prompt-card-3')).toBeVisible()
    // 推荐语与提示词一并生成：两行、每行 8–12 字；可在第 1 步直接编辑
    const promptTagline = page.getByTestId('tagline-input')
    await expect(promptTagline).toHaveValue(MOCK_TAGLINE)
    await expect(page.getByTestId('tagline-status')).toHaveAttribute('data-valid', 'true')
    await expect(page.getByTestId('tagline-counts')).toContainText(
      '第 1 行 8 字 · 第 2 行 9 字 · 共 17 字'
    )
    const prompt1 = page.getByLabel('提示词 1 内容', { exact: true })
    await expect(prompt1).toHaveValue(/A1/)
    await prompt1.fill('修改后的提示词 A1：买家秀四宫格，原木客厅，年轻女性')
    await expect(page.getByTestId('step-nav-1')).toHaveAttribute('data-done', 'true')
    await page.getByTestId('step-nav-2').click()

    /* 6. 第 2 步「生成并选图」：3 路并发出图并切图，全部就绪后自动跳到第 3 步 */
    mock.control.imageDelayMs = 400
    await page.getByRole('button', { name: '一键生成图片' }).click()
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('aria-current', 'step', {
      timeout: 40_000
    })
    expect(mock.maxConcurrentImages).toBe(3)
    await expect(page.getByTestId('compositor-section')).toBeVisible()
    await page.getByTestId('step-nav-2').click()
    for (const i of [1, 2, 3]) {
      await expect(page.getByTestId(`group-status-${i}`)).toHaveText(/已就绪/)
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

    /* 7. 选图：尝试选第 4 张被拒绝；取消一张后改选 → 重新选满会自动跳到第 3 步；返回调整槽位顺序 */
    await page.getByTestId('group-1-tile-4').click()
    await expect(page.getByTestId('selection-error')).toHaveText('每组只能选择 3 张，请先取消一张')
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step')
    await page.getByTestId('group-1-tile-2').click()
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 2/3')
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step')
    await page.getByTestId('group-1-tile-4').click()
    // 重新选满 3 张：第 2 步再次完成，自动跳到第 3 步
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('aria-current', 'step')
    await page.getByTestId('step-nav-2').click()
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 3/3')
    await page
      .getByTestId('group-1-slot-2')
      .getByRole('button', { name: '组 1 槽位 2 上移' })
      .click()
    await expect(page.getByTestId('group-1-slot-1')).toContainText('第 3 格')
    await expect(page.getByTestId('group-1-slot-2')).toContainText('第 1 格')
    await expect(page.getByTestId('group-1-slot-3')).toContainText('第 4 格')
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step')

    /* 8. 第 3 步「GIF 合并」：拖动槽位并缩放，确认变换保存 */
    await page.getByTestId('step-nav-3').click()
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

    // 第 3 步除了拖动图片，也可以直接编辑推荐语：实时校验两行 8–12 字，并立即刷新合成预览
    const compositorTagline = page.getByTestId('tagline-editor').getByTestId('tagline-input')
    await expect(compositorTagline).toHaveValue(MOCK_TAGLINE)
    await expect(page.getByTestId('tagline-status')).toHaveAttribute('data-valid', 'true')
    const canvasBeforeTagline = await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL())
    await compositorTagline.fill('只有一行推荐语呀呀')
    await expect(page.getByTestId('tagline-status')).toHaveAttribute('data-valid', 'false')
    await expect(page.getByTestId('tagline-status')).toContainText('需分两行')
    const EDITED_TAGLINE = '客厅实拍真的太好看了\n这款沙发坐着太舒服'
    await compositorTagline.fill(EDITED_TAGLINE)
    await expect(page.getByTestId('tagline-status')).toHaveAttribute('data-valid', 'true')
    await expect
      .poll(async () => (await readProject(userData)).tagline, { timeout: 10_000 })
      .toBe(EDITED_TAGLINE)
    await expect
      .poll(async () => canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL()), {
        timeout: 10_000
      })
      .not.toBe(canvasBeforeTagline)

    await expect
      .poll(async () => (await readProject(userData)).groups[0].transforms[0].scale, {
        timeout: 10_000
      })
      .toBe(1.5)
    const dragged = (await readProject(userData)).groups[0].transforms[0]
    expect(Math.abs(dragged.offsetX) + Math.abs(dragged.offsetY)).toBeGreaterThan(0)
    expect((await readProject(userData)).groups[0].selected).toEqual([2, 0, 3])

    /* 9. 选择帧间隔并合成 GIF：合成成功后自动保存到历史记录，但不跳转到历史步骤 */
    await expect(page.getByTestId('compositor-output-size')).toContainText('480×640')
    await page.selectOption('[data-testid="gif-frame-duration"]', '1000')
    await page.getByTestId('encode-gif-button').click()
    await expect
      .poll(async () => (await readProject(userData)).gifHistory?.length ?? 0, {
        timeout: 90_000
      })
      .toBe(1)
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('aria-current', 'step')
    await expect(page.getByTestId('history-panel')).toHaveCount(0)
    await expect(page.getByTestId('gif-preview')).toBeVisible()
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
    expect(savedGif.tagline).toBe(EDITED_TAGLINE)
    expect(savedGif.gif.status).toBe('ready')
    expect(savedGif.gif.stale).toBe(false)
    expect(savedGif.gif.width).toBe(480)
    expect(savedGif.gif.height).toBe(640)
    expect(savedGif.gif.frameDurationMs).toBe(1000)
    expect(savedGif.gif.outputLongEdge).toBe(1600)
    const gifFile = savedGif.gif.file?.path ?? ''
    expect(gifFile).toMatch(/^exports\/gif-\d{8}-\d{6}\.gif$/)
    const gifName = savedGif.gif.file?.name ?? ''
    expect(gifName).toMatch(/^gif-\d{8}-\d{6}\.gif$/)
    const gifBytes = await readFile(join(projectDir, gifFile))
    expect(gifBytes.subarray(0, 6).toString('ascii')).toBe('GIF89a')
    expect(gifBytes.length).toBeGreaterThan(1000)
    // 合成成功即自动写入历史记录（无需手动保存）
    expect(savedGif.gifHistory).toHaveLength(1)
    expect(savedGif.gifHistory![0]).toMatchObject({
      label: '',
      file: { path: gifFile, name: gifName },
      width: 480,
      height: 640,
      frameDurationMs: 1000,
      outputLongEdge: 1600
    })

    // 左右两栏等高，动图展示区被拉长（原先固定上限约 192px）
    const layout = await page.evaluate(() => {
      const h = (selector: string): number =>
        document.querySelector(selector)?.getBoundingClientRect().height ?? 0
      return {
        left: h('[data-testid="compositor-section"]'),
        right: h('[data-testid="gif-panel"]'),
        previewArea: h('[data-testid="gif-preview-button"]'),
        previewImg: h('[data-testid="gif-preview"]')
      }
    })
    expect(layout.left).toBeGreaterThan(400)
    expect(Math.abs(layout.left - layout.right)).toBeLessThanOrEqual(2)
    expect(layout.previewArea).toBeGreaterThan(380)
    expect(layout.previewImg).toBeGreaterThan(300)

    // 点击动图可放大预览：按 480×640 原始比例显示且明显大于右侧面板里的预览图；ESC 关闭
    await page.getByTestId('gif-preview-button').click()
    await expect(page.getByTestId('gif-zoom-image')).toBeVisible()
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const img = document.querySelector(
              '[data-testid="gif-zoom-image"]'
            ) as HTMLImageElement | null
            return Boolean(img && img.complete && img.naturalWidth > 0)
          }),
        { timeout: 10_000 }
      )
      .toBe(true)
    const zoomed = await page.evaluate(() => {
      const img = document.querySelector(
        '[data-testid="gif-zoom-image"]'
      ) as HTMLImageElement | null
      const rect = img?.getBoundingClientRect()
      return img && rect
        ? { w: rect.width, h: rect.height, nw: img.naturalWidth, nh: img.naturalHeight }
        : null
    })
    expect(zoomed).not.toBeNull()
    expect(zoomed!.nw).toBe(480)
    expect(zoomed!.nh).toBe(640)
    expect(zoomed!.h).toBeGreaterThan(layout.previewImg)
    expect(Math.abs(zoomed!.w / zoomed!.h - 480 / 640)).toBeLessThan(0.02)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('gif-zoom-image')).toHaveCount(0)

    // 第 3 步内另存为当前 GIF
    const exported = join(workDir, 'exported-copy.gif')
    await patchSaveDialog(app, exported)
    await page.getByTestId('gif-saveas-button').click()
    await expect
      .poll(
        async () => {
          try {
            return (await readFile(exported)).equals(gifBytes)
          } catch {
            return false
          }
        },
        { timeout: 10_000 }
      )
      .toBe(true)

    /* 第 4 步：只用卡片展示自动保存的 GIF；可再次另存为 */
    await page.getByTestId('step-nav-4').click()
    await expect(page.getByTestId('history-panel')).toBeVisible()
    await expect(page.getByTestId('gif-history-item')).toHaveCount(1)
    await expect(page.getByTestId('gif-history-item').first()).toContainText(gifName)
    await expect(page.getByTestId('gif-history-item').first()).toContainText('480×640')
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const img = document.querySelector(
              '[data-testid="gif-history-thumb"]'
            ) as HTMLImageElement | null
            return Boolean(img && img.complete && img.naturalWidth > 0)
          }),
        { timeout: 15_000 }
      )
      .toBe(true)
    // 点击历史卡片可放大预览，点「关闭」收起
    await page.getByTestId('gif-history-zoom').first().click()
    await expect(page.getByTestId('gif-zoom-image')).toBeVisible()
    await page.getByRole('dialog').locator('footer').getByRole('button', { name: '关闭' }).click()
    await expect(page.getByTestId('gif-zoom-image')).toHaveCount(0)
    const historyExport = join(workDir, 'history-copy.gif')
    await patchSaveDialog(app, historyExport)
    await page.getByTestId('gif-history-saveas').click()
    await expect
      .poll(
        async () => {
          try {
            return (await readFile(historyExport)).equals(gifBytes)
          } catch {
            return false
          }
        },
        { timeout: 10_000 }
      )
      .toBe(true)

    /* 10. 关闭并重启应用：回到第 3 步（GIF 已合成），各步骤数据与历史恢复 */
    await app.close()
    app = await launchApp(userData)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await expect(page.getByTestId('feature-gif')).toBeVisible()
    await page.getByTestId('feature-gif').click()
    await expect(page.getByTestId('template-card')).toHaveCount(1)
    await page.getByRole('button', { name: '打开模板 E2E 买家秀项目' }).click()
    await expect(page.getByTestId('workflow')).toBeVisible()
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('aria-current', 'step', {
      timeout: 20_000
    })
    await expect(page.getByTestId('gif-preview')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('zoom-value')).toHaveText('×1.00')
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('data-done', 'true')
    await expect(page.getByTestId('step-nav-4')).toHaveAttribute('data-done', 'true')
    await expect(page.getByTestId('template-slot-1').getByText('蒙版已配置')).toBeVisible()
    await expect(page.getByTestId('template-slot-3').getByText('来自模板库')).toBeVisible()

    await page.getByTestId('step-nav-1').click()
    await expect(page.getByLabel('提示词 1 内容', { exact: true })).toHaveValue(/修改后的提示词 A1/)
    await expect(page.getByTestId('prompt-card-3')).toContainText('C3')
    await expect(page.getByTestId('tagline-input')).toHaveValue(EDITED_TAGLINE)
    await page.getByTestId('step-nav-3').click()
    await expect(page.getByTestId('tagline-editor').getByTestId('tagline-input')).toHaveValue(
      EDITED_TAGLINE
    )

    await page.getByTestId('step-nav-2').click()
    await expect(page.getByTestId('group-1-tile-4')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 3/3')
    await expect(page.getByTestId('group-1-slot-1')).toContainText('第 3 格')

    await page.getByTestId('step-nav-4').click()
    await expect(page.getByTestId('gif-history-item')).toHaveCount(1)
    await expect(page.getByTestId('gif-history-item').first()).toContainText(gifName)

    const restored = await readProject(userData)
    expect(restored.groups[0].transforms[0].scale).toBe(1.5)
    expect(restored.groups[0].selected).toEqual([2, 0, 3])
    expect(restored.gif.status).toBe('ready')
    expect(restored.gifHistory?.length ?? 0).toBe(1)

    /* 11. 单组失败与单独重试：第 2 组返回 500，其余组就绪；重试成功后自动跳到第 3 步 */
    await page.getByTestId('step-nav-2').click()
    mock.reset()
    mock.control.failPromptIncludes = 'B2'
    await page.getByRole('button', { name: '一键生成图片' }).click()
    await expect(page.getByTestId('group-status-1')).toHaveText(/已就绪/, { timeout: 40_000 })
    await expect(page.getByTestId('group-status-3')).toHaveText(/已就绪/, { timeout: 40_000 })
    await expect(page.getByTestId('group-status-2')).toHaveText(/失败/, { timeout: 40_000 })
    await expect(page.getByTestId('group-card-2')).toContainText('HTTP 500')
    const imageCallsBefore = mock.requests.filter((r) => r.kind === 'image').length
    expect(imageCallsBefore).toBe(3)
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step')

    mock.control.failPromptIncludes = null
    await page.getByTestId('group-card-2').getByRole('button', { name: '重试本组' }).click()
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('aria-current', 'step', {
      timeout: 40_000
    })
    // 只重新提交失败的那一组
    expect(mock.requests.filter((r) => r.kind === 'image').length).toBe(imageCallsBefore + 1)
    expect(mock.requests.filter((r) => r.kind === 'image')[imageCallsBefore].prompt).toContain('B2')
    // 新结果替换旧结果后旧 GIF 不再是最新（第 3 步未完成），且不会自动写入历史
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('data-done', 'false')
    expect((await readProject(userData)).gifHistory?.length ?? 0).toBe(1)

    /* 12. 生成中重启：状态变为「已中断，请重试」，旧数据保留，可重试恢复 */
    await page.getByTestId('step-nav-2').click()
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
    await page.getByTestId('feature-gif').click()
    await page.getByRole('button', { name: '打开模板 E2E 买家秀项目' }).click()
    // 三组仍处于中断 → 打开后停在未完成的第 2 步
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step', {
      timeout: 20_000
    })
    await expect(page.getByTestId('group-status-1')).toHaveText(/已中断/, { timeout: 20_000 })
    await expect(page.getByTestId('group-status-2')).toHaveText(/已中断/)
    await expect(page.getByTestId('group-status-3')).toHaveText(/已中断/)
    // 旧切图与选图保留
    await expect(page.getByTestId('group-1-tile-4')).toBeVisible()
    await expect(page.getByTestId('group-2-tile-4')).toBeVisible()
    await expect(page.getByTestId('group-1-selected-count')).toHaveText('已选 3/3')
    await page.getByTestId('step-nav-3').click()
    await expect(page.getByTestId('gif-preview')).toBeVisible()
    await page.getByTestId('step-nav-4').click()
    await expect(page.getByTestId('gif-history-item')).toHaveCount(1)

    // 重试本组恢复（其余两组仍是已中断，不触发自动跳转）
    await page.getByTestId('step-nav-2').click()
    await page.getByTestId('group-card-1').getByRole('button', { name: '重试本组' }).click()
    await expect(page.getByTestId('group-status-1')).toHaveText(/已就绪/, { timeout: 40_000 })
    await expect(page.getByTestId('group-status-2')).toHaveText(/已中断/)
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step')

    /* 13. 清空本轮：只清空界面状态，自动回到第 1 步；模板、蒙版与历史记录保留 */
    await page.getByTestId('step-nav-3').click()
    await page.getByTestId('clear-round-button').click()
    const clearDialog = page.getByRole('dialog')
    await expect(clearDialog).toBeVisible()
    await clearDialog.getByRole('button', { name: '清空，换下一个商品' }).click()
    await expect(clearDialog).toBeHidden()
    await expect(page.getByTestId('step-nav-1')).toHaveAttribute('aria-current', 'step')
    await expect(page.getByTestId('product-ref-item')).toHaveCount(0)
    await expect(page.getByTestId('prompt-card-1')).toHaveCount(0)
    // 推荐语随本轮清空；模板上的文字蒙版保留
    await expect(page.getByTestId('tagline-input')).toHaveValue('')
    await expect(page.getByTestId('tagline-status')).toHaveAttribute('data-valid', 'empty')
    await page.getByTestId('step-nav-2').click()
    await expect(page.getByTestId('group-status-1')).toHaveText(/待生成/)
    await expect(page.getByTestId('group-status-3')).toHaveText(/待生成/)
    await page.getByTestId('step-nav-3').click()
    await expect(page.getByTestId('gif-preview')).toHaveCount(0)
    await expect(page.getByTestId('clear-round-button')).toBeDisabled()
    await expect(page.getByTestId('template-slot-1').getByText('蒙版已配置')).toBeVisible()
    await expect(page.getByTestId('template-slot-3').getByText('来自模板库')).toBeVisible()
    await page.getByTestId('step-nav-4').click()
    await expect(page.getByTestId('gif-history-item')).toHaveCount(1)
    await expect(page.getByTestId('gif-history-item').first()).toContainText(gifName)
    await expect
      .poll(
        async () => {
          const p = await readProject(userData)
          return {
            refs: p.productRefs?.length ?? 0,
            prompts: p.prompts.length,
            tagline: p.tagline ?? '',
            textMasks: p.templates.map((t) => t.textMask),
            gifStatus: p.gif.status,
            hasFile: Boolean(p.gif.file),
            history: p.gifHistory?.length ?? 0
          }
        },
        { timeout: 10_000 }
      )
      .toEqual({
        refs: 0,
        prompts: 0,
        tagline: '',
        textMasks: savedTextMasks,
        gifStatus: 'idle',
        hasFile: false,
        history: 1
      })
    // 只清空界面数据：本轮文件仍在磁盘
    expect(existsSync(join(projectDir, gifFile))).toBe(true)

    /* 14. 同一个模板继续处理下一个商品：1 → 2 → 3 自动跳转；合成后自动保存第二张卡片但不跳历史 */
    await page.getByTestId('step-nav-1').click()
    mock.reset()
    await patchOpenDialog(app, [ref1])
    await page.getByRole('button', { name: '导入商品参考图' }).click()
    await expect(page.getByTestId('product-ref-item')).toHaveCount(1)
    await page.getByRole('button', { name: '一键生成提示词' }).click()
    await expect(page.getByTestId('step-nav-2')).toHaveAttribute('aria-current', 'step', {
      timeout: 30_000
    })
    await page.getByRole('button', { name: '一键生成图片' }).click()
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('aria-current', 'step', {
      timeout: 40_000
    })
    await page.getByTestId('encode-gif-button').click()
    await expect
      .poll(async () => (await readProject(userData)).gifHistory?.length ?? 0, {
        timeout: 90_000
      })
      .toBe(2)
    await expect(page.getByTestId('step-nav-3')).toHaveAttribute('aria-current', 'step')
    await expect(page.getByTestId('history-panel')).toHaveCount(0)
    const afterSecond = await readProject(userData)
    expect(afterSecond.tagline).toBe(MOCK_TAGLINE)
    const newEntry = afterSecond.gifHistory![0]
    expect(newEntry.file.path).not.toBe(gifFile)
    expect(newEntry.file.name).not.toBe(gifName)
    expect(afterSecond.gif.file?.path).toBe(newEntry.file.path)

    await page.getByTestId('step-nav-4').click()
    await expect(page.getByTestId('gif-history-item')).toHaveCount(2)
    await expect(page.getByTestId('gif-history-item').first()).toContainText(newEntry.file.name)
    await expect(page.getByTestId('gif-history-item').nth(1)).toContainText(gifName)

    // 删除较早的一张卡片：只删除记录，文件仍在磁盘
    await page.getByTestId('gif-history-item').nth(1).getByTestId('gif-history-delete').click()
    const deleteDialog = page.getByRole('dialog')
    await expect(deleteDialog).toBeVisible()
    await deleteDialog.getByRole('button', { name: '删除记录' }).click()
    await expect(deleteDialog).toBeHidden()
    await expect(page.getByTestId('gif-history-item')).toHaveCount(1)
    await expect(page.getByTestId('gif-history-item').first()).toContainText(newEntry.file.name)
    await expect
      .poll(async () => (await readProject(userData)).gifHistory?.length ?? 0, { timeout: 10_000 })
      .toBe(1)
    expect((await readProject(userData)).gifHistory![0].file.path).toBe(newEntry.file.path)
    expect(existsSync(join(projectDir, gifFile))).toBe(true)
    expect(existsSync(join(projectDir, newEntry.file.path))).toBe(true)

    /* 15. 左上角「返回上一级」：操作页 → 模板列表 → 图标首页 */
    await page.getByTestId('back-button').click()
    await expect(page.getByTestId('template-card')).toHaveCount(1)
    await page.getByTestId('back-to-launcher').click()
    await expect(page.getByTestId('feature-gif')).toBeVisible()
  } finally {
    await app.close().catch(() => undefined)
    await mock.close()
  }
})
