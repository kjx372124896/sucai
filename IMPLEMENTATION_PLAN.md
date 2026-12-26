# 图片工作台（买家秀合成）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从零构建独立桌面应用「图片工作台」：导入商品参考图与 3 张模板图，生成 3 份互不重复的提示词并并发各生成 1 张 2×2 四宫格买家秀图，切成 4 张选 3 张，以蒙版嵌入 3 张模板并可拖动缩放，最后合成 3 帧循环 GIF 并导出。

**Architecture:** Electron 主进程负责窗口、安全 IPC、项目/素材/模板库本地存储（原子 JSON + 文件目录 + SHA-256 模板库）、API Key 加密（safeStorage）和模型供应商请求；preload 通过 `contextBridge` 暴露类型化 `window.workbench`；渲染进程用 React + Zustand 管理项目状态与工作流，Canvas 2D 完成切图、合成预览与导出帧，Web Worker 用 `gifenc` 编码 GIF。共享纯逻辑放在 `src/shared`，由主进程和渲染进程共同引用并用 Vitest 覆盖。

**Tech Stack:** Electron、React 19、TypeScript（strict）、Vite（electron-vite）、Tailwind CSS、Radix UI、Zustand、Zod、lucide-react、image-size、gifenc、Vitest、Playwright（Electron E2E）、electron-builder；包管理使用 bun。

**Spec:** `DESIGN.md`（与本计划同目录）

## Global Constraints

- Electron 安全基线：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；preload 只用 `contextBridge`/`ipcRenderer`；禁用新窗口与外部导航；设置 CSP。
- API Key 只在主进程使用 `safeStorage` 加密保存到 `secrets.bin`；不可用时拒绝落盘并提示；密钥明文绝不进入渲染进程、日志、错误消息、URL。
- 不引入原生 Node 模块（如 better-sqlite3、sharp、ffmpeg-static）；图片解码/裁剪/合成使用渲染进程 Canvas，GIF 使用 `gifenc` Web Worker。
- `project.json` 只存轻量 JSON（路径、尺寸、哈希、蒙版、变换、状态）；图片/GIF 保存在项目 `assets/`、`exports/` 目录；JSON 写入使用临时文件 + 原子重命名。
- 流程固定：3 份提示词 → 3 个图片任务并发（`Promise.allSettled`）→ 每份生成 1 张 2×2 四宫格 → 切 4 张 → 每组恰好选 3 张（共 9 张，选中顺序 = 槽位 1→3）→ 组 i 嵌入模板 i → 模板 1/2/3 合成 3 帧 GIF。
- 模板蒙版：每张模板 3 个归一化圆角矩形（0..1，最小尺寸 3%，半径 0..0.5 短边），保存到项目并写入按图片 SHA-256 索引的本机模板库；替换模板需确认清空旧蒙版。
- GIF：3 张模板宽高比必须一致（1% 容差），否则禁用并提示；3 帧循环（loop=0）；帧间隔只允许 1000/2000/3000ms（默认 2000）；输出长边只允许 1080/1440/1600（默认 1600）。
- UI 遵循设计文档布局与明暗主题，使用 Tailwind + CSS 变量，保留 `:focus-visible` 与键盘可用性；不使用重型组件库。
- 包管理器固定 bun（提交 `bun.lock`，不提交 `package-lock.json`/`pnpm-lock.yaml`）；不提交 `node_modules/`、`out/`、`dist/`、`release/`。
- Git 提交说明：`<type>(<scope>): <业务模块> - <变更摘要>`，每个提交末尾带 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。

## Review Focus

1. 3 张模板宽高比不一致、蒙版未配置满 3 个或选图不足 3 张时尝试合成 GIF → 明确提示并阻止，不导出拉伸/裁切/留白结果（Task 2 `canOpenCompositor`、Task 3 `resolveGifCanvasSize`、Task 11/12 按钮禁用与错误展示）。
2. 文本模型返回非 JSON、份数不是 3、prompt 为空或响应超时 → 报错并保留旧提示词，不发起图片请求（Task 2 解析测试、Task 5 供应商错误归一化、Task 10 控制器失败分支）。
3. 3 个图片任务之一失败/被取消，或应用在生成中被重启 → 其余组、选图与蒙版保留；失败组单独重试；重启后生成中的组变为 `interrupted` 并保留旧切图（Task 2 `markInterruptedTasks`、Task 6 `TaskManager` 并发/取消、Task 10 控制器）。
4. 每组尝试选第 4 张，或 3 组未全部选满 3 张就进入合成 → 第 4 张被拒绝并提示，未满足条件时合成入口保持禁用（Task 2 选择规则、Task 10 选图 UI、Task 11 入口校验）。
5. 重启后素材文件缺失、自定义协议/IPC 收到越权路径、或密钥写入失败 → 缺失素材显示可恢复占位；协议与 IPC 拒绝根目录外路径；密钥不落盘明文且错误中不泄漏（Task 4 存储与路径测试、Task 5 密钥测试、Task 6 IPC Zod 测试、Task 7 项目恢复）。

---

### Task 1: 初始化 Electron + React + TypeScript 工程

**Files:**
- Create: `package.json`、`bun.lock`、`.gitignore`、`electron.vite.config.ts`、`tsconfig.json`、`tsconfig.node.json`、`tsconfig.web.json`、`vitest.config.ts`、`eslint.config.js`、`.prettierrc`、`src/main/index.ts`、`src/preload/index.ts`、`src/renderer/index.html`、`src/renderer/src/main.tsx`、`src/renderer/src/App.tsx`、`src/renderer/src/styles.css`、`src/shared/smoke.test.ts`

**Interfaces:**
- Produces：脚本 `dev`（`electron-vite dev`）、`build`（`electron-vite build`）、`typecheck`（分别检查 node/web tsconfig）、`test`（`vitest run`）、`lint`（eslint）、`format`（prettier）；目录 `src/main`、`src/preload`、`src/renderer/src`、`src/shared`；Tailwind 入口 `styles.css`；`.gitignore` 忽略 `node_modules/`、`out/`、`dist/`、`release/`、`.vite/`、`coverage/`、`*.log`。

- [ ] **Step 1: 初始化仓库与依赖**

```bash
cd /f/图片工作台 && git init -b main
bun add react react-dom zustand zod lucide-react gifenc image-size @radix-ui/react-dialog @radix-ui/react-tabs @radix-ui/react-select @radix-ui/react-tooltip @radix-ui/react-toast
bun add -d electron electron-vite vite @vitejs/plugin-react typescript @types/react @types/react-dom @types/node tailwindcss @tailwindcss/vite vitest eslint prettier typescript-eslint
```

按 `electron-vite` 约定配置主进程入口 `src/main/index.ts`、preload 入口 `src/preload/index.ts`、渲染入口 `src/renderer/index.html`；主进程创建 `BrowserWindow`（`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，`width: 1440, height: 900, minWidth: 1120, minHeight: 720`）并加载渲染页；渲染页显示「图片工作台」占位。

- [ ] **Step 2: 写第一个测试并运行**

`src/shared/smoke.test.ts`：断言 `1 + 1 === 2` 与共享目录可被 Vitest 发现。Run: `cd /f/图片工作台 && bun run test`，Expected: 1 passed。再运行 `bun run typecheck && bun run lint && bun run build`，Expected: 全部通过并生成 `out/`。

- [ ] **Step 3: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add -A && git commit -m "chore(setup): 工程脚手架 - 初始化 Electron 与 React 工作台" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 2: 共享契约、提示词解析与选择规则

**Files:**
- Create: `src/shared/contracts.ts`、`src/shared/schemas.ts`
- Test: `src/shared/contracts.test.ts`

**Interfaces:**
- Consumes: `zod`。
- Produces（`contracts.ts` 导出类型/常量/函数）：
  - 常量：`GIF_FRAME_DURATIONS_MS = [1000, 2000, 3000] as const`、`GIF_OUTPUT_LONG_EDGES = [1080, 1440, 1600] as const`、`SELECTED_TILE_COUNT = 3`、`SELECTION_LIMIT_ERROR = "每组只能选择 3 张，请先取消一张"`、`TEMPLATE_ASPECT_ERROR = "3 张模板图的宽高比例需一致，请更换同比例模板"`。
  - 类型：`MediaAsset`、`ProductRef`、`TemplateMask`、`TemplateSlot`、`SlotTransform`、`GroupStatus`、`BuyerShowGroup`、`PromptDraft`、`GifState`、`ProjectState`、`ProviderConfig`（字段与 DESIGN.md 5.4/5.5 一致，其中 `GifState.outputLongEdge: 1080 | 1440 | 1600`、`stale: boolean`）。
  - `createDefaultProjectState(name: string, id: string, now?: string): ProjectState`：3 个模板槽位、3 个组（`status: "idle"`, `selected: []`, `transforms: [{offsetX:0,offsetY:0,scale:1}×3]`）、`gif: { status:"idle", frameDurationMs:2000, outputLongEdge:1600, stale:false }`。
  - `normalizeProjectState(raw: unknown): ProjectState`：使用 Zod 容错解析，非法/缺失字段回退默认值，保留合法素材与状态；固定模板与组长度为 3。
  - `parsePromptResponse(raw: string): PromptDraftInput[]`（`PromptDraftInput = { scene: string; person: string; prompt: string }`）：先 `trim`，剥离可选的 ```` ```json ... ``` ```` 围栏，`JSON.parse` 后 Zod 校验 `{ prompts: [...] }` 恰好 3 项且 `prompt` 非空（长度 ≤ 4000）；失败抛 `Error("提示词生成结果格式无效：...")`。
  - `nextTileSelection(selected: readonly number[], tileIndex: number): { selected: number[]; error?: string }`。
  - `moveSelectedTile(selected: readonly number[], from: number, to: number): number[]`。
  - `canOpenCompositor(state: ProjectState): { ok: boolean; reason?: string }`：3 张模板有图、`masksConfigured` 且 3 个合法蒙版；3 组 `status === "ready"`、有 4 个切图、`selected.length === 3`。
  - `isValidMask(mask: TemplateMask): boolean`（0..1 内，宽高 > 0，radius 0..0.5）。
  - `invalidateGif(state: ProjectState): ProjectState`：`gif.stale = true`（保留已有 `file`）。
  - `markInterruptedTasks(state: ProjectState): ProjectState`：把所有 `generating`/`splitting` 组改为 `interrupted` 并保留旧 `result/tiles/selected/transforms`；`gif.status === "encoding"` 改为 `failed` 且 `error = "GIF 编码被中断，请重新合成"`。
  - `zodSchemas`（`schemas.ts`）：IPC 入参与 provider 配置校验 schema（Task 5/6 使用）。
- `promptJsonSchema`（`schemas.ts`）：发给文本模型的 JSON 结构说明对象，`prompts` 数组 3 项 `{ scene, person, prompt }`。

- [ ] **Step 1: 写失败测试**

`src/shared/contracts.test.ts` 覆盖：
- 默认状态 3 模板/3 组/默认 GIF 参数（2000ms、1600、stale=false）；
- `normalizeProjectState(undefined)` 不抛错且返回默认结构；保留合法 `productRefs`；
- `parsePromptResponse` 接受纯 JSON、代码块 JSON；拒绝非法 JSON、2 份、4 份、空白 prompt、超长 prompt；
- `nextTileSelection([], 2)` → `[2]`，再选 2 → `[]`，已满 3 张再选第 4 张返回原数组与 `SELECTION_LIMIT_ERROR`；`moveSelectedTile([0,1,2], 2, 0)` → `[2,0,1]`；
- `canOpenCompositor` 未配置模板/选图不足时 `ok: false`，全部就绪时 `{ ok: true }`；
- `invalidateGif` 保留 file 并置 stale；`markInterruptedTasks` 把 generating/splitting 组置 interrupted、保留 tiles/selected，encoding GIF 置 failed。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL（模块不存在）。

- [ ] **Step 2: 实现 contracts.ts 与 schemas.ts**

按 Interfaces 实现，纯函数、无 Electron/DOM 依赖。`normalizeProjectState` 的 Zod schema 对 `project.json` 版本容错，未知字段丢弃或保留 `schemaVersion: 1`。

- [ ] **Step 3: 运行测试通过**

Run: `cd /f/图片工作台 && bun run test`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/shared && git commit -m "feat(shared): 共享契约 - 新增项目状态、提示词解析与选图规则" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 3: 几何计算、合成变换与 GIF 编码模块

**Files:**
- Create: `src/shared/geometry.ts`、`src/shared/gif-encoder.ts`
- Test: `src/shared/geometry.test.ts`、`src/shared/gif-encoder.test.ts`
- Modify: `package.json`（devDependency 增加 `gifuct-js` 用于测试解码）

**Interfaces:**
- Consumes: `TemplateMask`、`SlotTransform`、`GIF_FRAME_DURATIONS_MS`、`TEMPLATE_ASPECT_ERROR`（Task 2）。
- Produces（`geometry.ts`）：
  - `splitQuadrants(width, height): Array<{ index: 0|1|2|3; sx; sy; sw; sh }>`，切分线 `[0, round(w/2), w]` × `[0, round(h/2), h]`，顺序左上/右上/左下/右下；
  - `resolveGifCanvasSize(sizes: Array<{width;height}>, longEdge: number): { width; height }`，宽高比容差 1%，否则抛 `Error(TEMPLATE_ASPECT_ERROR)`；取最大宽高后等比缩放到长边 `≤ longEdge`，至少 1px；
  - `maskPixelRect(mask, templateW, templateH): { x; y; width; height; radius }`（radius = `mask.radius * Math.min(width, height)`）；
  - `clampSlotTransform(transform, maskSize, imageSize): SlotTransform`：scale 限制 `[1, 4]`；offsetX/Y 限制 `±(drawnSize - maskSize) / 2 / maskSize`（drawnSize 基于 cover 比例 `max(maskW/imgW, maskH/imgH) * scale`）；
  - `slotDrawRect(maskSize, imageSize, transform): { x; y; width; height }`（相对蒙版左上角，先夹紧再计算）；
  - `createDefaultMasks(): [TemplateMask, TemplateMask, TemplateMask]`（DESIGN.md 6.3 的值）；
  - `clampMask(mask, minSize = 0.03): TemplateMask`（宽高夹到 `[minSize, 1]`，位置夹到 `[0, 1-width]`，radius 夹到 `[0, 0.5]`）；
  - `moveMaskBy(mask: TemplateMask, dx: number, dy: number): TemplateMask` 与 `resizeMaskBy(mask: TemplateMask, dw: number, dh: number): TemplateMask`（供蒙版编辑器使用，内部调用 `clampMask`）。
- Produces（`gif-encoder.ts`）：
  - `encodeGifFrames(input: { width: number; height: number; delayMs: number; frames: Uint8Array[] }): Uint8Array`：`frames.length === 3` 且每帧长度 `width * height * 4`（RGBA），`delayMs ∈ {1000,2000,3000}`；用 `gifenc` 的 `quantize(rgba, 256, { format: "rgb565" })` + `applyPalette(rgba, palette)` + `GIFEncoder()`、`writeFrame(index, width, height, { palette, delay: delayMs })`、`finish()`；无限循环；参数非法抛中文错误。

- [ ] **Step 1: 写失败测试**

`src/shared/geometry.test.ts`：
- `splitQuadrants(1001, 801)` 精确结果与覆盖完整性；`resolveGifCanvasSize` 同比例不同分辨率取最大并受长边上限约束，宽高比不一致抛 `TEMPLATE_ASPECT_ERROR`；
- 默认蒙版合法；`clampMask({x:-0.5,y:0.9,width:0.01,height:0.9,radius:2})` → `{x:0,y:0.1,width:0.03,height:0.9,radius:0.5}`；
- cover-fit：蒙版 200×100、图片 1000×1000、scale 1 → 绘制矩形 200×200 且居中；任意偏移/缩放经夹紧后 `x <= 0 && y <= 0 && x + width >= maskW && y + height >= maskH`；
- `maskPixelRect` 半径换算正确；`moveMaskBy`/`resizeMaskBy` 不越界。

`src/shared/gif-encoder.test.ts`：
- 用 3 帧纯色/棋盘格 RGBA（如 8×6）调用 `encodeGifFrames({ width: 8, height: 6, delayMs: 2000, frames })`，断言返回字节以 `GIF89a` 开头；用 `gifuct-js` 的 `parseGIF` + `decompressFrames` 解码出 3 帧、尺寸 8×6，并核对帧延迟（2000ms → 200cs 或按库约定换算）与循环次数为无限；
- 帧数不是 3、帧长度不对、非法 delay 抛错。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现 geometry.ts 与 gif-encoder.ts**

按 Interfaces 实现。`gif-encoder.ts` 不引用 DOM/Electron，可在 Node 与 Worker 中运行。

- [ ] **Step 3: 运行测试通过**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/shared package.json bun.lock && git commit -m "feat(shared): 几何与编码 - 新增切图蒙版几何与 GIF 编码" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 4: 主进程存储、项目服务、素材与模板库

**Files:**
- Create: `src/main/storage/atomic-json.ts`、`src/main/storage/project-store.ts`、`src/main/storage/asset-store.ts`、`src/main/storage/template-library.ts`、`src/main/storage/media-path.ts`
- Test: `src/main/storage/*.test.ts`（临时目录 `mkdtemp`，测试后清理）

**Interfaces:**
- Consumes: `ProjectState`、`normalizeProjectState`、`createDefaultProjectState`、`MediaAsset`、`TemplateMask`（Task 2）；`image-size`、Node `fs/promises`、`crypto`、`path`。
- Produces（均以 `baseDir` 构造，便于测试）：
  - `writeJsonAtomic(filePath: string, data: unknown): Promise<void>`（写 `.tmp` → rename）。
  - `createProjectStore(baseDir: string)`：`list(): Promise<ProjectSummary[]>`、`create(name: string): Promise<ProjectState>`（生成 id、创建 `projects/<id>/assets` 与 `exports`、写 `project.json` 与 `projects/index.json`）、`open(id): Promise<ProjectState>`、`save(id, state): Promise<void>`（校验 normalize、串行队列 + 原子写、更新 updatedAt 与 index）、`rename(id, name)`、`remove(id)`（先移动到回收临时目录再删或直接递删，确认删整项目目录）、`projectDir(id): string`。
  - `createAssetStore(baseDir: string, projectStore)`：
    - `importImage(projectId, sourcePath, options?: { role?: "product" | "template" }): Promise<{ asset: MediaAsset; sha256: string }>`：校验扩展名/MIME（png/jpg/jpeg/webp）、单文件 ≤ 50MB、用 `image-size` 读宽高（失败报「无法识别的图片文件」）、计算 SHA-256、复制到 `assets/<uuid>.<ext>`、返回 MediaAsset（`path` 相对项目目录）；
    - `saveBytes(projectId, bytes: Uint8Array, ext: "png"|"gif"|"jpg", dest: "assets" | "exports", name?: string): Promise<MediaAsset>`：写入并读取尺寸（gif/png 用 `image-size`），返回 MediaAsset；
    - `readFileBytes(projectId, relativePath): Promise<Uint8Array>`（拒绝 `..`/绝对路径，仅允许项目目录内）。
  - `createTemplateLibrary(baseDir: string)`：条目 `{ id, hash, name, imageFile, width, height, masks, updatedAt }`；
    - `findByHash(hash): Promise<TemplateLibraryEntry | null>`；
    - `upsertFromImage(input: { hash, name, imageBytes: Uint8Array, ext, width, height }): Promise<TemplateLibraryEntry>`（同 hash 存在则复用条目）；
    - `saveMasks(hash: string, masks: TemplateMask[]): Promise<void>`（仅合法 3 个蒙版；不存在条目时抛错）；
    - `list()`、`remove(id)`、`imagePath(entry)`。
  - `resolveMediaPath(allowedRoots: string[], urlPath: string): string | null`：解析自定义协议路径（如 `project/<id>/assets/a.png`、`template/<id>`），规范化后必须位于允许根目录内，拒绝 `..`、空段、反斜杠逃逸、绝对路径与非允许根目录；越权返回 `null`。

- [ ] **Step 1: 写失败测试**

每个模块一个测试文件，使用 `mkdtemp` 建立临时根目录：
- `atomic-json.test.ts`：写入/读取 JSON；覆盖写入内容完整；
- `project-store.test.ts`：create → list 含摘要 → open 恢复同 id/name → save 后 updatedAt 变化 → rename/remove；
- `asset-store.test.ts`：用 1×1 或真实 PNG 字节测试 importImage 返回尺寸/hash/相对路径且文件存在；超过 50MB 的模拟输入（可用小 `maxBytes` 注入）拒绝；非法扩展名拒绝；`saveBytes` 写 exports 并可读回；`readFileBytes` 拒绝 `../project.json` 与绝对路径；
- `template-library.test.ts`：upsert 同 hash 复用条目；saveMasks 保存 3 个合法蒙版后 findByHash 可读；不合法蒙版数量抛错；remove 删除条目与图片文件；
- `media-path.test.ts`：合法 project/template 路径解析成功；`../`、`%2e%2e`、绝对路径、不在允许根的路径返回 `null`。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现存储模块**

按 Interfaces 实现；所有异步写操作对同一文件串行执行（模块内 promise 队列），避免并发保存互相覆盖；`project.json` 内容校验失败时抛出可读错误。

- [ ] **Step 3: 运行测试通过**

Run: `cd /f/图片工作台 && bun run test`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/main/storage && git commit -m "feat(storage): 本地存储 - 新增项目、素材与模板库服务" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 5: 设置、密钥加密与模型供应商适配器

**Files:**
- Create: `src/main/settings-store.ts`、`src/main/providers/types.ts`、`src/main/providers/http.ts`、`src/main/providers/text-openai.ts`、`src/main/providers/image-openai-images.ts`、`src/main/providers/image-chat.ts`、`src/main/providers/registry.ts`
- Test: `src/main/settings-store.test.ts`、`src/main/providers/*.test.ts`

**Interfaces:**
- Consumes: `ProviderConfig`、`parsePromptResponse`、`zodSchemas`（Task 2）；Node `fetch`、`FormData`、`AbortSignal`；可选 `SecretsCipher` 注入。
- Produces：
  - `settings-store.ts`：`type SecretsCipher = { isAvailable(): boolean; encrypt(value: string): Buffer; decrypt(value: Buffer): string }`；默认实现封装 Electron `safeStorage`；`createSettingsStore(baseDir, cipher)`：`getPublic(): { providers: PublicProviderConfig[] }`（不返回密钥，仅 `hasApiKey: boolean`）、`save(input: { providers: ProviderInput[]; defaultTextProviderId?; defaultImageProviderId? }): Promise<void>`（校验配置，加密 API Key 写入 `secrets.bin`、非敏感配置写 `config.json`；`cipher.isAvailable()` 为 false 且有新密钥时抛 `Error("系统安全存储不可用，无法保存 API Key")`）、`getProviderConfig(id)`（主进程内部使用，返回含解密密钥的完整配置）、`removeProvider(id)`（同时清理密钥）、`getDefaults()`。
  - `providers/types.ts`：
    - `GeneratePromptsInput = { promptSystem: string; userText: string; extraInstruction?: string; productImages: Array<{ bytes: Uint8Array; mimeType: string }> }`
    - `TextProvider = { generatePrompts(input: GeneratePromptsInput, signal: AbortSignal): Promise<PromptDraftInput[]> }`
    - `GenerateImageInput = { prompt: string; referenceImages: Array<{ bytes: Uint8Array; mimeType: string; fileName: string }>; size: string }`
    - `ImageProvider = { generate(input: GenerateImageInput, signal: AbortSignal): Promise<{ bytes: Uint8Array; mimeType: string }> }`
    - `ProviderError`（含 `code: "auth" | "rate_limit" | "timeout" | "network" | "invalid_response" | "cancelled" | "unknown"` 与可读 `message`）
  - `http.ts`：`requestJson`/`requestBytes` 封装超时（默认 120s）、AbortSignal 合并、错误归一化（HTTP 401/403→auth、429→rate_limit、AbortError→cancelled、超时→timeout、网络→network），错误信息不包含 Authorization/密钥。
  - `text-openai.ts`：`createOpenAiTextProvider(config): TextProvider`；POST `<baseUrl>/chat/completions`，body：`{ model, messages: [{role:"system", content: system}, {role:"user", content: productImages.length ? [{type:"text", text}, ...images.map(image_url data URL)] : text}], response_format: { type: "json_object" }, temperature: 0.9 }`（若供应商配置 `params` 合并）；从 `choices[0].message.content`（字符串或内容数组文本）取文本并 `parsePromptResponse`。
  - `image-openai-images.ts`：`createOpenAiImagesProvider(config): ImageProvider`；无参考图 POST `<baseUrl>/images/generations` JSON `{ model, prompt, n: 1, size }`；有参考图 POST `<baseUrl>/images/edits` FormData（`model`、`prompt`、`size`、`n=1`、`image[]` 每张参考图 Blob + 文件名）；解析 `data[0].b64_json`（base64→bytes）或 `data[0].url`（主进程下载，仅 http/https，≤ 50MB，非图片 MIME 拒绝）。
  - `image-chat.ts`：`createOpenAiChatImageProvider(config, { supportsReferences }): ImageProvider`；POST `<baseUrl>/chat/completions`，messages user content 为 text + 可选 image_url（参考图 data URL），从响应 `choices[0].message.images[]`、content 数组 image_url 或文本中 Markdown/data URL 解析第一张图片并下载/base64 解码。
  - `registry.ts`：`createProviderRegistry(settingsStore)`：`getTextProvider(id)`、`getImageProvider(id)`（按 `protocol` 分派）、`resolveImageSize(config, requested?)`（返回校验后的方形尺寸；非方形配置在保存时已被 schema 拒绝）。

- [ ] **Step 1: 写失败测试**

用 Node `http.createServer` 在随机端口起 mock 供应商：
- `settings-store.test.ts`：fake cipher 加密保存后 `getPublic()` 不含密钥、`getProviderConfig` 解密得到原密钥；cipher 不可用时保存密钥抛错；removeProvider 清理；
- `text-openai.test.ts`：断言请求 path、model、response_format、纯文本与 `supportsImages: true` 时消息含 image_url；响应为纯 JSON/代码块 JSON 解析出 3 项；HTTP 401/429/超时/无 JSON 内容映射到正确 `ProviderError.code` 且 message 不含密钥；已经 abort 的 signal 立即取消；
- `image-openai-images.test.ts`：无参考图请求 JSON 形状；有参考图使用 multipart 且含 `image[]`、`size`、`n=1`；解析 b64_json 与 url（mock 服务器提供图片字节）；url 非 http/https 拒绝；
- `image-chat.test.ts`：带/不带参考图的消息结构；解析 `message.images[]` 与 content image_url 两种响应；无图片时报 invalid_response。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现设置与供应商适配器**

按 Interfaces 实现；确保错误归一化集中处理，不泄露密钥；客户端不依赖 Electron 的模块只在 `settings-store.ts` 默认 cipher 中使用延迟动态导入/由入口注入，测试注入 fake。

- [ ] **Step 3: 运行测试通过**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/main/settings-store.ts src/main/providers && git commit -m "feat(providers): 模型接入 - 新增设置密钥与文本图片供应商适配" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 6: 任务管理、IPC 路由、自定义协议与 preload 桥

**Files:**
- Create: `src/main/task-manager.ts`、`src/main/ipc/register.ts`、`src/main/media-protocol.ts`、`src/shared/ipc-contract.ts`、`src/preload/index.ts`、`src/preload/index.d.ts`
- Modify: `src/main/index.ts`（装配 storage/settings/registry/task-manager/ipc/protocol 与窗口）
- Test: `src/main/task-manager.test.ts`、`src/shared/ipc-contract.test.ts`

**Interfaces:**
- Consumes: Task 4/5 服务；Electron `ipcMain`、`protocol`、`dialog`、`webUtils`、`shell`；Zod。
- Produces：
  - `task-manager.ts`：`createTaskManager(deps: { generateImage: (providerId, taskId, input, signal) => Promise<{ bytes; mimeType }>; notify: (update: TaskUpdate) => void })`：`startImageTask(taskId, providerId, input): Promise<{ bytes: Uint8Array; mimeType: string }>`（登记 AbortController，向 notify 发 `{ taskId, status: "running" }`，结束/失败/取消发相应 update 并清理）、`cancelTask(taskId): boolean`、`activeCount()`；并发启动 3 个 `startImageTask` 互不阻塞；取消后 promise 以 cancelled 错误拒绝。
  - `ipc-contract.ts`：所有 IPC 通道名常量与 Zod 入参/返回 schema：`projects.list/create/open/save/rename/delete`、`assets.importImages`（接受 `{ projectId, role, source: "dialog" | "drop", paths?: string[] }`；drop 时 paths 来自 preload 转换）、`assets.saveBytes`、`assets.getMediaUrl`、`templates.findByHash/saveMasks/list/remove`、`providers.generatePrompts`、`providers.generateImage`、`providers.cancelTask`、`settings.getPublic/save`、`files.revealInFolder/saveAs`。导出 `validateIpcInput(channel, payload)`。
  - `media-protocol.ts`：注册 `wb-media` 安全协议：`protocol.handle("wb-media", request => ...)`，调用 `resolveMediaPath` 映射到项目/模板目录并用 `net.fetch(pathToFileURL)` 返回；无效/越权返回 403/404。
  - `preload/index.ts`：`contextBridge.exposeInMainWorld("workbench", api)`，`api` 类型与 `ipc-contract` 对齐；用 `webUtils.getPathForFile(file)` 将拖入文件转为路径；订阅任务更新 `onTaskUpdate(cb): () => void`。
  - `register.ts`：`registerIpc({ window, projectStore, assetStore, templateLibrary, settingsStore, registry, taskManager })`，每个 handler 先 Zod 校验再调用服务；`providers.generatePrompts` 读取当前供应商配置并附带商品参考图字节（从项目 assets 读取，不接收渲染进程传入的任意路径）；`providers.generateImage` 走 `taskManager`，支持同时 3 个并发。

- [ ] **Step 1: 写失败测试**

- `task-manager.test.ts`：启动 3 个带 deferred 的任务验证同时处于 active；取消一个使对应 promise 以 cancelled 拒绝且其余继续；完成/失败触发对应 notify 状态；重复 taskId 拒绝或覆盖保护；
- `ipc-contract.test.ts`：合法/非法入参校验（如 `assets.saveBytes` 的 bytes 必须为 ArrayBuffer/Uint8Array、ext 限 png/gif/jpg；`providers.save` 拒绝非方形 `defaultSize`；`assets.importImages` drop 路径必须为非空字符串数组）。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现任务管理、协议、IPC 与 preload**

按 Interfaces 实现；`main/index.ts` 注册协议必须在窗口创建前调用 `protocol.registerSchemesAsPrivileged`，装配真实依赖并加载窗口；`media-protocol.ts` 的路径解析复用 Task 4 的 `resolveMediaPath`。

- [ ] **Step 3: 运行测试通过**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck && bun run build`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/main src/preload src/shared/ipc-contract.ts src/shared/ipc-contract.test.ts && git commit -m "feat(ipc): 桌面桥接 - 新增任务管理、安全协议与预加载 API" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 7: 渲染进程骨架、项目首页、顶部栏、设置对话框与自动保存

**Files:**
- Create: `src/renderer/src/stores/project-store.ts`、`src/renderer/src/components/ProjectHome.tsx`、`src/renderer/src/components/TopBar.tsx`、`src/renderer/src/components/SettingsDialog.tsx`、`src/renderer/src/hooks/use-project-autosave.ts`、`src/renderer/src/components/ui/`（Button、Dialog、Tabs、Select、Toast 等 Tailwind/Radix 封装）
- Modify: `src/renderer/src/App.tsx`、`src/renderer/src/styles.css`
- Test: `src/renderer/src/stores/project-store.test.ts`（纯 reducer/恢复逻辑）

**Interfaces:**
- Consumes: `window.workbench`（Task 6）、`ProjectState`、`normalizeProjectState`、`markInterruptedTasks`（Task 2）。
- Produces：
  - `useProjectStore`：状态 `{ currentProject: ProjectState | null; projects: ProjectSummary[]; saveStatus: "saved"|"saving"|"error"; view: "home"|"workspace" }`；动作 `loadProjects()`, `createProject(name)`, `openProject(id)`（读取后调用 `markInterruptedTasks` 并保存回盘）, `renameProject(name)`, `deleteProject(id)`, `updateState(updater)`（函数式更新并调度保存）, `setSaveStatus`。
  - `useProjectAutosave`：订阅当前项目状态变化，防抖 300ms 调用 `window.workbench.projects.save`；任务状态变化（组状态/GIF 状态变化）可立即 flush；窗口 `beforeunload` 时尽力 flush；保存失败设置 `saveStatus: "error"` 并在顶部栏显示重试。
  - `App`：`view === "home"` 显示 `ProjectHome`（项目列表、新建、打开、删除确认），否则显示工作台（`TopBar` + 左右布局容器，左栏/右栏子组件由后续任务填充）；首次无项目时显示空态引导；设置按钮打开 `SettingsDialog`。
  - `SettingsDialog`：管理文本/图片供应商列表（新增/编辑/删除/设为默认/测试连接）：字段包括名称、协议（文本 `openai-chat`；图片 `openai-images` / `openai-chat-image`）、Base URL、API Key（密码输入，保存后只显示「已配置」，不回显明文）、模型名、文本 `supportsImages` 开关、图片 `defaultSize`（只允许方形值或自定义 `W×W`）、`supportsReferences`（chat-image）；保存调用 `window.workbench.settings.save`，错误内联显示。

- [ ] **Step 1: 写失败测试**

`project-store.test.ts`：打开项目时把 `generating`/`splitting` 组标为 `interrupted` 且保留旧 `tiles`/`selected`；`updateState` 的函数式更新不会丢失并发字段；保存状态流转 `saving → saved / error`。无 Electron 依赖的纯状态逻辑注入 fake bridge。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现骨架与设置界面**

按 Interfaces 实现；Tailwind CSS 变量定义明暗主题（跟随 `prefers-color-scheme`，可在设置中切换「跟随系统/浅色/深色」并持久化到 `localStorage` 或 settings）；顶部栏显示项目名（可点击编辑）、保存状态、设置按钮、项目列表按钮。

- [ ] **Step 3: 运行测试与构建**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck && bun run build`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/renderer && git commit -m "feat(app): 应用骨架 - 新增项目首页、设置与自动保存" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 8: 左栏素材区（商品参考图与模板槽位）

**Files:**
- Create: `src/renderer/src/components/workspace/LeftPanel.tsx`、`ProductRefsPanel.tsx`、`TemplateSlots.tsx`、`src/renderer/src/hooks/use-template-library.ts`
- Modify: `src/renderer/src/App.tsx`（工作区左栏接入）

**Interfaces:**
- Consumes: `useProjectStore`、`window.workbench.assets.importImages`、`window.workbench.templates`、`resolveImageUrl`/`window.workbench.assets.getMediaUrl`（通过 `mediaUrl(relativePath)` 工具函数拼 `wb-media://project/<projectId>/<relativePath>`）、`createDefaultMasks`、Zod/状态更新。
- Produces：
  - `ProductRefsPanel`：显示 `productRefs`（按 `order` 编号缩略图、文件名、尺寸）；「导入商品参考图」按钮（多选）与拖放区域（`onDrop` 阻止默认事件，使用 preload 文件路径或 `File` 读取？设计：拖放统一用 `window.workbench.assets.importImages(projectId, role, paths)`，路径来自 preload 暴露的 `window.workbench.getFilePath(file)`）；成功后追加 `ProductRef` 并重排 `order`；失败 inline 报错；移除参考图时确认无其他引用后调用主进程清理或仅从状态移除并保存（删除物理素材文件延后到项目清理任务，首版仅从状态移除并在项目删除时回收，避免误删）。
  - `TemplateSlots`：固定 3 个槽位卡片：模板编号、缩略图、尺寸、「蒙版已配置/未配置」「来自模板库」；上传/替换按钮（单文件）；配置/编辑蒙版按钮（触发传入的 `onOpenMaskEditor(index)`）；删除模板仅清空该槽位（确认）。
  - 上传模板逻辑：调用 `assets.importImages(projectId, "template", paths)` 得到 `asset` 与 `sha256`；若槽位已有图且 `masksConfigured` 或已有图，先确认「替换模板将清空该模板的蒙版配置」；调用 `templates.findByHash(sha256)`，有命中则填入 `masks`、`masksConfigured: true`、`libraryEntryId`，无命中则清空蒙版；写入 `templates[index]`；无命中时自动打开蒙版编辑器（调用 `onOpenMaskEditor(index)`）。
  - `useTemplateLibrary`：封装 `findByHash`、`saveMasks`（保存蒙版时调用主进程 `templates.saveMasks(hash, masks)` 或 upsert）。

- [ ] **Step 1: 实现左栏组件**

实现上述 UI 与导入逻辑；拖放遮罩、加载中禁用、错误提示；缩略图使用 `wb-media://` 地址并带 `loading="lazy"`；缩略图过大时使用 CSS `object-contain` 的固定容器。纯逻辑（文件校验错误处理、槽位替换确认判断）抽成可测函数并在 `src/renderer/src/components/workspace/template-slots.test.ts` 覆盖「已有蒙版时替换返回需要确认」「无蒙版直接替换」「命中模板库返回恢复的蒙版」。

Run: `cd /f/图片工作台 && bun run test && bun run typecheck`，Expected: PASS。

- [ ] **Step 2: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/renderer/src/components/workspace src/renderer/src/hooks && git commit -m "feat(workspace): 素材区 - 新增商品参考图与模板槽位" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 9: 模板蒙版编辑器

**Files:**
- Create: `src/renderer/src/components/workspace/MaskEditor.tsx`、`src/renderer/src/hooks/use-mask-editor.ts`
- Modify: `src/renderer/src/App.tsx`（持有 `maskEditorIndex`，保存时更新模板与模板库）
- Test: `src/renderer/src/hooks/use-mask-editor.test.ts`（纯拖动/缩放计算与状态）

**Interfaces:**
- Consumes: `createDefaultMasks`、`clampMask`、`moveMaskBy`、`resizeMaskBy`、`isValidMask`（Task 2/3）；模板库保存（Task 8）。
- Produces：
  - `MaskEditor({ template, projectId, onSave, onCancel })`：显示模板图（`wb-media://`）与 3 个绝对定位圆角矩形框（归一化坐标 × 容器百分比）；选中框显示编号与高亮；拖动框移动（指针按下记录起始指针位置与 mask 起始值，`setPointerCapture`，move 时换算归一化增量并调用 `moveMaskBy`），拖右下角手柄缩放（`resizeMaskBy`）；内置「重置默认位置」按钮恢复 `createDefaultMasks()`；圆角滑杆（0..0.5）更新选中 mask 的 radius；底部「取消」「保存蒙版」；保存前检查 3 个 `isValidMask`，不合法禁用保存。
  - `useMaskEditor({ template, onChange })`：管理 `masks`、`selectedIndex`、拖动状态；纯计算函数 `dragMask({ start, pointer, mode: "move" | "resize" })` 可单测，输入起始蒙版/起始指针/当前指针/容器归一化尺寸，输出新蒙版（经 `moveMaskBy`/`resizeMaskBy` 夹紧）。
  - 保存流程：`onSave(masks)` 更新 `templates[index] = { ...slot, masks, masksConfigured: true, libraryEntryId }`，调用 `templates.saveMasks(hash, masks)`（失败提示但不丢项目内蒙版，下次可重试），`invalidateGif`；关闭编辑器。

- [ ] **Step 1: 写失败测试**

`use-mask-editor.test.ts`：拖动移动夹紧到边界；缩放保持最小 3% 且不越界；radius 滑杆夹到 0..0.5；重置恢复 DESIGN.md 6.3 默认值。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现蒙版编辑器**

按 Interfaces 实现；指针事件 `setPointerCapture`，`pointerdown/wheel` 阻止冒泡到画布（桌面应用无画布，但阻止列表滚动干扰）；Esc 取消拖动；编辑器在最小窗口 1120×720 下可操作（自适应高度 + 内部滚动）。

- [ ] **Step 3: 运行测试与类型检查**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/renderer/src/components/workspace/MaskEditor.tsx src/renderer/src/hooks/use-mask-editor.ts src/renderer/src/hooks/use-mask-editor.test.ts && git commit -m "feat(workspace): 模板蒙版 - 新增三区域圆角蒙版编辑器" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 10: 提示词面板、并发出图、切图服务与选图

**Files:**
- Create: `src/renderer/src/components/workspace/PromptPanel.tsx`、`GroupsPanel.tsx`、`src/renderer/src/services/image-split.ts`、`src/renderer/src/hooks/use-workspace-controller.ts`
- Modify: `src/renderer/src/App.tsx`（右栏接入）
- Test: `src/renderer/src/services/image-split.test.ts`、`src/renderer/src/hooks/use-workspace-controller.test.ts`（注入 fake bridge）

**Interfaces:**
- Consumes: `parsePromptResponse`、`nextTileSelection`、`moveSelectedTile`、`canOpenCompositor`、`invalidateGif`（Task 2）；`splitQuadrants`（Task 3）；`window.workbench.providers/tasks/assets`（Task 6）。
- Produces：
  - `PromptPanel` props：`{ state, disabled, busy, onTextProviderChange, onImageProviderChange, onExtraInstructionChange, onGeneratePrompts, onCancelPrompts, onPromptChange }`；展示文本/图片供应商选择（下拉，来自 settings 默认与可用列表）、补充要求输入框、一键生成提示词按钮/取消按钮、3 个提示词卡片（场景/人物标签、可编辑 textarea、字数提示）；生成失败显示 `promptRun.error` 并保留旧提示词。
  - `GroupsPanel` props：`{ state, disabled, onGenerateImages, onCancelImages, onRetryGroup, onRetrySplit, onToggleTile, onMoveTile, selectionError }`；顶部「一键生成图片」按钮与取消；3 个组卡片：状态徽章（待生成/生成中/切图中/已就绪/失败/已中断）、错误与「重试本组」、四宫格原图预览（可选折叠）、4 张切图缩略图（编号 1–4，选中顺序角标 1–3 或 0 未选、点击切换）、已选 n/3、槽位顺序列表带上移/下移或交换按钮、切图失败时「重试切图」。
  - `image-split.ts`：`splitImageToTiles(input: { sourcePath: string; projectId: string; saveTile: (bytes: Uint8Array, index: 0|1|2|3) => Promise<MediaAsset> }): Promise<Array<{ index: 0|1|2|3; media: MediaAsset }>>`：通过 `window.workbench.assets` 读取图片字节或 `createImageBitmap(fetch(wb-media url))`，用 `OffscreenCanvas`/canvas 按 `splitQuadrants` 裁剪并导出 PNG Blob → ArrayBuffer → 保存；测试注入 fake `decodeBitmap`/`crop`/`saveTile` 依赖（签名与实现分离，默认依赖在浏览器中可用）。
  - `useWorkspaceController(projectId)`：动作：
    - `generatePrompts()`：校验文本供应商与至少 1 张商品图；置 `promptRun: generating`；调用 `window.workbench.providers.generatePrompts({ projectId, providerId, prompts? , extraInstruction })`（主进程负责附带商品图字节与系统指令）；成功写入 3 个 `PromptDraft`（保留用户后续编辑）并清 `promptRun`，失败写 `failed/error` 且不覆盖旧 prompts；项目切换/卸载后不写状态。
    - `generateImages()`：校验 3 份提示词非空、商品图 ≥1、图片供应商已配置；3 组同时置 `generating`（保留旧结果/选图直到新结果就绪）并对每组并发调用 `generateImage`（各生成唯一 `taskId` 并写入组 `taskId`），监听 `task:update` 更新状态；任一组成功→置 `splitting`→`splitImageToTiles`→写入 `result/tiles/selected: [0,1,2]/status: "ready"` 并 `invalidateGif`；失败→`failed/error`；取消→调用 `providers.cancelTask(taskId)` 并置 `failed`（错误「已取消」）保留旧数据。
    - `retryGroup(index)`：仅重新提交该组并同样并发切图，其他组不动。
    - `retrySplit(index)`：对已有 `result` 重新切图。
    - `toggleTile`/`moveTile`：调用 Task 2 规则，成功修改 `selected` 并 `invalidateGif`，返回被拒绝错误给 UI。
    - 任务事件订阅：`window.workbench.onTaskUpdate` 按 `taskId` 匹配；项目切换时取消旧订阅与 abort 当前请求。

- [ ] **Step 1: 写失败测试**

- `image-split.test.ts`：假位图 1001×801、fake crop/save，断言 4 块顺序、调用参数与 `saveTile` 次数、错误时抛出且释放资源；
- `use-workspace-controller.test.ts`：用 fake bridge 注入 `window.workbench`（或 controller 依赖注入）测试：
  - 3 个 `generateImage` 调用在第一个 resolve 前全部已发起（并发）；
  - 第 2 组失败时第 1/3 组成功并写入 tiles，第 2 组 `failed` 且 error 展示；重试只调用第 2 组；
  - 提示词解析错误（bridge 返回错误）时旧 prompts 不被覆盖且不调用图片生成；
  - 取消/项目切换后晚到结果不写入。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现控制器与两个面板**

按 Interfaces 实现；`GroupsPanel` 在选第 4 张时显示 `SELECTION_LIMIT_ERROR`；提示词编辑防抖/直接写回状态；所有按钮有 loading/disabled 状态，长任务可取消。

- [ ] **Step 3: 运行测试与类型检查**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/renderer/src/components/workspace src/renderer/src/services src/renderer/src/hooks && git commit -m "feat(workspace): 生成流程 - 新增提示词、并发出图、切图与选图" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 11: 模板蒙版合成渲染与合成编辑器

**Files:**
- Create: `src/renderer/src/lib/composite-renderer.ts`、`src/renderer/src/components/workspace/Compositor.tsx`、`src/renderer/src/hooks/use-compositor.ts`
- Modify: `src/renderer/src/App.tsx`（右栏步骤 ③ 接入）、`use-workspace-controller.ts`（`updateSlotTransform`、`setGifFrameDuration`、`setGifOutputLongEdge`）
- Test: `src/renderer/src/hooks/use-compositor.test.ts`（指针拖动→变换夹紧、槽位命中计算）

**Interfaces:**
- Consumes: `maskPixelRect`、`clampSlotTransform`、`slotDrawRect`、`resolveGifCanvasSize`、`canOpenCompositor`、`TEMPLATE_ASPECT_ERROR`（Task 2/3）；`MediaAsset`、`BuyerShowGroup`。
- Produces：
  - `composite-renderer.ts`：
    - `loadImageBitmap(pathOrUrl: string): Promise<ImageBitmap>`（fetch `wb-media://` 地址 → blob → createImageBitmap）；
    - `drawComposite(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, input: { templateImage: CanvasImageSource; templateSize: {width;height}; outputSize: {width;height}; masks: TemplateMask[]; slotImages: CanvasImageSource[]; slotTransforms: SlotTransform[]; showGuides?: boolean; selectedSlot?: number }): void`：按输出/模板比例绘制模板；每个槽位裁出按输出缩放的 `maskPixelRect`、`ctx.save(); roundRect 路径; clip();` 用 `slotDrawRect`（输出坐标缩放）绘制图片；`restore()`；`showGuides` 时画虚线边框与槽位编号；
    - `renderCompositeFrameBlob(input: 同上不含 ctx): Promise<Blob>`（创建 canvas，调用 `drawComposite`，`toBlob("image/png")`）。
  - `Compositor` props：`{ state, projectId, disabled, gifBusy, gifProgress, onTransformChange, onSetFrameDuration, onSetOutputLongEdge, onEncodeGif, onCancelGif, onOpenMaskEditor }`；模板页签 1/2/3；画布按容器尺寸 × devicePixelRatio 渲染，图片解码缓存按 path 管理并在卸载/切换模板时关闭；在蒙版内按下选中槽位并拖动平移（屏幕位移换算为相对蒙版偏移，经 `clampSlotTransform`），选中槽位显示 `−`/滑杆(1–4×)/`+`/「重置」；帧间隔选择（1/2/3 秒）、输出长边选择（1080/1440/1600）；用 `resolveGifCanvasSize` 校验并展示宽高比错误，按钮禁用；GIF 状态区交给 Task 12。
  - `use-compositor.ts`：`hitTestSlot(masks, templateSize, pointer, scale)`（返回命中的槽位索引或 null，按从后到前）；拖动状态与变换计算纯函数可测；`updateSlotTransform(groupIndex, slotIndex, transform)` 写回 `groups[groupIndex].transforms[slotIndex]` 并 `invalidateGif`，防抖 200ms 落盘。
  - controller 增加：`setGifFrameDuration(ms)`、`setGifOutputLongEdge(px)`（更新 `gif` 字段并 `invalidateGif`）；`encodeGif()` 准备帧与 3 个合成 PNG（Task 12 实现编码调用）。

- [ ] **Step 1: 写失败测试**

`use-compositor.test.ts`：点击落在蒙版内命中正确槽位、外部返回 null（重叠时后画的优先）；拖动位移经夹紧得到合理 `offsetX/offsetY`；缩放 slider 到 4 上限与 1 下限；切换模板保留各自变换；`drawComposite` 用 fake ctx 记录 `clip`/`drawImage` 调用参数验证按槽位裁剪并绘制（3 个槽位各一次 `clip`）。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现合成渲染与编辑器**

按 Interfaces 实现；预览与导出共用 `drawComposite`；画布容器响应窗口尺寸变化（ResizeObserver），rAF 合并重绘；指针捕获与 Esc 取消拖动；图片加载失败显示占位与错误提示。

- [ ] **Step 3: 运行测试与类型检查**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/renderer/src/lib src/renderer/src/components/workspace/Compositor.tsx src/renderer/src/hooks/use-compositor.ts src/renderer/src/hooks/use-compositor.test.ts && git commit -m "feat(compositor): 模板合成 - 新增蒙版合成编辑器与预览导出渲染" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 12: GIF Worker 编码与结果导出面板

**Files:**
- Create: `src/renderer/src/workers/gif.worker.ts`、`src/renderer/src/services/gif-export.ts`、`src/renderer/src/components/workspace/GifPanel.tsx`
- Modify: `src/renderer/src/components/workspace/Compositor.tsx`（GIF 按钮/进度/结果区接入）、`use-workspace-controller.ts`（`encodeGif`、`cancelGif`）
- Test: `src/renderer/src/services/gif-export.test.ts`（可注入 fake worker/encoder）

**Interfaces:**
- Consumes: `encodeGifFrames`（Task 3）、`renderCompositeFrameBlob`（Task 11）、`resolveGifCanvasSize`（Task 3）、`window.workbench.assets.saveBytes`、`revealInFolder`、`saveAs`（Task 6）。
- Produces：
  - `gif.worker.ts`：监听 `message`：`{ type: "encode", width, height, delayMs, frames: ArrayBuffer[] }` → 转 `Uint8Array[]` 调 `encodeGifFrames` → `postMessage({ type: "done", buffer }, [buffer])`；错误 `postMessage({ type: "error", message })`；`{ type: "cancel" }` 忽略后续（主线程 terminate 亦可）。
  - `gif-export.ts`：
    - `encodeFramesInWorker(input: { width; height; delayMs; frames: Uint8Array[]; onProgress?: (done: number) => void; signal?: AbortSignal }, deps?: { createWorker?: () => Worker }): Promise<Uint8Array>`（每帧准备后进度更新，abort 时 terminate worker 并拒绝 cancelled）；
    - `buildGifFramesFromState(input: { state, projectId, loadBitmap: (path) => Promise<ImageBitmap> }): Promise<{ width; height; frames: Blob[] }>`：校验 `canOpenCompositor`，调用 `resolveGifCanvasSize(templates sizes, state.gif.outputLongEdge)`（错误直接抛出中文文案），加载 3 张模板图 + 每组 3 个选中切图，调 `renderCompositeFrameBlob` 得到 3 张 PNG Blob；
    - `saveGifToProject(input: { projectId, bytes: Uint8Array, width, height, frameDurationMs }): Promise<MediaAsset>`：调用 `window.workbench.assets.saveBytes(projectId, bytes, "gif", "exports", "gif-<timestamp>.gif")` 并返回素材。
  - `GifPanel`：显示帧间隔/输出长边（可由 Compositor 传入或本组件显示）、「合成 GIF」按钮（`gifBusy`/禁用条件：`canOpenCompositor` 通过 + 模板宽高比一致 + 图片就绪）、编码进度与取消、`gif.error`、GIF 预览（`<img src={mediaUrl(file.path)} />`）、尺寸/大小、`stale` 时显示「内容已变更，请重新合成」、`打开所在目录`（`window.workbench.files.revealInFolder(file.path)`）与 `另存为…`（`saveAs`）。
  - controller `encodeGif()`：置 `gif.status = "encoding"`, `stale = false`, `error = undefined`；执行 `buildGifFramesFromState` → `encodeFramesInWorker` → 保存 bytes → 更新 `gif = { status:"ready", file, width, height, bytes, frameDurationMs, outputLongEdge, stale:false }`；任一步失败写 `status:"failed", error`（若中断取消则 error「已取消」），保留合成状态；`cancelGif()` 中止并置 failed；项目切换/卸载中止且不写入。

- [ ] **Step 1: 写失败测试**

`gif-export.test.ts`：
- `encodeFramesInWorker` 使用 fake Worker：断言发送 `encode` 消息包含 width/height/delayMs 与 3 个 ArrayBuffer；收到 `done` 返回 Uint8Array；收到 `error` 拒绝；abort 时调用 terminate 并拒绝；
- `buildGifFramesFromState` 使用 fake state/loader/renderer 依赖：模板宽高比不一致时抛 `TEMPLATE_ASPECT_ERROR`；未配置蒙版/选图不足时抛对应错误；合法时返回 3 帧与共同画布尺寸；
- `saveGifToProject` 断言 `ext: "gif"`、`dest: "exports"` 与文件名后缀 `.gif`。

Run: `cd /f/图片工作台 && bun run test`，Expected: FAIL。

- [ ] **Step 2: 实现 Worker、导出服务与结果面板**

按 Interfaces 实现；Vite 配置 Worker 入口（`new Worker(new URL("../workers/gif.worker.ts", import.meta.url), { type: "module" })`）；`GifPanel` 展示加载/编码/成功/失败/过期状态；`stale` 时保留旧 GIF 预览并提示重新合成。

- [ ] **Step 3: 运行测试与类型检查**

Run: `cd /f/图片工作台 && bun run test && bun run typecheck && bun run build`，Expected: PASS。

- [ ] **Step 4: 格式化并提交**

```bash
cd /f/图片工作台 && bun run format
git add src/renderer/src/workers src/renderer/src/services/gif-export.ts src/renderer/src/services/gif-export.test.ts src/renderer/src/components/workspace/GifPanel.tsx src/renderer/src/components/workspace/Compositor.tsx src/renderer/src/hooks/use-workspace-controller.ts && git commit -m "feat(gif): GIF 导出 - 新增 Worker 编码与结果面板" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### Task 13: 打包、端到端验收与交付文档

**Files:**
- Create: `electron-builder.yml`、`build/icon.ico`、`build/icon.png`（应用图标）、`playwright.config.ts`、`e2e/mock-provider.ts`、`e2e/workflow.spec.ts`、`README.md`
- Modify: `package.json`（`package` 脚本、Playwright 依赖）、`src/main/index.ts`（生产加载路径与安全策略检查）

**Interfaces:**
- Consumes: 全部渲染/主进程模块；Playwright `_electron`；本地 mock 供应商 HTTP 服务（实现 `/chat/completions`、`/images/generations`、`/images/edits`，返回固定提示词 JSON 与生成的两张不同 2×2 测试网格 PNG）。
- Produces：可执行 `bun run package`（electron-vite build + electron-builder，产物在 `release/`，Windows 输出 NSIS 安装包与 portable）；Playwright E2E 启动打包前构建产物（`out/main/index.js`），使用临时 `userData` 目录隔离配置；README 说明安装、配置供应商、使用流程与开发命令。

- [ ] **Step 1: 配置打包**

`electron-builder.yml`：`appId: com.yingce.image-workbench`、`productName: 图片工作台`、`directories.output: release`、`files: [out/**]`、win target `nsis` + `portable`、artifactName 含版本；图标放入 `build/`。确保 `package.json` 的 `main` 指向 `out/main/index.js`、`package` 脚本先 `bun run build` 再 `electron-builder`。验证 `bun run build && bun run typecheck && bun run test && bun run lint` 通过。

- [ ] **Step 2: 编写 E2E（Playwright Electron + mock 供应商）**

`e2e/workflow.spec.ts` 按以下主流程断言：
1. 启动应用（临时 userData），设置中配置文本/图片供应商指向本地 mock 服务器并保存；
2. 新建项目，导入 2 张商品参考图（测试夹具 PNG）与 3 张模板图（同宽高比测试图）；
3. 打开每张模板蒙版编辑器，保存 3 个默认蒙版；重新打开确认配置保留；
4. 点击「一键生成提示词」，断言 3 个提示词卡片回填；修改其中一份后点击「一键生成图片」；
5. 等待 3 组就绪，断言每组 4 张切图、默认选 3 张；尝试选第 4 张出现 `SELECTION_LIMIT_ERROR`；取消一张后选另一张；移动槽位顺序；
6. 进入合成，拖动一个槽位并调整缩放，确认变换保存；
7. 选择帧间隔与输出长边，合成 GIF，等待预览出现且 `exports/` 下存在 `.gif` 文件；
8. 关闭并重启应用，断言项目自动恢复，提示词、切图、选图、蒙版、变换与 GIF 均恢复；
9. 错误路径：mock 图片接口让第 2 组返回 500，断言第 1/3 组就绪、第 2 组失败可单独重试；重启中断：mock 图片接口延迟响应后关闭应用再启动，断言对应组为 interrupted 且旧数据保留。

Run: `cd /f/图片工作台 && bunx playwright test`，Expected: 全部用例通过（测试使用临时目录，不污染真实用户数据）。

- [ ] **Step 3: 打包冒烟**

Run: `cd /f/图片工作台 && bun run package`，Expected: 生成 `release/` 下 Windows 安装包与 portable 产物；启动 portable 程序确认窗口正常打开、可配置供应商（不要求真实模型）。

- [ ] **Step 4: 编写 README 并提交**

README 包含：功能简介、系统要求、开发命令（`bun install`、`bun run dev`、`bun run test`、`bun run typecheck`、`bun run build`、`bun run package`）、供应商配置说明（协议、Base URL、模型、方形尺寸要求）、数据目录位置与备份说明、已知限制（不自动续接中断的生成任务、GIF 长边上限 1600 等）、测试与 E2E 说明。不要写入真实密钥或本机敏感路径。

```bash
cd /f/图片工作台 && bun run format
git add electron-builder.yml build playwright.config.ts e2e README.md package.json bun.lock
git commit -m "build(package): 打包与验收 - 新增安装包配置、E2E 与使用说明" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

## 自查记录

- 规格覆盖：DESIGN.md 第 1–3 章流程（Task 2/3/10/11/12）、第 4 章界面（Task 7/8/9/10/11/12）、第 5 章架构与安全（Task 4/5/6/7）、第 6 章约定（Task 2/3/10/11/12）、第 7–8 章错误与验证（Task 4/6/13）均有对应任务。
- 类型一致性：`ProjectState`/`TemplateMask`/`SlotTransform` 等定义在 Task 2，后续任务全部从 `src/shared/contracts` 引用；几何函数名 `splitQuadrants`、`resolveGifCanvasSize`、`maskPixelRect`、`clampSlotTransform`、`slotDrawRect`、`clampMask`、`moveMaskBy`、`resizeMaskBy` 在 Task 3 定义并在 Task 9/11/12 使用一致；GIF 编码入口 `encodeGifFrames` 在 Task 3 定义并在 Task 12 Worker 使用一致。
- Review Focus 的 5 类输入/失败模式分别在 Task 2/3/4/5/6/7/10/11/12/13 的测试或 E2E 中覆盖。
- 未把实现代码写成逐行抄录；每个任务给出确切文件名、签名、关键常量与测试断言，具体函数体由实现者编写。
