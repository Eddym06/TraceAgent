---
description: "dsh Web 客户端“插件”设置中的技能标签页：列出本安装的技能，并无需编辑文件即可创建、移除与描述它们。"
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-settings-skills

[English](README.md) | 中文

## 概述

“设置 → 插件”中的**技能**标签页管理页面所属安装的技能。它列出本安装自己的技能并提供可编辑的说明，可根据名称、说明与指令创建新技能，也可删除；其他来源提供的技能显示在下方，只读。模型只读取每个技能的说明来选择技能，因此这个标签页就是撰写或生成这段路由文字的地方。标签页通过 `skillManager` Remote 读写。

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

打开设置，选择**插件**，再选择**技能**标签页。标签页在插件激活期间不读取任何 Remote：打开它才会挂载组件，组件会列出一次技能，并在每次更改后再次列出。

### `/skill` 命令

输入框的 **+** 菜单在“命令”分区列出一行**技能**，输入 `/skill` 会运行同一命令。它不提交任何内容，而是直接打开设置中的这个标签页。

### 阅读卡片

每张卡片给出技能名称，标明它属于本安装，并显示可编辑的说明。模型不可调用的技能带有额外标签。卡片下方显示技能所在的目录。

### 创建技能

**新建技能**会打开表单。名称接受小写字母、数字和单个连字符，也会成为 `/名称` 命令。指令是仅在模型选中该技能后才加载的完整内容。说明可选：留空时，由模型根据指令撰写。被拒绝的请求会在表单内显示原因并保留已输入的内容。

### 说明与删除

说明框是模型用来在多个技能间做选择的内容。**保存说明**保存编辑后的文字；**让模型撰写**用模型根据技能指令撰写的说明替换它。**删除**需要再按一次才会移除技能目录。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 设计理念

插件在 `settings.plugins.tab` 槽位中注册 id 为 `skills` 的条目，并注入四个简单回调——列出、创建、移除、描述——每个都调用 `skillManager` Remote，并把失败结果转换为抛出的错误。组件只持有视图状态；更改之后列表总是重新从 Host 读取。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 插件入口：词典、槽位注册、`/skill` 命令与四个 Remote 回调 |
| [`src/client/SkillsSettingsTab.tsx`](src/client/SkillsSettingsTab.tsx) | 标签页：技能卡片、创建表单与各状态 |
| [`src/client/locales.ts`](src/client/locales.ts) | 英文与中文词典 |
| [`src/index.ts`](src/index.ts) | 惰性的 Host loader 入口 |
| — | 不发布运行时不变量伴随包；标签页除 Host 的回答外不持有任何状态。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [技能管理服务](../../host/skill-manager/README.zh.md)——本标签页调用的 Remote 及其编辑的目录。
- [面向模型的技能工具](../../skill/tool-skill/README.zh.md)——模型读取的名称与说明目录。
- [MCP 设置页](../ui-settings-mcp/README.zh.md)——同一“插件”分区中的相邻标签页。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包是浏览器侧的设置界面，不注册任何面向模型的内容。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅支持说明与创建/删除** — 技能指令不能在此编辑；请编辑其 `SKILL.md`，或删除后重新创建。
- **仅限本安装的技能目录** — 其他来源的技能以只读方式列出。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者背景 — 点击展开</summary>

无。

</details>
