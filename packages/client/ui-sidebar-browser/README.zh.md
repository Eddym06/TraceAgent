---
description: "右侧边栏中的 Browser 标签页：实时镜像 agent 浏览器并显示时间线和回放，供 web 客户端用户与维护者查阅。"
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-sidebar-browser

[English](README.md) | 中文

## 概述

使用 `ui-sidebar-browser` 查看 agent 正在浏览的页面。它在右侧 Sidebar 注册 `browser` 标签页，并嵌入由 `tool-browser` 提供的实时查看器（光标、高亮、操作时间线和回放），还会将每个 `browser_*` 工具调用绘制为可打开该标签页的单行记录。会话中的首次 `browser_*` 调用会自动打开标签页。界面遵循应用的浅色和深色主题，且不会显示 agent 输入的文本。

## 目录

- [注册内容](#what-it-registers)
- [查看器框架](#the-viewer-frame)
- [工具记录](#tool-rows)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="what-it-registers"></a>
## 注册内容

客户端插件注入 `slots`、`locale`、`sidebarRight`、`sidebarRightTabs` 和 `theme`。它注册 `browser` 标签页类型、指南条目、标签页主体、芯片标题、中英文词典，以及每个 `browser_*` wire 名称对应的一行记录。主机端部分为空。标签页仅通过 [tool-browser](../../browser/tool-browser/README.zh.md) 的查看器路由读取会话浏览器，因此未部署浏览器服务时查看区域为空。

<a id="the-viewer-frame"></a>
## 查看器框架

主体是一个指向 `/_ta/browser/s/<session>/viewer` 的 iframe，宽度适配 Sidebar，因此在 420 px 和全屏宽度下都能重排。框架使用 `sandbox="allow-scripts allow-same-origin"`：查看器是应用提供的第一方代码；它回放的页面位于 rrweb 创建的更深一层 iframe 中，该 iframe 使用 `sandbox="allow-same-origin"` 且不允许脚本，因此记录页面中的脚本不会运行。主题通过应用自身来源的 `postMessage` 发送给框架，后续主题变化也无需重载页面。

<a id="tool-rows"></a>
## 工具记录

每行显示操作及其目标（地址、元素编号、网格单元或按键），并提供打开标签页的按钮；`browser_screenshot` 行还会显示返回图片的缩略图。输入到字段中的文本不会出现在记录中，因为对话记录可见且输入可能是密码。仍在运行的调用会在每个会话中打开一次标签页；已完成调用的记录（例如重新载入的对话记录）不会打开标签页。

-----

<a id="model-experience"></a>
## 模型体验

无。本包在客户端绘制浏览器视图，不注册面向模型的功能。

#### KV 缓存影响

无。标签页通过 HTTP 读取查看器路由，不会组装模型请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>
- **仅供查看。** 查看器镜像页面；在其中点击或输入不会传递给 agent 浏览器。
- **依赖查看器路由。** 同一进程必须运行 `tool-browser` 服务；本标签页不会退化为截图模式。
- **一次一个会话。** 框架跟随打开标签页时对应的会话；切换会话会重新载入。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>

**运行时不变量：** 不会发布 companion。标签页唯一的运行时状态是 iframe 元素及其主体写入的最后一个主题；没有第二份观察状态可供比较。
