---
description: "面向 traceagent web 客户端的 Web 插件设置中的 MCP 标签页：列出本安装的 MCP 服务器及其实时连接状态，并无需编辑文件即可添加、移除与描述它们。"
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-settings-mcp

[English](README.md) | 中文

## 概述

“设置 → 插件”中的 **MCP** 标签页管理页面所在安装的 MCP 服务器。它显示每个服务器的传输方式、启动命令、是否已连接及其说明，并允许用户添加服务器、编辑或生成说明、以及移除服务器。标签页通过 `mcpManager` Remote 读写；每次更改都会写入该安装自己的配置文件，并由配置的实时重载应用，因此 npm 安装的 `dsh` 与仓库检出各自只显示和编辑自己的服务器。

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

打开设置，选择 **插件**，再选择 **MCP** 标签页。标签页在插件激活期间不读取任何 Remote：打开它才会挂载组件，组件先列出服务器，之后每五秒刷新一次，使刚连接的服务器显示其工具数量。

### `/mcp` 命令

输入框 **+** 菜单的“指令”分区中有一行 **MCP**，输入 `/mcp` 会运行同一命令。它不提交任何内容，而是直接把设置打开到本标签页。

### 阅读卡片

每张卡片给出服务器名、传输方式（本地进程或 HTTP），以及服务器已注册工具时的绿色 **N 个工具** 标签，否则为 **未连接**。下方是启动命令行——命令与参数，或 URL——以及该行所设环境变量的名称；其值从不显示。

### 添加服务器

**添加服务器** 会打开表单。服务器名将成为其工具的前缀（`mcp__名称__…`），仅接受字母、数字、下划线和连字符。本地进程需要一个命令和可选参数（每行一个）；HTTP 服务器需要一个 URL。说明是可选的：留空时，服务器连接后由模型自动撰写。被拒绝的请求会在表单内显示原因，并保留已输入的内容。

### 说明与移除

卡片上的说明框就是模型用来在服务器之间做选择的内容。**保存说明** 保存编辑后的文本；**让模型撰写** 用模型根据该服务器的工具写出的内容替换它。**移除** 需要再次点击确认，才会删除该服务器的行。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 设计理念

插件在 `settings.plugins.tab` 槽位中注册 id 为 `mcp` 的条目，并注入四个简单回调——列出、添加、移除、描述——每个都调用 `mcpManager` Remote，并把失败结果转换为抛出的错误。组件只持有视图状态；更改之后服务器列表总是重新从 Host 读取，而不是在本地打补丁，因此标签页显示的是文件的真实状态。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 插件入口：词典、槽位注册、`/mcp` 命令与四个 Remote 回调 |
| [`src/client/McpSettingsTab.tsx`](src/client/McpSettingsTab.tsx) | 标签页：服务器卡片、添加表单与各状态 |
| [`src/client/locales.ts`](src/client/locales.ts) | 英文与中文词典 |
| [`src/index.ts`](src/index.ts) | 惰性的 Host loader 入口 |
| — | 不发布运行时不变量伴随包；标签页除 Host 的回答外不持有任何状态。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [MCP 管理服务](../../host/mcp-manager/README.zh.md)——本标签页调用的 Remote 及其编辑的文件。
- [MCP 客户端插件](../../mcp/mcp-client/README.zh.md)——每个被列出的行所挂载的插件。
- [插件清单设置界面](../ui-settings-plugin-inventory/README.zh.md)——同一“插件”分区中的相邻标签页。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包是浏览器侧的设置界面，不注册任何面向模型的内容。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅支持说明与添加/移除** — 已有服务器的命令、参数或 URL 不能原地编辑；请先移除该服务器再重新添加。
- **仅限配置文件内的服务器** — 声明在安装配置补丁文件之外的服务器（例如捆绑包或智能体各自的组合中）不会被列出。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者背景 — 点击展开</summary>

无。

</details>
