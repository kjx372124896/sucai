# 图片工作台（买家秀合成）

Windows 桌面应用：导入商品参考图与 3 张模板图，用文本模型一次生成 3 份互不重复的提示词与 1 条两行推荐语，并发各生成 1 张 2×2 四宫格买家秀图，切成 4 张后每组选 3 张，按圆角矩形蒙版嵌入 3 张模板并可拖动/缩放，推荐语渲染在每张模板的文字蒙版区域，最后合成 3 帧循环 GIF 导出。一个模板（3 张模板图 + 蒙版）可反复用于不同商品：每个商品合成 GIF 后会自动记入历史记录，「清空本轮」即可换下一个商品继续用同一模板生成。

- 技术栈：Electron + React 19 + TypeScript（strict）+ Vite（electron-vite）+ Tailwind CSS + Radix UI（Dialog）+ Zustand + Zod + lucide-react + image-size + gifenc（Web Worker 编码）
- 数据全部保存在本机，不依赖任何后端服务；设计文档见 `DESIGN.md`，实施计划见 `IMPLEMENTATION_PLAN.md`

## 功能一览

1. **首页与模板**：打开应用先进入图标首页（当前只有「动图」）；点击「动图」进入模板列表/新建模板页；新建或打开模板后进入操作页。顶部栏左上角有「返回上一级」（操作页 → 模板列表；模板页 → 图标首页），可点击重命名模板；应用不显示原生菜单栏（File/Edit/View/Window）。300ms 防抖自动保存，任务状态变化立即落盘。
**分步导航**：操作页右侧顶部是四步导航栏——**1 生成提示词 → 2 生成并选图 → 3 GIF 合并 → 4 历史记录**，可随时点击切换，已完成的步骤显示 ✓。每一步完成自动跳到下一步：提示词生成成功 → 第 2 步；三组全部就绪且各选满 3 张 → 第 3 步。GIF 合成成功会自动保存到历史记录，但停留在第 3 步、不自动跳转到历史记录。打开模板时进入第一个未完成的步骤（1→2→3，不自动进入历史记录）；「清空本轮」后回到第 1 步。左侧素材区（参考图与模板蒙版）在所有步骤都可见。
2. **素材区（左栏）**：导入/拖入多张商品参考图（编号即模型参考图顺序）；3 个固定模板槽位，上传后进入蒙版编辑器。
3. **模板蒙版与文字蒙版**：每张模板 3 个图片蒙版圆角矩形区域 + 1 块文字蒙版区域（推荐语渲染位置，默认位于模板底部的圆角横幅；均可拖动移动、右下角手柄缩放、圆角滑杆、重置默认位置）。保存后写入项目并同步到按图片 SHA-256 索引的本机模板库（含文字蒙版）；再次上传同一张模板图会自动带出蒙版与文字蒙版。
4. **提示词与推荐语**：文本模型一次返回 1 条两行推荐语（`tagline`，按 `\n` 分行，每行 8–12 个字、共 16–24 个字；模型只返回一行时会在中间附近自动拆成两行，不合规则报格式错误）与恰好 3 份提示词（场景/人物/正文）；第 1 步提供「推荐语」编辑框（实时显示每行字数与合规提示），提示词与推荐语均可直接编辑；失败时保留旧内容。
5. **出图与选图**：3 份提示词**并发**生成 3 张四宫格 → 自动切成 4 张 PNG；每组恰好选 3 张（尝试选第 4 张会提示「每组只能选择 3 张，请先取消一张」），选中顺序即槽位 1→3；支持单组重试与重试切图。
6. **模板合成**：3 个模板页签；点击预览选中槽位后拖动平移、−/滑杆/+ 缩放（cover 的 1×–4×，始终不露底）、重置；预览与导出共用同一 Canvas 渲染函数。推荐语以两行白字 + 半透明深色圆角底渲染在文字蒙版内（字号按区域自动收缩）；推荐语为空时预览用虚线框标出文字蒙版并在导出时不绘制文字。
7. **GIF**：第 3 步左侧为模板 1/2/3 合成预览，右侧为合成参数（帧间隔 1/2/3 秒；输出按模板宽高比、长边上限 1600 px 且不放大）；「清空本轮」「合成 GIF」在步骤说明右侧。左右两栏等高，右侧动图展示区占满剩余高度并随左栏拉长；点击动图可在放大对话框中查看原比例大图（可另存为、打开所在目录、关闭）。画布下方可**直接编辑推荐语**（实时校验并刷新预览；修改推荐语或文字蒙版会让已有 GIF 变为过期）。3 帧按模板 1→2→3 顺序（每帧使用各自模板的文字蒙版渲染同一条推荐语），256 色、无限循环；合成成功即自动保存到历史记录（弹提示，不跳转），可预览、打开所在目录、另存为。任意影响画面的修改会让已有 GIF 变为过期（步骤 3 的 ✓ 消失），重新合成即可。
8. **历史记录与换下一个商品（第 4 步）**：每次点击「合成 GIF」成功后自动保存为一张历史卡片（无需手动保存）；第 4 步「历史记录」只用卡片网格展示每次生成好的 GIF（最新在前），不显示「本轮 GIF」卡片。点击卡片可打开放大对话框查看原比例大图；每张卡片可「另存为…」或删除记录（确认后只删除记录，GIF 文件仍保留在模板文件夹的 exports 目录）。第 3 步的「清空本轮」确认后，参考图、提示词、推荐语、三组生成结果与当前 GIF 记录被清空，自动回到第 1 步；模板图片与蒙版（含文字蒙版）、供应商选择和历史卡片保留，可直接处理下一个商品。清空只重置界面/项目状态，本轮产生的图片与 GIF 文件仍保留在模板项目的 `assets/exports` 目录中。
9. **恢复与容错**：重启后恢复模板与当前进度；生成/切图中被中断的组显示「已中断，请重试」并保留旧切图与选图；3 张模板宽高比不一致（超过 1% 容差）时禁用合成并提示；缺失素材显示占位提示。

## 系统要求

- Windows 10 x64 及以上（打包目标为 NSIS 安装包与免安装 portable；macOS/Linux 预留了 electron-builder 配置，未在本版本验证）
- 仅开发/打包需要：[bun](https://bun.sh)（包管理器固定为 bun，不提交 `package-lock.json`）

## 开发命令

```powershell
bun install          # 安装依赖（electron 二进制由 trustedDependencies 允许 postinstall 下载）
bun run dev          # 开发模式（electron-vite dev，热更新渲染进程）
bun run test         # Vitest 单元/集成测试
bun run typecheck    # 类型检查（node + web 两套 tsconfig）
bun run lint         # ESLint
bun run format       # Prettier 格式化
bun run build        # 构建主进程 / preload / 渲染进程到 out/
bun run e2e          # Playwright Electron 端到端（需先 bun run build）
bun run package      # 构建并打包：release/ 下生成 NSIS 安装包与 portable
bun run package:dir  # 只生成 release/win-unpacked 目录（快速冒烟）
bun run icons        # 重新生成 build/icon.png 与 build/icon.ico
```

> `bun run dev` 需要本机可用的 Electron 二进制；若 `node_modules/electron/dist` 缺失，可执行 `node node_modules/electron/install.js`。

## 供应商配置说明

打开「设置」（首页右上角或顶部栏「设置」）→ 添加文本模型与图片模型 → 选择默认文本/图片模型 → 保存。

| 类型 | 协议 | 调用接口 | 关键字段 |
| --- | --- | --- | --- |
| 文本 | `openai-chat` | `POST <Base URL>/chat/completions`（带 `response_format: json_object`） | 模型名、`supportsImages`（开启后把商品参考图以 `image_url` data URL 附带） |
| 图片 | `openai-images` | 无参考图：`POST <Base URL>/images/generations`；有参考图：`POST <Base URL>/images/edits`（multipart，`image[]`、`size`、`n=1`） | 模型名、`defaultSize` |
| 图片 | `openai-chat-image` | `POST <Base URL>/chat/completions`，从 `message.images[]`、content 中的 `image_url`、Markdown 图片或 data URL 文本解析图片 | 模型名、`supportsReferences`（是否附带参考图） |

- **Base URL**：必填 `http(s)://` 地址，例如 `https://api.openai.com/v1`，应用会自动拼接接口路径。
- **API Key**：只经 IPC 单方向进入主进程，使用 Electron `safeStorage` 加密后写入 `secrets.bin`，渲染进程永远拿不到明文；界面只显示「已配置」。若系统安全存储不可用，保存新密钥会被拒绝并提示。留空表示保持原密钥，勾选「清除密钥」才会删除。
- **方形尺寸**：图片模型输出必须为 1:1 方形。`defaultSize` 仅接受 `1:1`、`1024x1024`、`1536x1536`、`2048x2048` 或自定义 `W×W`（64–8192，宽高相等），非方形在设置界面即被拒绝。
- 文本模型返回必须恰好 3 项 `{ prompts: [{ scene, person, prompt }] }`（兼容纯 JSON 与代码块包裹的 JSON）；解析失败会报错并保留旧提示词，不会发起图片生成。
- 错误归一化：401/403（密钥或权限）、429（限流）、超时（默认 120 秒）、网络错误、参数错误、响应无图片等都会显示为可读中文提示，且不会包含 API Key。

## 数据目录与备份

应用数据保存在 Electron `userData` 目录，Windows 默认为：

```text
%APPDATA%\图片工作台\
  config.json                 # 供应商非敏感配置、默认供应商
  secrets.bin                 # safeStorage 加密后的密钥（键：providerId）
  templates\                  # 本机模板库
    index.json                # 条目：id、hash（图片 SHA-256）、宽高、3 个蒙版
    <templateId>.<ext>        # 模板图片副本
  projects\
    index.json                # 项目摘要列表
    <projectId>\
      project.json            # 完整模板状态（模板与蒙版、提示词、选图、变换、GIF 状态、GIF 历史记录等）
      assets\                 # 商品图、模板副本、四宫格原图、切图（「清空本轮」后仍保留）
      exports\                # 导出的 GIF（含已保存到历史记录的 GIF）
```

- **备份**：退出应用后复制整个 `%APPDATA%\图片工作台` 目录即可；恢复时覆盖回同一位置。
- **隔离数据目录**：设置环境变量 `WORKBENCH_USER_DATA=<目录>` 可让应用使用指定目录（E2E 测试即用此方式，不会污染真实数据）。
- `project.json`、`index.json` 等均采用「写临时文件 → fsync → 原子重命名」，避免断电写坏。
- 自定义协议 `wb-media://project/<projectId>/<relativePath>` 与 `wb-media://template/<imageFile>` 只解析到上述根目录内的文件，拒绝 `..`、编码绕过、绝对路径与符号链接逃逸。

## 测试与 E2E

- **单元/集成（Vitest，`bun run test`）**：共享契约与提示词解析、选图规则、几何计算、GIF 编码（gifuct-js 解码校验帧数/延迟/循环）、本地存储（原子写、项目/素材/模板库、路径越权拒绝）、设置与密钥加密、文本/图片供应商（本地 mock HTTP）、任务管理、IPC 入参校验、渲染进程仓库/控制器/合成/GIF 导出逻辑。
- **端到端（Playwright Electron，`bun run e2e`）**：`e2e/workflow.spec.ts` 启动构建产物 `out/main/index.js`（临时 userData），内置本地 mock 供应商（`e2e/mock-provider.ts`，实现 `/chat/completions`、`/images/generations`、`/images/edits` 并返回四宫格测试图与两行推荐语），覆盖：原生菜单栏已隐藏 → 配置供应商 → 首页点「动图」→ 新建模板 → 导入参考图 → 3 张模板蒙版保存（含拖动并保存文字蒙版）与模板库复用（含文字蒙版）→ 第 1 步生成提示词与推荐语并自动跳到第 2 步 → 修改提示词、校验推荐语字数 → 第 2 步 3 路并发出图切图并自动跳到第 3 步 → 第 4 张选图被拒/改选/调整槽位（重新选满会再次自动跳到第 3 步）→ 第 3 步合成拖动缩放 → 直接编辑推荐语（非法提示、合规写入并刷新预览）→ 合成 GIF 后自动保存历史卡片且停留在第 3 步 → 左右两栏等高且动图展示区拉长 → 点击动图放大预览（ESC 关闭）→ 另存为 → 第 4 步历史卡片展示、点击放大与关闭、另存为 → 重启恢复（回到第 3 步，提示词、推荐语、各步骤数据与历史齐全）→ 单组失败与单独重试（成功后自动跳到第 3 步，不写入历史）→ 生成中重启变为「已中断」并重试恢复 → 清空本轮（回到第 1 步，推荐语清空，模板/文字蒙版与历史保留）→ 同一模板处理下一个商品并依次自动跳转、自动保存第二张卡片 → 卡片删除（文件仍在磁盘）→ 左上角「返回上一级」逐级返回。原生文件对话框通过在测试中替换主进程 `dialog.showOpenDialog/showSaveDialog` 驱动。

## 已知限制

- 应用退出时仍在进行的生成任务无法续接：重启后标记为「已中断，请重试」，旧结果与选图保留；GIF 编码中断同理回到可重新合成。
- GIF 输出长边上限 1600 px；只输出 3 帧循环 GIF，不支持视频导出。
- GIF 编码进度粒度为粗粒度（渲染/量化/保存三个阶段），编码本身在一次 Worker 调用内完成。
- 删除商品参考图、模板槽位仅从项目状态移除，对应物理素材文件在删除整个项目时一并清理；「清空本轮」只重置状态，本轮素材与 GIF 文件仍保留在模板项目目录中（删除模板时一并删除）。
- 首版不做账号、云同步、模板文字/贴纸编辑、PSD、自动识别模板照片区域、费用统计与自动更新。
- 安装包未配置代码签名证书，首次运行可能触发 Windows SmartScreen 提示；应用图标由 `scripts/generate-icons.mjs` 以简单几何图形生成。

## 目录结构

```text
src/
  shared/      # 主进程与渲染进程共用的纯逻辑：契约、Zod schema、IPC 契约、几何、GIF 编码
  main/        # Electron 主进程：窗口、存储、设置与密钥、供应商适配、任务管理、IPC、wb-media 协议
  preload/     # contextBridge 暴露类型化 window.workbench（沙箱化，依赖已打包进产物）
  renderer/    # React 界面：Zustand 仓库、控制器与各步骤面板、Canvas 合成、GIF Worker
e2e/           # Playwright Electron 端到端测试与 mock 供应商
scripts/       # 图标生成脚本
build/         # 应用图标（icon.png / icon.ico）
```

## 安全设计摘要

- `BrowserWindow`：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；禁用新窗口与外部导航；`index.html` 设置 CSP；preload 只通过 `contextBridge` 暴露白名单 API。
- 所有 IPC 入参经 Zod 校验；渲染进程不能传入任意文件路径（导入仅经系统对话框或 `webUtils.getPathForFile`，项目内路径经安全相对路径校验再解析）。
- 主进程日志与错误消息不包含 Authorization 头、API Key 或请求体中的图片 base64。
- 图片 URL 下载仅允许 `http/https`，限制 50MB 并校验真实图片内容；导入单张图片上限 50MB，仅接受 PNG/JPG/WebP。
