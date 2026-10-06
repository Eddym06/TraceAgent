---
description: "面向模型的 browser_* 工具、共享 Chromium 服务和 rrweb 实时视图，供组合或调试网页浏览 agent 的用户与维护者查阅。"
kind: "package-reference"
---

# @eddym06/traceagent-tool-browser

[English](README.md) | 中文

## 概述

使用 `tool-browser` 让模型驱动 Chromium：打开页面，将页面读取为带编号的可操作元素，按编号执行操作，并只返回发生变化的内容。视觉模型也可以请求带编号或网格标签的截图。页面由 rrweb 记录，因此应用可以镜像和回放会话，而无需录制视频。新主机、表单提交、上传和脚本会请求批准；云元数据地址始终被拒绝。运行主机必须安装 Chromium。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

每个进程只挂载一次服务，并在需要浏览能力的 agent preset 中列出工具插件。服务负责 Chromium 和 `/_ta/browser` 查看器路由；工具插件只在 `ctx.browser` 上注册 `browser_*` 工具，因此切换 preset 不会重启浏览器。

### 最小组合

web app bundle 在 `packages/bundle/web-app/cordis.patch.yml` 挂载服务；Agent 和 Creator preset 会列出这些工具。

```yaml
- name: '@eddym06/traceagent-tool-browser/service'
- name: '@eddym06/traceagent-tool-browser'
```

服务需要 `webServer` 才能提供查看器路由。工具需要 `tools`、`browser` 和 `fs`（上传被限制在 workspace 内）。每个 agent 会话拥有隔离的浏览器上下文；超过 `idleMinutes` 没有调用 `browser_*` 工具的会话会关闭上下文，`browser_close` 可立即关闭它。

### 工具

| 工具 | 行为 |
|---|---|
| `browser_navigate` | 打开 URL，或返回、前进、重新载入；返回索引页面 |
| `browser_observe` | 再次读取页面，可选 `viewport`（默认）或 `page` 范围 |
| `browser_screenshot` | 返回带 `marks`（与列表对应的编号框）、`grid`（字母列和数字行）或 `region`（放大的单元格/范围）的图片 |
| `browser_click` | 按元素编号或网格单元执行点击、双击、右键或悬停 |
| `browser_type` | 填写字段，可选择追加、逐键输入或按 Enter |
| `browser_press` | 按下按键或组合键 |
| `browser_scroll` | 滚动页面或可滚动区域 |
| `browser_select` | 选择下拉列表选项 |
| `browser_extract` | 将主要内容整理为紧凑 Markdown：标题、列表、表格和链接 |
| `browser_tabs` | 列出、打开、切换或关闭标签页；弹窗会成为活动标签页 |
| `browser_wait` | 等待指定毫秒数，或等待文本出现/消失 |
| `browser_upload` | 为文件输入框附加 workspace 文件；始终请求批准 |
| `browser_drag` | 在两个元素或网格单元之间拖动 |
| `browser_eval` | 在页面运行一个 JavaScript 表达式；仅在 `allowEval` 下注册，且始终请求批准 |
| `browser_close` | 关闭会话浏览器并清除标签页和 Cookie |

会改变页面的操作会返回增量：新出现的元素和文本，以及消失项的数量。若超过一半元素是新的，或 URL 已更改，则返回完整列表。

### 配置

工具插件有两个键；服务拥有其余配置。所有键均为可选。

| 插件 | 键 | 默认值 | 含义 |
|---|---|---|---|
| `tool-browser` | `allowEval` | `false` | 注册 `browser_eval` |
| `tool-browser` | `maxUploadBytes` | `26214400` | `browser_upload` 传给页面的最大文件大小 |
| `tool-browser/service` | `headless` | `true` | 无窗口运行 Chromium |
| `tool-browser/service` | `executablePath` | 自动 | Chrome、Chromium 或 Edge 路径；未设置时读取 `TRACEAGENT_BROWSER_EXECUTABLE` |
| `tool-browser/service` | `viewportWidth`、`viewportHeight` | `1280`、`800` | 两项必须同时设置 |
| `tool-browser/service` | `idleMinutes` | `10` | 会话多久未活动后关闭浏览器 |
| `tool-browser/service` | `paceMs` | `260` | 可见光标点击前滑动的时长 |
| `tool-browser/service` | `maskAllInputs` | `false` | 记录中清除所有输入字符；密码始终清除 |
| `tool-browser/service` | `allowedHosts`、`blockedHosts` | 空 | 主机允许列表（含子域名）及额外拒绝项 |
| `tool-browser/service` | `allowFileUrls` | `false` | 允许 `file:` URL |
| `tool-browser/service` | `recordToDisk` | 开启 | 将每个标签页的事件追加到 `<DSH home>/browser/rec/<tab>.ndjson`，每个标签页最多 200 MiB |
| `tool-browser/service` | `persistentProfile` | `false` | 在 `<DSH home>/browser/profile` 保留 Cookie 和登录状态；同一时间只允许一个会话占用 |

生成的[配置目录](../../../docs/config-catalog.zh.md)列出了所有受支持字段。

### 策略与批准

始终允许 `localhost`、loopback 地址和 `*.localhost`，便于测试用户自己的应用。即使允许列表匹配，也会拒绝 `169.254.169.254`、`metadata.google.internal`、`metadata.goog` 和 `100.100.100.200`，以及 `chrome:`、`devtools:`、`view-source:` 等内部协议。页面发起的子资源请求也遵循相同规则。

读取页面不会请求批准。会话批准策略会审核以下调用：首次打开一个主机、点击或输入会提交表单的控件、在密码字段按 Enter、`browser_upload` 和 `browser_eval`。在 `danger-full-access` sandbox 模式下跳过批准。批准原因不会包含输入字段中的文本。

页面文本会以不可信数据的形式交给模型。工具描述会说明这一点，页面也不能自行获得工具或批准。

### 实时视图与录制

每个标签页的 rrweb 流保存在有界日志中（内存 24 MiB；超出预算时回退到最新完整快照）。`/_ta/browser/s/<session>/` 下的查看器路由提供播放器页面、长轮询 `events` 流、`history` 和 `status`。请求的 `Host` 必须是 `localhost` 或 IP 地址，以阻止 DNS rebinding。密码会在录制中遮蔽；带有 `ta-private` 或 `rr-block` 类的元素不会被记录。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

感知是核心：页面脚本将每个 frame 提炼为有序的标题、文本和可操作元素列表，并丢弃隐藏或被遮挡的节点。主机合并 frame，为元素分配在页面存续期间稳定的编号，并按标签页保存元素和文本行的指纹。下一次观察与该记忆比较后，操作只需报告增量。

截图为可见像素的模型提供两套坐标：复用列表编号的数字框，以及约 160 px 的网格单元（如 `C4`），后者也适用于 canvas。

服务持有一个共享 Chromium 进程，并为每个 agent 会话创建一个上下文。每个上下文都会安装 rrweb recorder；事件经由 Playwright binding 离开页面并进入标签页日志。

### 源文件索引

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 工具插件、`Config`、`tools/pre-execute` 批准钩子 |
| [`src/service.ts`](src/service.ts) | `ctx.browser`：manager、实时接口、查看器路由 |
| [`src/session.ts`](src/session.ts) | 启动 Chromium、会话上下文、标签页、对话框和下载 |
| [`src/tools.ts`](src/tools.ts) | `browser_*` 定义和执行器 |
| [`src/observe.ts`](src/observe.ts) | frame 合并、列表渲染、记忆和增量 |
| [`src/grid.ts`](src/grid.ts) | 单元格名称和像素区域 |
| [`src/recorder.ts`](src/recorder.ts) | rrweb 初始化脚本和标签页日志 |
| [`src/viewer.ts`](src/viewer.ts)、[`src/viewer-page.ts`](src/viewer-page.ts) | 查看器路由和播放器页面 |
| [`src/policy.ts`](src/policy.ts)、[`src/approval.ts`](src/approval.ts) | 可访问性规则和批准审核 |
| [`src/presentation.ts`](src/presentation.ts) | `browser_*` 调用和结果卡片 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-sidebar-browser](../../client/ui-sidebar-browser/README.zh.md) — 嵌入查看器并绘制工具记录的 Browser 标签页。
- [Agentic browser Agent Note](../../../.agents/notes/proposed/feature/2026-09-29-agentic-browser.zh.md) — 感知、截图、录制和查看器的设计理由。
- [tool-fs](../../fs/tool-fs/README.zh.md) — `browser_upload` 遵循其 workspace 限制的文件系统工具。

<a id="model-experience"></a>
## 模型体验

### 工具描述

#### 模型看到什么

每个 `browser_*` 工具在 `src/tools.ts` 中注册描述和参数说明，例如 `browser_click` 接受元素编号 `id` 或网格单元 `cell`（如 `C4`）。只有启用 `allowEval` 才会出现 `browser_eval`。没有单独的系统提示章节；描述中包含页面文本是不可信数据等指引。

#### Token 影响

可见工具定义在每次请求中都有固定成本；十五个工具比一个工具开销更大，因此不浏览网页的 preset 应省略此插件。

#### KV 缓存影响

可见工具定义及顺序不变时，前缀保持稳定。注册工具或为某个 agent 限制工具后，从第一个不同定义开始，前缀会变化。

### 页面列表

#### 模型看到什么

页面以标题、URL、视口、滚动位置、标签页数量以及对话框警告作为页眉；正文是 `[12] textbox "Search" = "abc"` 或 `[7] link "Docs" → /docs` 这样的行，并穿插标题和文本。折叠区域会概述为 `↓ 3 more interactive elements below; headings: "Pricing"`。`scope: "viewport"` 仅列出屏幕内容，`scope: "page"` 列出全部内容，两者都受 `max_chars` 限制（默认 14,000）。

#### Token 影响

完整列表是本包产生的最大文本，并会保留在历史记录中直到压缩。页面上后续操作会返回增量，这是主要节省来源。

#### KV 缓存影响

追加式；每个结果都接在可复用请求前缀之后，不会使既有 KV 缓存条目失效。

### 操作结果

#### 模型看到什么

执行 `browser_click`、`browser_type`、`browser_press`、`browser_select`、`browser_wait`、`browser_upload` 和 `browser_drag` 后，模型会看到操作结果和增量，包括带星号的新元素、`New text:` 以及 `Gone: 3 elements ("Email")`；没有变化时显示 `No visible change on the page.`。对话框、下载和控制台错误等通知也会附上。

#### Token 影响

增量只有几行。导航或超过一半元素发生变化时，会返回完整列表。

#### KV 缓存影响

追加式；新显示内容接在可复用请求前缀之后，不会使既有 KV 缓存条目失效。

### 截图结果

#### 模型看到什么

`browser_screenshot` 返回原生图片块，可带有与列表编号相同的元素框（`marks`）、字母网格（`grid`）或放大的 `region`。需要能够接收图片的模型。

#### Token 影响

图片会在后续请求中持续计费，直到压缩；文字足够时优先使用 `browser_observe` 或 `browser_extract`。

#### KV 缓存影响

追加式；新显示内容接在可复用请求前缀之后，不会使既有 KV 缓存条目失效。

### 工具错误

#### 模型看到什么

失败会以 `Error: <message>` 和恢复提示显示，例如策略阻止 `169.254.169.254`、单元格超出网格，或未安装浏览器时无法启动 Chromium。批准被拒时会报告该调用遭到拒绝。

#### Token 影响

只有失败调用会增加这些保留 token。

#### KV 缓存影响

追加式；新显示内容接在可复用请求前缀之后，不会使既有 KV 缓存条目失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>
- **主机上的 Chromium。** 本包启动已安装的 Chrome、Chromium 或 Edge（或 `executablePath` 指定的程序），不会自行下载；不支持 Firefox 和 WebKit。
- **每进程一个浏览器。** 所有会话共享一个 Chromium 进程，并由上下文隔离；没有 sandbox 或远程浏览器提供方。
- **实时视图只镜像，不可操作。** 用户可以观看页面，但无法在查看器内点击；接管控制尚未实现。
- **仅录制 DOM。** 不捕获 canvas、WebGL 和视频，回放中这些区域为空；只有 rrweb 可访问的跨域 iframe 会被录制。
- **持久配置互斥。** 启用 `persistentProfile` 后，同一时间只能由一个 agent 会话持有配置。
- **感知上限。** 列表最多合并六个 iframe、深度最多三层；页面脚本看不到关闭的 shadow root。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

真实 Chromium 套件（`tests/browser.spec.ts`、`tests/viewer.spec.ts`）需要浏览器；若 Playwright 无法下载，可将 `TRACEAGENT_BROWSER_EXECUTABLE` 指向已安装浏览器。感知、录制和网格逻辑的单元测试不需要浏览器。

</details>

**运行时不变量：** 不会发布 companion。标签页日志、感知记忆和批准审核分别由唯一所有者写入和读取，因此没有可比较的独立第二份观察状态。
