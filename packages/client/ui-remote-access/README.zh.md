---
description: "traceagent Web 编辑器的手机图标，位于访问模式选择器旁；打开一个弹层，为本机配对一个手机或另一个浏览器并给它独立的令牌，同时列出已配对的设备。"
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-remote-access

[English](README.md) | 中文

## 概述

编辑器工具行里，访问模式选择器旁有一个手机图标。它打开 **远程控制** 弹层，由本机完成配对：给设备起名，按 **生成链接**，再在那台设备上打开打印出来的链接。弹层会说明该链接是否可从网络访问，给出带复制按钮的链接，并列出每一台已配对设备及其配对日期和 **撤销** 按钮。只要至少配对了一台设备，图标就带一个绿点。弹层通过 `remoteAccess` Remote 读写。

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

在编辑器的工具行里找手机图标。选中即打开弹层；图标在页面加载时读一次设备名单，弹层打开期间每四秒重新读取，并在每次配对或撤销后立即重读。

### 配对设备

输入名称并按 **生成链接**。弹层给出链接及其 **复制** 按钮、打开同一链接的样式化二维码，并说明该链接就是那台设备的密码。链接指向回环地址时，弹层会提示它只在本机可用；否则说明该链接可从网络访问。在手机上打开链接，或扫描二维码，即可登录那台设备；之后它看到的会话与这个浏览器相同。

### 撤销设备

**已配对设备** 的每一行带着设备名、配对日期和 **撤销**。撤销会删除该设备的记录与令牌，于是手机的下一次请求被拒绝，而其他设备与这个浏览器保持各自的会话。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内幕 —— 点击展开</summary>

插件注册一个 id 为 `remote-access` 的 `conversation.input.left` 条目，并带自己的文案命名空间。注入面封装三个 Remote 调用，并把传输失败转成抛出的错误，弹层据此显示不可用提示；Remote 自身返回的拒绝（`ok: false`）则连同原因就地显示。触发器的圆点由名单长度推导，名单在打开时、每四秒的定时器上，以及每次变更后重新加载。

### 源码导览

| 文件 | 内容 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 插槽注册与注入的 Remote 面 |
| [`src/client/RemoteAccessAction.tsx`](src/client/RemoteAccessAction.tsx) | 触发器与弹层 |
| [`src/client/locales.ts`](src/client/locales.ts) | 英文与西班牙文文案 |
| [`tests/remote-access.client.spec.tsx`](tests/remote-access.client.spec.tsx) | 配对、撤销、复制、刷新、插件注册 |

</details>

<a id="further-exploration"></a>
## 进一步探索

- [host-remote-access](../../host/remote-access/README.md) - 令牌、持久化名单与撤销。
- [web-app](../../bundle/web-app/README.md) - 挂载本动作的 bundle。

<a id="model-experience"></a>
## 模型体验

无：这是浏览器侧的编辑器动作，不注册提示、工具或 schema。

#### KV Cache 影响

弹层、名单和配对链接从不进入模型请求，因此配对设备既不会改变提示前缀，也不会影响其缓存。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **二维码携带密钥链接** - 任何拍到屏幕的人都能用该令牌配对自有设备；请把弹层当作密码输入框对待。
- **没有改名与过期** - 设备在被撤销前一直保留给定的名称与凭据。

<a id="dev-note"></a>
### 开发备注

弹层是通用确认界面：触发器、链接行与名单都来自共享原语，本包不拥有任何宿主侧行为。
