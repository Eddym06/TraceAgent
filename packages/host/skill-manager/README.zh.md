---
description: "列出、创建、移除并描述某个安装的技能的 Remote 服务，让模型按书写的说明选择技能，供技能设置页与维护者使用。"
kind: "package-reference"
---

# @eddym06/traceagent-host-skill-manager

[English](README.md) | 中文

## 概述

`skillManager` Remote 让 Web 客户端管理其所在安装的技能。技能是安装自己的技能目录（文件系统提供者本就监视的目录）中的一个 `SKILL.md` 包；本包列出技能、创建、移除并撰写其说明，下一步模型调用即可看到更改。每个安装都从自己的主目录解析自己的目录，因此 npm 安装的 `dsh` 与仓库检出永远不会共享技能。模型只读取每个技能的说明来选择技能。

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

在提供 Web 客户端的配置中挂载 `@eddym06/traceagent-host-skill-manager`；`web-app` 捆绑包已经这样做。客户端在 `skillManager` 命名空间下调用四个 Remote 方法：

| 方法 | 作用 |
|---|---|
| `listSkills` | 返回受管目录与所有技能：该目录中的技能（可编辑）在前，其他来源提供的技能（只读）在后。每行的 `catalogTokens` 估算该技能在模型技能目录中那一行的开销（字符数除以四）；仅用户可启动的技能为 0。 |
| `createSkill` | 校验名称并写入 `<name>/SKILL.md`，含 frontmatter 与指令。未提供说明时，由默认模型根据指令撰写。 |
| `removeSkill` | 删除一个受管技能的目录。 |
| `describeSkill` | 在受管技能上保存给定的说明，或让默认模型根据其指令撰写一条。 |

失败的调用返回 `ok: false` 与 `error` 字符串而不是抛出异常，调用方可以在界面内联显示原因。

### 它管理哪个目录

默认管理安装主目录（`$DSH_HOME`，或 `~/.ta`）下的 `skills`。设置 `skillsRoot` 配置可改用其他目录。只有含有效 `SKILL.md` 的目录包才会被列为受管技能，名称必须是 kebab-case，这也保证所有路径都在该目录之内。

### 说明

说明是一两句话，告诉模型何时加载该技能。编辑说明只改写 frontmatter 中的 `description:` 键（包括折叠块标量）；其他键与指令逐字节保留。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 设计理念

技能目录是唯一的状态：每次调用都重新读取它，因此手动或由模型所做的编辑在下一次列出时即可看到。受管技能直接从磁盘读取，新技能立即显示；其他来源来自技能注册表，带有监视器的延迟。写入会加文件锁并原子替换文件；锁文件位于目标旁边，因此先创建技能目录。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `SkillManagerGateway`：`skillManager` Remote 与说明撰写流程 |
| [`src/skill-file.ts`](src/skill-file.ts) | 纯函数的 frontmatter 读取、渲染与说明编辑 |
| [`src/types.ts`](src/types.ts) | 公开的载荷类型 |
| — | 不发布运行时不变量伴随包；该目录是唯一的状态。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [技能注册表](../../skill/skill/README.zh.md)——本服务同样读取的目录。
- [文件系统技能提供者](../../skill/skill-filesystem/README.zh.md)——监视本服务所写入的目录。
- [面向模型的技能工具](../../skill/tool-skill/README.zh.md)——模型读取的名称与说明目录。
- [技能设置页](../../client/ui-settings-skills/README.zh.md)——调用本服务的浏览器界面。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包是仅 Remote 的服务，不注册任何面向模型的内容；模型可见的目录仍在 `dsh-tool-skill` 中。生成说明是一次独立于任何会话的辅助模型请求（技能指令最多 7000 个字符，输出上限 240 个 token）。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅目录包** — 扁平的 `<name>.md` 技能与其他根目录中的技能以只读方式列出，不能在此编辑。
- **仅支持说明与创建/移除** — 技能指令不能原地编辑；请直接编辑文件，或删除后重新创建。
- **其他来源有注册表延迟** — 注册表提供的技能会在提供者的监视器刷新后出现。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者背景 — 点击展开</summary>

无。

</details>
