---
description: "dsh Web 客户端输入框中、位于权限选择器旁的 InterAgent 图标，打开弹窗以生成智能体平台之间的私有链接或加入某个链接。"
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-inter-agent

[English](README.md) | 中文

## 概述

输入框中权限选择器旁有一个小型网络图标。它打开 **InterAgent** 弹窗：本平台可以生成一个私有链接供另一个平台加入，也可以粘贴另一个平台的链接来加入它。弹窗显示带复制按钮的链接、它是否仅能从本机访问，以及带有各成员角色的成员名单。链接生效期间，图标带有绿点。弹窗通过 `interAgentLink` Remote 读写。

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

图标位于输入框工具行中，紧跟在 **Full access** 之后。选择它会打开弹窗；页面加载时图标读取一次链接阶段，弹窗打开期间每四秒刷新一次。

### 分享链接

在**生成链接**页签上，**生成链接**会向主机请求一个私有链接。弹窗随后显示该链接、**复制**按钮与一条说明：链接指向回环地址时会警告它只能在本机使用，否则会说明同一网络中的平台可以加入。**停止共享**会关闭链接。

### 加入链接

在**加入链接**页签上，粘贴对方平台的链接并点击**连接**。被拒绝的情况（例如邀请已关闭或平台不可达）会显示在输入框下方。加入后，弹窗显示**已加入**与**断开连接**按钮。

### 成员名单

链接生效期间，弹窗列出每个成员，把本平台标为**你**，把最早的成员标为**主导**。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 设计理念

插件在 `conversation.input.left` 槽位中注册一个条目（输入框把它渲染在权限选择器之后），并注入四个回调——状态、开启、关闭、加入——每个都调用 `interAgentLink` Remote，并把失败结果转换为抛出的错误。组件只持有视图状态与粘贴的文本；其余内容都会重新从主机读取。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 插件入口：词典、槽位注册与四个 Remote 回调 |
| [`src/client/InterAgentAction.tsx`](src/client/InterAgentAction.tsx) | 触发按钮与弹窗 |
| [`src/client/locales.ts`](src/client/locales.ts) | 英文与中文词典 |
| [`src/index.ts`](src/index.ts) | 惰性的 Host loader 入口 |
| — | 不发布运行时不变量伴随包；该操作除主机的回答外不持有任何状态。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [InterAgent 链接服务](../../host/inter-agent-link/README.zh.md)——本操作调用的 Remote 与加入路由。
- [InterAgent 接缝词汇](../../experimental/inter-agent/README.md)——成员名单视图背后的平台与名单词汇。
- [对话界面](../ui-conversation/README.zh.md)——渲染该槽位的输入框。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包是浏览器侧的输入框操作，不注册任何面向模型的内容。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅有身份与成员名单** — 连接平台目前不会共享编辑或锁。
- **链接必须可达** — 回环链接只能在同一台机器上使用。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者背景 — 点击展开</summary>

无。

</details>
