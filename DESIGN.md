# 图片工作台（买家秀合成）桌面应用设计文档

日期：2026-12-26
状态：待评审

## 1. 背景与目标

电商商品需要批量产出「买家秀」素材：同一件商品，在多个不同家庭场景、不同人物下生成真实手机拍摄感的 2×2 四宫格买家秀，再切图填入 3 张营销拼图模板，最终合成 3 帧循环 GIF，用于投放或商品详情页。

原计划在 open-ai-canvas 中做成内置插件节点，但该仓库的第三方插件 Web 运行时尚未实现（`sandbox` 渲染器只是占位），无法在不改主应用源码的情况下承载自定义交互界面。因此改为做一个**独立的桌面端应用**「图片工作台」，完整承载这套工作流，数据保存在本机，不依赖现有后端服务。

### 目标

- Windows 桌面应用（架构上可跨平台），单窗口宽屏左右布局，默认窗口 1440×900，最小 1120×720。
- 左侧素材区：导入 1 张或多张商品参考图；导入 3 张模板图。
- 提示词：用配置的文本模型一次生成 3 份提示词，场景和人物互不相同，回填为可编辑文本。
- 出图：3 份提示词**并发**生成 3 张 2×2 四宫格买家秀图，每张切成 4 张，每组选 3 张，共 9 张。
- 模板蒙版：每张模板可圈定 3 个圆角矩形区域并保存为该模板的蒙版配置，支持本机模板库复用；每组 3 张图按槽位嵌入对应模板的 3 个区域（类似 PS 剪贴蒙版），可拖动、缩放调整。
- GIF：3 组「模板 + 3 张图」各合成 1 张图，再把这 3 张合成图编码成 3 帧循环 GIF，可预览、导出和打开所在目录。
- 本地持久化：项目、素材、模板库、蒙版、提示词、选图、变换、生成结果和 GIF 全部落盘；重启应用后恢复，未完成的生成任务明确标记为中断并可重试。

### 非目标（首版）

- 不做账号体系、云同步、多人协作、服务端后端。
- 不做第三方插件包或扩展运行时。
- 不支持 PSD、自动识别模板照片区域、模板文字/贴纸编辑。
- 不支持超过 3 张模板 / 3 份提示词 / 每组选图不是 3 张；不做视频导出。
- 不做费用预估和账单统计（只记录每次请求的状态与耗时）。
- 不含自动更新服务器；首版通过安装包更新。

## 2. 技术选型

### 2.1 桌面框架

- **选定：Electron + React 19 + TypeScript + Vite（electron-vite）+ Tailwind CSS + Radix UI + Zustand + Zod + lucide-react。**
  - 主进程用 Node 能力处理本地文件、对话框、原子写盘、API Key 加密和模型请求，避免浏览器 CORS 问题，也避免把密钥暴露在渲染进程。
  - 渲染进程专注界面、Canvas 合成预览和本地 GIF 编码，重计算放到 Web Worker。
  - 生态成熟，Windows 打包（electron-builder，NSIS + portable）路径清晰，不需要额外语言工具链。
- 未选 Tauri：体积小、内存占用低，但需要 Rust 工具链，常用文件/对话框/存储能力要写 Rust 侧代码，首版开发与打包成本更高。后续如需减体积可再评估。
- 未选纯 Web/PWA：没有本地项目目录、模板库持久化、安全保存 API Key 和桌面文件对话框，不符合“独立桌面应用”。

### 2.2 依赖与模块

| 能力 | 选择 | 说明 |
| --- | --- | --- |
| 状态管理 | Zustand | 渲染进程项目状态与 UI 状态，状态变更统一在控制器中落盘 |
| 校验 | Zod | 项目状态、IPC 入参、提示词模型返回、供应商响应统一校验 |
| UI | Tailwind CSS + Radix UI 原语（Dialog、Tabs、Select、Tooltip、Toast 等） | 不用重型组件库，保持界面紧凑可控 |
| 图标 | lucide-react | 与轻量 UI 搭配 |
| 图片尺寸/哈希 | `image-size` + Node `crypto` | 主进程读取导入图片尺寸、计算模板 SHA-256 |
| GIF 编码 | `gifenc`（纯 JS，运行在 Web Worker） | 无需打包 FFmpeg 二进制，跨平台无原生依赖；3 帧图片足够快 |
| 测试 | Vitest（单元/集成）、Playwright（Electron E2E，可选阶段加入） | 纯逻辑与主进程用 Vitest；关键流程用 mock 供应商服务器做 E2E |
| 打包 | electron-builder | Windows NSIS 安装包 + 免安装 portable；macOS/Linux 预留配置 |
| 代码质量 | TypeScript strict、ESLint、Prettier | 提交前检查 typecheck、lint、test |

不引入原生 Node 模块（如 `better-sqlite3`、`sharp`），避免 Electron 原生模块重编译和跨平台打包问题；图片解码/裁剪/合成使用渲染进程 Canvas，元数据与存储用纯 JS/Node 内置能力。

## 3. 用户流程

```text
新建/打开项目
   ↓
[左栏] 导入商品参考图（可多张） + 导入 3 张模板图
   ↓
为每张模板圈定 3 个圆角矩形蒙版 → 保存（同时写入本机模板库，按图片哈希复用）
   ↓
[右栏 - 步骤 1] 一键生成 3 份提示词（文本模型） → 编辑确认
   ↓
[步骤 2] 一键生成图片 → 3 个任务并发，各生成 1 张 2×2 四宫格 → 自动切成 4 张
   ↓
每组从 4 张里选 3 张（共 9 张，选中顺序即槽位 1→3）
   ↓
[步骤 3] 生成动图 → 3 个模板页签内嵌入对应组的 3 张图 → 拖动/缩放调整
   ↓
[步骤 4] 选择帧间隔 → 合成 GIF → 预览 / 导出 / 打开所在目录
```

### 3.1 提示词规则

- 一次请求生成恰好 3 份提示词，结构化输出为 `{ prompts: [{ scene, person, prompt }] }`。
- 每份 `prompt` 要求：
  - 参考商品参考图，保持商品外形、颜色、图案、材质不变形；
  - 生成一张 **2×2 等分四宫格真实买家秀拼图**，四格等大、无缝铺满、无边框、无水印文字，真实手机拍摄感、自然光；
  - 同一份提示词的 4 格锁定同一场景、同一人物，用不同姿势/角度/景别展示买家秀；
  - 3 份提示词之间的场景和人物明显不同（不同家居空间、不同年龄/性别/穿搭的人物）；
  - 不生成营销文字、价格、水印或模板装饰（模板装饰来自模板图）。
- 可选「补充要求」输入附加到指令。
- 文本模型输入：如果配置声明该文本模型支持图片输入，且商品参考图本地可用，则随请求附带商品参考图（用于准确描述商品外观）；**不附带模板图**；不支持图片时纯文本生成，用“参考图中的商品”指代。
- 返回解析：接受纯 JSON 或代码块包裹的 JSON，必须恰好 3 项且 `prompt` 非空；失败时保留旧提示词并报错，不提交图片任务。

### 3.2 图片生成与切图选图

- 3 份提示词同时发起 3 个图片生成请求（`Promise.allSettled`），每组独立状态：待生成 / 生成中 / 切图中 / 已就绪 / 失败；失败组可单独重试，不影响其他组与已有结果。
- 图片模型输出强制 **1:1 方形**：优先使用供应商配置中声明的方形尺寸（`1:1` 比例或最大 `W×W` 像素值）；无法输出 1:1 时在选择该模型时就提示不可用。
- 参考图：按左栏商品参考图顺序全部传入；不传模板图。
- 生成结果保存为项目素材（四宫格原图），在渲染进程解码后按宽高二等分切成 4 张（顺序：左上、右上、左下、右下），每张导出 PNG 保存为素材并写入项目。
- 每组默认选中前 3 张，可取消/改选；最多且最终必须恰好 3 张，尝试选第 4 张时提示“每组只能选择 3 张，请先取消一张”。选中顺序即蒙版槽位 1→3 的填充顺序，可上下移动/交换调整顺序。
- 切图失败可单独重试切图；生成图明显不是四宫格时用户可重试本组。
- 重启恢复：应用退出时仍在进行中的生成任务无法续接，重启后标记为「已中断，请重试」，保留已有结果与选图；取消任务时中止请求并标记为已取消/可重试。

### 3.3 模板与蒙版

- 左栏固定「模板 1 / 2 / 3」三个槽位，与提示词/选图组 1/2/3 一一对应。
- 上传模板后进入蒙版编辑器：
  - 模板图作为底图按比例适配显示，3 个圆角矩形框（默认位置见设计值，见 6.4）可拖动移动、拖角点缩放，保持圆角矩形；
  - 归一化坐标（相对模板宽高 0..1）保存，最小尺寸 3%，不超出模板边界；圆角半径相对短边 0..0.5；
  - 框显示编号 1/2/3，选中高亮；「保存蒙版」校验 3 个框合法后写入项目与模板库；「取消」不修改。
- **本机模板库**：以模板图片内容 SHA-256 为键，保存 `{ hash, 图片副本, 宽高, 3 个蒙版 }`。再次上传同一张模板图（任意项目）时自动带出已保存的 3 个蒙版；保存蒙版时同步更新模板库。
- 替换模板图：若当前有已配置蒙版或模板库存在同图配置，弹确认提示“替换模板将清空该模板的蒙版配置”；替换后才清空该槽位蒙版，随后打开蒙版编辑器（若命中的模板库有配置则自动填充）。
- 蒙版只依赖模板图本身，换生成图/重新选图时直接复用。

### 3.4 合成与 GIF

- 只有 3 张模板均配置蒙版且 3 组均就绪并各选 3 张时，才能进入模板合成。
- 合成编辑器提供模板 1/2/3 页签；预览与最终导出共用同一 Canvas 渲染函数（预览额外叠加蒙版虚线与槽位编号，导出不含辅助线）。
- 每张选中图初始按 cover-fit 填满对应蒙版并居中，保持比例不拉伸；可在蒙版内拖动平移，用 `− / 滑杆 / +` 调整缩放（相对 cover 的 1×–4×），有「重置」；任何操作都经过夹紧，保证图片始终覆盖蒙版不露底。
- **GIF 逻辑画布**：3 张模板图宽高比必须一致（允许 1% 误差），否则在合成区和 GIF 按钮处明确提示「3 张模板图的宽高比例需一致」，禁用合成，不做拉伸、裁切或留白；宽高比一致但分辨率不同时，统一绘制到三者最大尺寸再按输出长边上限等比缩放的共同画布。
- 输出长边上限设置：1080 / 1440 / 1600 px，默认 1600；合成区与导出提示显示实际输出尺寸。
- 点击「合成 GIF」：先把 3 个模板按共同画布尺寸渲染为 3 张帧图像，再在 Web Worker 中用 `gifenc` 编码：
  - 3 帧按模板 1→2→3 顺序，每帧持续所选间隔，无限循环（loop=0）；
  - 帧间隔 1 秒 / 2 秒 / 3 秒，默认 2 秒；
  - 每帧 256 色量化 + 透明通道关闭（不透明画面）；
  - 编码过程中显示进度并可取消。
- 完成后 GIF 保存到项目 `exports/` 目录，显示预览（动图）、文件大小、输出尺寸；支持「打开所在目录」「另存为…」。
- 任意影响画面或帧间隔的修改（选图、蒙版、变换、帧间隔、模板）会把已有 GIF 标记为过期并显示「内容已变更，请重新合成」，旧 GIF 文件保留可查看，不自动删除。
- GIF 编码是本地过程，重启中断后状态回到可重新合成。

## 4. 界面设计

### 4.1 窗口与全局

- 单窗口；默认 1440×900，最小 1120×720，使用系统原生标题栏（首版不做自绘标题栏）。
- 顶部栏：应用名/项目名（可重命名）、保存状态（「已保存 / 保存中… / 保存失败」）、供应商设置按钮、项目列表/新建按钮。
- 配色跟随系统明暗主题（`prefers-color-scheme`），CSS 变量管理颜色/圆角/阴影；主操作、选中、成功、警告、错误语义色区分清晰。
- 全局错误用 Toast/内联提示，不弹出遮挡性弹窗；破坏性操作（删除项目、替换模板清空蒙版、删除模板库）使用确认对话框。
- 键盘可访问：按钮/表单有 `:focus-visible`，对话框有焦点管理；不依赖 hover 作为唯一入口。

### 4.2 主工作区（左右布局）

```text
┌────────────────────────────── 顶部栏 ──────────────────────────────┐
│ 图片工作台  项目名 ✎        已保存            [项目] [设置]         │
├──────────────┬─────────────────────────────────────────────────────┤
│ 左栏 320px   │ 右栏（自适应，纵向步骤区，可滚动）                   │
│              │                                                     │
│ 商品参考图   │ ① 提示词                                           │
│ [导入按钮]   │   文本模型 [选择]  图片模型 [选择]  补充要求 [____]  │
│ [缩略图列表] │   [ 一键生成提示词 ]                                │
│              │   ┌ 提示词1：场景 / 人物 ─────────────────────┐    │
│ 模板图       │   │ 可编辑 textarea                             │    │
│ [模板1 缩略] │   └────────────────────────────────────────────┘    │
│ 未配置蒙版   │   … 提示词2、提示词3                               │
│ [上传/编辑]  │                                                     │
│ [模板2]      │ ② 生成图片与选图                                   │
│ [模板3]      │   [ 一键生成图片 ]                                  │
│              │   ┌ 组1（模板1） 状态/重试 ────────────────────┐   │
│              │   │ 四宫格原图预览  4张切图勾选：1 2 3 4         │   │
│              │   │ 已选 3/3 槽位顺序：① ② ③  交换/移动          │   │
│              │   └────────────────────────────────────────────┘   │
│              │   … 组2、组3                                       │
│              │                                                     │
│              │ ③ 模板合成 / GIF                                   │
│              │   [模板1][模板2][模板3] 帧间隔[2秒] 输出长边[1600]  │
│              │   ┌──────── 合成预览（可拖动/缩放）────────┐       │
│              │   │ 模板底图 + 3 个蒙版裁剪内容            │       │
│              │   └────────────────────────────────────────┘       │
│              │   选中槽位：缩放 [-][──●──][+] [重置] [编辑蒙版]    │
│              │   [ 合成 GIF ]  进度…                              │
│              │   GIF 预览 + 大小 + [打开所在目录] [另存为]         │
└──────────────┴─────────────────────────────────────────────────────┘
```

- 左栏宽度固定约 320px，独立滚动；右栏可纵向滚动，步骤 ③ 在未满足条件时显示下一步要完成什么的提示。
- 宽屏下合成区与选图区可同屏显示；最小窗口下右栏滚动，不压缩左栏到不可用。
- 模板蒙版编辑器以节点内覆盖层/对话框形式打开（Radix Dialog 或侧滑面板），支持在最小窗口尺寸下操作。

### 4.3 交互细节

- 拖入图片文件到左栏对应区域或点击导入；上传后立即显示缩略图，导入失败内联报错且不加入列表。
- 商品参考图显示顺序编号（模型参考图顺序），可移除；模板槽位显示尺寸与「蒙版已配置 / 未配置」「来自模板库」标记。
- 步骤 ② 按钮在 3 份提示词非空、至少 1 张商品参考图、已选图片模型时才可用；每组卡片明确展示当前状态与错误，重试仅针对该组。
- 合成画布拖动使用 `setPointerCapture`；滚轮不用于缩放（避免误触），使用按钮/滑杆；拖动过程中使用 rAF 重绘。
- 蒙版编辑与合成拖动均支持 Esc 取消当前拖动、按钮重置；所有变换防抖 200ms 持久化。
- 生成中的文字/按钮使用明确 loading 状态；取消按钮有可见反馈。

## 5. 系统架构

### 5.1 进程与职责

```text
┌──────────────────────────── Electron 主进程 ─────────────────────────────┐
│ app 生命周期 / 窗口 / 自定义安全协议 wb-media://                            │
│ IPC 路由（Zod 校验入参）                                                   │
│ 项目与存储：projects / assets / template-library / exports / settings      │
│ 模型供应商：文本生成、图片生成、取消、错误归一化、下载图片                 │
│ API Key 加密：Electron safeStorage（绝不返回明文给渲染进程）               │
└───────────────────────────────────────────────────────────────────────────┘
             ▲  contextBridge preload（类型化 window.workbench，无 Node 权限）
             ▼
┌─────────────────────────── 渲染进程（React） ─────────────────────────────┐
│ Zustand 项目状态 + 控制器（动作编排、防抖落盘、作用域/卸载中止）           │
│ 组件：左栏素材、蒙版编辑器、提示词面板、组选图、合成编辑器、GIF 结果        │
│ Canvas 2D：切图、合成预览与导出帧渲染                                     │
│ Web Worker：gifenc GIF 编码                                               │
└───────────────────────────────────────────────────────────────────────────┘
             │ 共享纯逻辑 src/shared/*（类型、Zod、几何、校验、GIF 参数）
```

### 5.2 IPC 与安全边界

- BrowserWindow：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`（preload 仅用 `contextBridge`/`ipcRenderer`），禁用新窗口与导航到外部 URL；设置 CSP。
- preload 暴露 `window.workbench`：
  - `projects`: `list()`, `create(name)`, `open(id)`, `rename(id,name)`, `delete(id)`, `saveState(id, state)`（Zod 校验 + 串行写盘 + 原子重命名）
  - `assets`: `importImages(kind, source: "dialog" | "drop", paths?)`（对话框或拖入路径，返回 `MediaAsset` 元数据）、`saveBytes(projectId, kind, bytes: ArrayBuffer, ext, meta?)`（保存渲染进程生成的切图/合成帧/GIF）、`getMediaUrl(relativePath)`
  - `templates`: `findByHash(hash)`, `saveMasks(templateId?, hash, masks)`, `list()`, `remove(entryId)`
  - `providers`: `generatePrompts(request)`, `generateImage(taskId, request)`, `cancelTask(taskId)`；主进程通过 `webContents.send` 推送 `task:update`
  - `settings`: `getPublic()`（密钥只返回是否已配置）、`save(config)`（密钥单独用 safeStorage 加密保存）
  - `files`: `revealInFolder(path)`, `saveAs(path, suggestedName)`
- 自定义协议 `wb-media://project/<projectId>/<relativePath>`、`wb-template://<entryId>`：只解析允许根目录内的路径，拒绝 `..`、绝对路径和符号链接逃逸。
- API Key：用 `safeStorage.encryptString` 加密后写入 `config.json`，渲染进程永远拿不到明文；若系统加密不可用，拒绝持久化保存密钥（仅保留当前会话内存值）并明确提示。
- 日志与错误：不记录 Authorization 头、请求体中的图片 base64 或 API Key；错误信息只包含供应商返回的可读消息与状态码。
- 所有 IPC 入参用 Zod 校验；不信任渲染进程传入的任意文件路径（导入路径只接受通过系统对话框或 Electron `webUtils.getPathForFile` 得到的拖入文件）。

### 5.3 本地存储布局

应用数据目录使用 Electron `app.getPath("userData")`：

```text
<userData>/
  config.json                 # 外观/默认供应商/非敏感设置
  secrets.bin                 # safeStorage 加密后的密钥（键：providerId）
  templates/
    index.json                # 模板库条目：id、hash、name、imageFile、width、height、masks、updatedAt
    <templateId>.<ext>
  projects/
    index.json                # 项目摘要列表（id、name、updatedAt、封面路径）
    <projectId>/
      project.json            # 完整项目状态（见 5.4）
      assets/                 # 商品图副本、模板副本、四宫格原图、切图、合成帧
      exports/                # 导出的 GIF 等成品
```

- 写入策略：`project.json` / `index.json` 采用“写临时文件 → fsync/关闭 → 原子重命名”，避免断电写坏；项目状态在渲染进程防抖 300ms 合并写入，任务状态变化和窗口关闭前立即 flush。
- 素材文件以 `<uuid>.<ext>` 命名，状态里保存相对项目目录的路径与原始文件名、尺寸、字节数、MIME、哈希；扩展名按真实 MIME/探测结果规范化，不接受可执行扩展名。
- 打开项目时若发现引用的素材文件缺失，对应项显示清晰缺失提示并允许重新选择，不让整个项目崩溃。

### 5.4 项目数据模型（project.json）

```ts
type MediaAsset = {
  id: string;
  path: string;           // 相对项目目录，如 "assets/xxx.png" / "exports/xxx.gif"
  name: string;           // 原始文件名或生成名
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  sha256?: string;
};

type ProductRef = MediaAsset & { order: number };

type TemplateMask = {
  x: number; y: number; width: number; height: number; // 相对模板宽高 0..1
  radius: number; // 相对短边 0..0.5
};

type TemplateSlot = {
  index: 0 | 1 | 2;
  media?: MediaAsset;
  masks: TemplateMask[];        // 有效配置时恰好 3 个
  masksConfigured: boolean;
  libraryEntryId?: string;
};

type SlotTransform = { offsetX: number; offsetY: number; scale: number }; // offset 相对蒙版宽高，scale 1..4

type GroupStatus = "idle" | "generating" | "splitting" | "ready" | "failed" | "interrupted";

type BuyerShowGroup = {
  index: 0 | 1 | 2;
  status: GroupStatus;
  taskId?: string;
  error?: string;
  result?: MediaAsset;       // 未切分四宫格原图
  tiles?: Array<{ index: 0 | 1 | 2 | 3; media: MediaAsset }>;
  selected: number[];        // 选中的切图 index，长度必须为 3，顺序 = 蒙版槽位 1→3
  transforms: [SlotTransform, SlotTransform, SlotTransform];
};

type PromptDraft = { id: string; index: 0 | 1 | 2; scene: string; person: string; text: string };

type GifState = {
  status: "idle" | "encoding" | "ready" | "failed";
  file?: MediaAsset;         // exports/xxx.gif
  width?: number;
  height?: number;
  bytes?: number;
  frameDurationMs: 1000 | 2000 | 3000;
  outputLongEdge: 1080 | 1440 | 1600;
  stale: boolean;            // 画面或帧间隔已变更
  error?: string;
};

type ProjectState = {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  productRefs: ProductRef[];
  templates: [TemplateSlot, TemplateSlot, TemplateSlot];
  prompts: PromptDraft[];     // 生成后 3 项
  promptRun: { status: "idle" | "generating" | "failed"; error?: string };
  groups: [BuyerShowGroup, BuyerShowGroup, BuyerShowGroup];
  gif: GifState;
  settings: {
    textProviderId?: string;
    imageProviderId?: string;
    extraInstruction?: string;
  };
};
```

- `schemaVersion` 用于以后迁移；读取时异常字段回退默认值并保留合法部分。
- 界面状态（当前模板页签、编辑器开关、滚动位置等）不写入 `project.json`。

### 5.5 模型供应商适配

设置里可配置多个供应商：

```ts
type ProviderConfig =
  | { id; kind: "text"; protocol: "openai-chat"; name; baseUrl; apiKeyRef; model; supportsImages: boolean; headers?: Record<string,string>; params?: Record<string, unknown> }
  | { id; kind: "image"; protocol: "openai-images"; name; baseUrl; apiKeyRef; model; defaultSize: string; headers?: Record<string,string>; params?: Record<string, unknown> }
  | { id; kind: "image"; protocol: "openai-chat-image"; name; baseUrl; apiKeyRef; model; supportsReferences: boolean; headers?: Record<string,string>; params?: Record<string, unknown> };
```

- 文本 `openai-chat`：调用 `<baseUrl>/chat/completions`（兼容 OpenAI 协议）。提示词生成优先请求 JSON 输出，在请求里给出严格 schema 与示例；解析时兼容纯 JSON、代码块包裹 JSON 与 `response_format` 返回。模型声明 `supportsImages` 时把商品参考图以 `image_url`（data URL）附在 user 消息；否则纯文本。超时默认 120 秒，可取消。
- 图片 `openai-images`：无参考图调 `<baseUrl>/images/generations`，有参考图调 `<baseUrl>/images/edits`（multipart 传参考图文件，`size` 取配置的方形尺寸）；解析 `data[].b64_json` 或 `data[].url`（URL 仅允许 http/https，由主进程下载并限制大小如 50MB）；强制单张输出（`n=1`）。
- 图片 `openai-chat-image`：调用 `<baseUrl>/chat/completions`，消息包含文本提示词与（当 `supportsReferences` 为真时）参考图的 `image_url` data URL；从响应中解析图片：支持 `choices[0].message.images[]`、content 数组中的 image_url、Markdown 图片或 data URL 文本。适配常见网关模型。
- 图片尺寸：设置中 `defaultSize` 只允许方形（`1:1`、`1024x1024`、`1536x1536`、`2048x2048` 或自定义 `W×W` 校验），保存前校验；非方形在设置界面即拒绝。
- 错误归一化：401/403（密钥或权限）、429（限流）、超时/网络错误、参数错误、响应无图片等，保留供应商返回的可读 `message`，不泄露密钥。
- 请求全部在主进程发送；渲染进程只提交业务参数（prompt、参考图相对路径、供应商 ID），不接触 baseUrl 之外的密钥信息。

### 5.6 任务管理与并发

- 主进程 `TaskManager` 维护 `Map<taskId, { providerId, aborter, type }>`：
  - 图片生成 3 个任务由渲染进程分别调用 `generateImage(taskId, ...)` 且同时发起（不排队），实现 3 路并发；单个失败返回该任务错误，不影响其他任务。
  - `cancelTask(taskId)` 触发 `AbortController.abort()`，进行中的请求抛出取消错误，状态区分「已取消」。
  - 进度事件：任务开始/完成/失败/取消通过 `task:update` 推送给发起窗口。
- 供应商返回的图片由主进程保存到项目 `assets/`（或返回 ArrayBuffer 由统一保存函数落盘），返回 `MediaAsset`。
- 应用退出/刷新：`project.json` 记录组状态与 `taskId`。主进程没有任务持久化队列，启动时把状态为 `generating`/`splitting` 的组统一改为 `interrupted` 并保留旧 `tiles`/`result`/`selected`，UI 提示「上次生成被中断，请重试」，用户点击重试该组。编码中的 GIF 同理回到可重新合成。
- 取消/组件卸载/切换项目时，controller 释放订阅并中止本项目的等待；晚到的结果不得写入已切换后的项目状态（用当前项目 ID 守卫）。

### 5.7 切图与合成渲染

- 纯函数几何模块（`src/shared/geometry.ts`）：
  - `splitQuadrants(width, height)`：切分线 `[0, round(w/2), w]` × `[0, round(h/2), h]`，顺序左上、右上、左下、右下；
  - `maskPixelRect(mask, templateW, templateH)`；
  - `clampSlotTransform(transform, maskSize, imageSize)` 与 `slotDrawRect(maskSize, imageSize, transform)`：cover-fit + 缩放 1–4× + 平移夹紧，保证图片始终覆盖蒙版；
  - `clampMask(mask, minSize)` 与默认 3 个蒙版位置；
  - `resolveGifCanvasSize(sizes, longEdge)`：宽高比 1% 容差校验，取最大尺寸再按长边上限等比缩放。
- 渲染进程 Canvas 服务：
  - 切图：`createImageBitmap` 解码原图，用离屏 canvas 按 `splitQuadrants` 裁剪导出 PNG Blob，经 IPC 保存为素材。
  - 合成：`drawComposite(ctx, { templateImage, templateSize, masks, slotImages, slotTransforms, outputSize, showGuides })` 同时服务预览与导出帧；圆角路径 `ctx.roundRect`，`ctx.clip()` 后按 `slotDrawRect` 绘制图片；不同槽位之间互不影响。预览与导出共用同一函数，保证所见即所得。
  - 图片解码缓存按 `MediaAsset.path` 管理，切换模板/卸载时关闭 `ImageBitmap` 释放内存。
- 模板图片/生成图较大时合理限制：导入单张图片大小上限（如 50MB），需要缩放显示的预览使用等比绘制；切图与导出按需读取原图。

### 5.8 GIF 编码

- Worker 消息：`{ width, height, delayMs, frames: ArrayBuffer[] }`（3 帧 RGBA 像素）→ 返回 `ArrayBuffer`（GIF 字节）或错误信息。
- 使用 `gifenc`：
  - 对每帧 RGBA 做 256 色量化（`quantize(rgba, 256, { format: "rgb565" })`），`applyPalette(rgba, palette)` 生成索引帧；
  - `GIFEncoder()`，`writeFrame(index, width, height, { palette, delay: delayMs })` 三帧，`finish()` 取出 GIF 字节；loop 默认无限循环（0）。
- 取消：终止 Worker 并重建；进度以帧为单位回调（0/3、1/3…）。
- 主进程保存 GIF 到项目 `exports/gif-<yyyyMMdd-HHmmss>.gif`，返回 `MediaAsset`；界面通过 `wb-media://` 预览。
- 单元测试可在 Node 环境直接验证 Worker 同款编码函数：输出以 `GIF89a` 开头、含 3 帧、含循环扩展块与期望的帧延迟（由延迟换算到 GIF 百分之一秒）。

## 6. 关键实现约定

### 6.1 提示词结构化契约

- 系统指令固定写入 3.1 的全部要求；用户消息包含「商品参考图名称/数量」、「补充要求」及输出格式要求。
- 输出 schema：

```json
{
  "prompts": [
    { "scene": "场景简述", "person": "人物简述", "prompt": "完整可直接使用的图片提示词" }
  ]
}
```

- Zod 校验：`prompts` 长度必须为 3；`prompt` 去空白后非空且长度在合理上限（如 4000 字符）；`scene`/`person` 可为空字符串。
- 解析失败重试 0 次（由用户点击重试），不自动消耗额外费用。

### 6.2 选图规则

- `nextTileSelection(selected, tileIndex)`：已选则取消；未选且数量 < 3 则追加到末尾；数量已满 3 返回原值并给出「每组只能选择 3 张，请先取消一张」。
- `moveSelectedTile(selected, from, to)`：调整槽位顺序。
- `canOpenCompositor(state)`：3 张模板都有图且蒙版已配置且 3 个蒙版合法；3 组均 `ready` 且有 4 个切图且 `selected.length === 3`。
- `canEncodeGif(state)`：`canOpenCompositor` 通过 + 3 张模板宽高比一致 + 3 组 `ready` + 图片解码就绪（运行时检查）。

### 6.3 模板蒙版默认值

- 框 1：`{ x: 0.04, y: 0.30, width: 0.44, height: 0.50, radius: 0.08 }`
- 框 2：`{ x: 0.52, y: 0.30, width: 0.44, height: 0.24, radius: 0.08 }`
- 框 3：`{ x: 0.52, y: 0.56, width: 0.44, height: 0.24, radius: 0.08 }`
（对应示例模板“左一大图 + 右上下两小图”的常见版式；用户可自由调整。）

### 6.4 状态与文件失效

- 下列操作将 `gif.stale = true`（若已有 GIF 文件）：改选/移动切图、编辑蒙版、替换模板、修改任一槽位变换、修改帧间隔、修改输出长边。
- 取消/失败不会清空已成功组的 `tiles`、`selected` 与 `transforms`；重试某组期间保留旧结果直到新结果替换。
- 删除项目、删除模板库条目、删除商品参考图时同步清理项目内不再被引用的素材文件（只在确认无引用后删除物理文件，避免误删共享素材）。

### 6.5 性能与限制

- 3 个图片任务并发；文本与图片请求互不阻塞界面。
- 单张导入图片上限 50MB；GIF 输出长边默认 1600px、上限 1600px；单项目素材与导出文件保存在项目目录，不塞进 `project.json`。
- 预览画布使用 `requestAnimationFrame` 合并高频拖动重绘；缩略图在导入/切图时生成并存为小尺寸缓存（如 256px），避免列表加载原图。

## 7. 错误处理与边界

- 未配置文本/图片供应商：对应步骤按钮禁用并显示「请先在设置中配置…」；设置入口直达。
- 供应商返回非 JSON / 份数不对 / 空 prompt：提示解析失败并保留原提示词，不发起图片生成。
- 3 个图片任务部分失败：失败组显示原因与「重试本组」，其余组与选图保留。
- 应用重启/崩溃：状态为生成中/切图中的作用域组变为 `interrupted` 并保留旧数据；编码中的 GIF 回到可重新合成。
- 模板宽高比不一致：合成区页签仍可分别编辑，但 GIF 按钮禁用并显示明确原因。
- 素材文件缺失/损坏：对应图片显示缺失占位与重新选择入口，不阻断其他素材。
- 安全相关：密钥加密失败拒绝落盘并提示；所有路径 IPC 校验，自定义协议拒绝越权读取；不记录密钥与图片内容日志。

## 8. 验证方案

- **单元测试（Vitest）**：
  - 契约：默认状态、Zod 校验、提示词解析（纯 JSON/代码块/份数错误/空 prompt）、选图上限与顺序、合成/GIF 前置条件、GIF 过期规则；
  - 几何：四宫格切分（含奇数尺寸）、蒙版归一化与夹紧、cover-fit、平移缩放夹紧、GIF 画布尺寸与宽高比校验；
  - 存储：临时目录下项目/素材/模板库读写、原子写、哈希复用、路径越权拒绝、缺失素材读取；
  - 供应商：本地 mock HTTP 服务器验证文本结构化解析、视觉输入开关、图片两种协议与图片下载、错误归一化、取消；
  - GIF：合成数据编码输出合法 GIF（头、帧数、循环扩展、延迟、尺寸）。
- **集成/E2E（Playwright Electron + mock 供应商）**：
  - 新建项目 → 导入商品图与 3 张模板 → 蒙版保存/模板库自动复用 → 生成提示词 → 并发出图与切分 → 选图 → 合成拖动 → 合成 GIF → 文件落盘与预览；重启应用恢复项目；单组失败重试；重启中断处理。
- **手工验收**：使用真实文本/图片供应商跑通完整流程，核对生成图质量与 GIF 预览；Windows NSIS 安装包与 portable 启动验证。
- **打包检查**：`electron-builder` 产物包含主进程/预加载/渲染资源与图标，无源码路径泄露；应用首次启动无报错。

## 9. 已定事项与待实现者决定

已定事项：

- 独立桌面应用，Electron + React + TS；本地目录存储；API Key 主进程 safeStorage 加密。
- 3 份提示词并发各生成 1 张 2×2 四宫格，切成 4 张后每组选 3 张；组 i → 模板 i，选中顺序对应槽位 1→3。
- 模板蒙版每张各存一份 3 个圆角矩形，按图片哈希进本机模板库复用；替换模板需确认清空旧蒙版。
- GIF 为模板 1/2/3 组成的 3 帧循环动图；模板宽高比需一致（±1%），默认 2 秒/帧、输出长边 1600。

待实现者决定（不改变上述行为）：

- 具体依赖版本与 electron-vite 模板配置；
- 图标/品牌视觉细节与具体色板；
- GIF 量化参数与 Worker 进度粒度的微调；
- 是否在首版加入 Playwright E2E（建议加入，至少覆盖主流程与 mock 供应商）。
