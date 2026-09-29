---
description: "列出、添加、移除并描述某个安装的配置补丁文件中的 MCP 服务器的 Remote 服务，并让模型按书写的说明选择服务器，供 MCP 设置页与维护者使用。"
kind: "package-reference"
---

# @eddym06/traceagent-host-mcp-manager

[English](README.md) | 中文

## 概述

`mcpManager` Remote 让 Web 客户端管理其所在安装的 MCP 服务器。每个 MCP 服务器是配置的 `cordis.patch.yml` 中的一行 `@eddym06/traceagent-mcp-client`；本包读取这些行及其实时工具数量、追加新行、移除某行，并在某行上保存说明。每次编辑后，配置的实时重载会连接或断开对应服务器。每个安装都从自己的主目录解析自己的文件，因此 npm 安装的 `dsh` 与仓库检出永远不会共享服务器。某行的说明也会作为简短指引交给模型，帮助它在多个服务器间做选择。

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

在提供 Web 客户端的配置中挂载 `@eddym06/traceagent-host-mcp-manager`；`web-app` 捆绑包已经这样做。客户端在 `mcpManager` 命名空间下调用四个 Remote 方法：

| 方法 | 作用 |
|---|---|
| `listServers` | 返回补丁文件路径与每个 MCP 行，包含传输方式、启动命令、环境变量名、说明，以及它当前已注册的工具数量。 |
| `addServer` | 校验并追加一行 `stdio` 或 `streamable-http`。服务器名重复或字段无效时会带原因拒绝，文件保持不变。 |
| `removeServer` | 删除一个 MCP 行，包括紧贴其上方的注释块。 |
| `describeServer` | 在某行上保存给定的说明；未给定时，请默认模型根据该服务器已注册的工具撰写一条。 |

失败的调用返回 `ok: false` 与 `error` 字符串而不是抛出异常，调用方可以在界面内联显示原因。

### 它编辑哪个文件

默认编辑安装主目录（`$DSH_HOME`，或 `~/.ta`）下的 `profiles/web/cordis.patch.yml`。设置 `patchPath` 配置可指向其他补丁文件。文件中的注释、`!!js` 表达式以及所有非 MCP 行都会逐字节保留；内容仅为 `[]` 的文件会在第一次添加时改写为有效列表，并在最后一行被移除时恢复为 `[]`。

### 说明

说明是一行指引，告诉模型何时值得使用某个服务器。添加服务器时若未提供说明，后台流程会等待最多约 28 秒让服务器注册其工具，然后请默认模型根据工具名与摘要撰写说明并保存。该流程的失败只记录日志、不在界面显示；之后可再次用 `describeServer` 请求。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 设计理念

补丁文件是用户拥有的文本，因此按行定位和拼接行，而不是解析后重新序列化：一行是指下一条内容行为 mcp-client `name:` 的 `- id:`，止于下一行或缩进相同或更浅的下一个 `- insert:`。尾部的空行与注释属于下一行。每次写入都是在 `withFileLock` 下的读-改-写，并以原子方式替换文件，因此并发编辑者与实时重载都不会看到写了一半的文件。

面向模型的指引是派生状态：每次编辑之后以及 `tools/change` 时，都会根据文件重新计算，提示词段在组装时读取最新值。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `McpManagerGateway`：`mcpManager` Remote、指引段与后台说明流程 |
| [`src/patch-file.ts`](src/patch-file.ts) | 补丁文件文本的纯函数行读取、渲染与编辑 |
| [`src/types.ts`](src/types.ts) | 公开的载荷类型 |
| — | 不发布运行时不变量伴随包；文件是唯一状态，每次调用都会重新读取。 |

Typert 生成通过 `./typert` 与 `./remote` 暴露的 Host 与 Client Remote 产物。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [MCP 客户端插件](../../mcp/mcp-client/README.zh.md) — 每个受管行所挂载的插件，以及 `mcp__<server>__<tool>` 命名。
- [Remote 组装](../../api/remotes/README.zh.md) — 客户端如何在不导入 Host 实现的情况下使用 `mcpManager`。
- [MCP 设置页](../../client/ui-settings-mcp/README.zh.md) — 调用本服务的浏览器界面。

-----

<a id="model-experience"></a>
## 模型体验

### MCP 服务器指引段

#### 模型看到什么

只要至少有一个 MCP 行带有说明，系统提示词就会多出一个 `mcp-server-guide` 段，顺序为 `900000000`，位于人设段与工具段之后。它按工具前缀列出每个带说明的服务器；没有说明的行会被省略。没有任何带说明的行时，该段为空，不贡献任何内容。

##### 逐字指引文本

```markdown
MCP servers are connected. Their tools are named mcp__<server>__<tool>. Choose the server by these notes before calling its tools:
- mcp__<serverName>__*: <description>
```

#### Token 影响

有条件且成比例：每个智能体的每次请求多出一句固定文字，加上每个带说明的服务器一行；没有服务器带说明时为零。每条说明上限 1400 个字符。

#### KV Cache 影响

该段位于系统提示词的较后位置，因此编辑某条说明只改变提示词前缀的尾部，其余前缀不变。添加、移除或为服务器补写说明，会使所有智能体从该位置起的缓存前缀失效。

### 说明请求

#### 模型看到什么

生成说明时，默认模型会收到一次辅助请求：一条简短的系统指令、服务器名，以及最多 60 个工具名及其不超过 240 个字符的摘要（总量约 6000 个字符封顶），要求用两三句话说明何时使用、何时不使用该服务器。该请求独立于任何会话，不留下会话历史。

#### Token 影响

每生成一条说明产生一次辅助调用，受工具摘要与 340 个 token 的输出上限约束。

#### KV Cache 影响

与所有会话的缓存无关：该请求没有可复用或会扰动的会话前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅限配置的补丁文件** — 限定于某个智能体预设的服务器，或声明在其他层（如捆绑包或 `--patch` 覆盖）中的服务器，既不会被列出也无法编辑。
- **无法编辑已有行的启动字段** — 修改命令、参数或 URL 需要先移除该行再重新添加；只有说明可以原地改写。
- **手写说明仅在读取时生效** — 手工写入文件的说明会在下一次编辑或工具变更时被采纳，而不是保存的瞬间。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者背景 — 点击展开</summary>

方法名特意带有 `Server` 后缀：生成的客户端命名空间服务保留了普通的 `add` 与 `remove`，使用保留名的 Remote 会让 `api-remotes` 在加载时失败。

</details>
