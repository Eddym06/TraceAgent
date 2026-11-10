---
description: "traceagent Web 输入栏中的手机图标，位于访问选择器旁，打开弹窗为手机或另一个浏览器分配独立令牌，并列出已配对设备。"
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-remote-access

[English](README.md) | 中文

## Summary

输入栏的访问选择器旁有一个手机图标。它打开 **Remote control** 弹窗：为手机或另一个浏览器命名设备，点击 **Create link**，然后在目标设备上打开链接。弹窗会显示该链接是否可从网络访问、带复制按钮的链接，以及每台已配对设备的配对日期与 **Revoke** 按钮。至少配对一个设备时图标带绿点。弹窗通过 `remoteAccess` Remote 读写。

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

在输入栏左侧工具行找到手机图标。选中即打开弹窗；图标在页面加载时读取一次名册，弹窗在打开期间每四秒重新加载，并在每次配对或撤销后立即重新加载。

### Pairing a device

输入名称并点击 **Create link**。弹窗显示带 **Copy** 按钮的链接，并提示该链接就是那台设备的密码。当地址是回环时，弹窗提示链接只能在本机使用；否则说明链接可从网络访问。在手机上打开链接即可让该设备登录，它随后会看到与当前浏览器相同的会话。

### Revoking a device

**Paired devices** 中的每一行包含设备名称、配对日期与 **Revoke**。撤销会删除该设备的记录与令牌，手机在下一次请求时被拒绝，而其他设备与当前浏览器保持会话。

## Understand the implementation

<details>
<summary>实现细节 — 点击展开</summary>

插件注册一个 `conversation.input.left` 条目，id 为 `remote-access`，并拥有自己的语言命名空间。注入面包装三个 Remote 调用，并把传输失败转成抛出异常，弹窗据此显示不可用提示；Remote 携带的拒绝（`ok: false`）就地显示原因。触发器的圆点由名册长度决定，名册在打开时、四秒定时器触发时以及每次变更后重新加载。

### Source map

| 文件 | 内容 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 槽位注册与注入的 Remote 面 |
| [`src/client/RemoteAccessAction.tsx`](src/client/RemoteAccessAction.tsx) | 触发器与弹窗 |
| [`src/client/locales.ts`](src/client/locales.ts) | 英文与西班牙文文案 |
| [`tests/remote-access.client.spec.tsx`](tests/remote-access.client.spec.tsx) | 配对、撤销、复制、刷新、插件注册 |

</details>

<a id="further-exploration"></a>
## Further Exploration

- [host-remote-access](../../host/remote-access/README.md) - 令牌、持久化名册与撤销。
- [web-app](../../bundle/web-app/README.md) - 挂载该操作的 bundle。

<a id="model-experience"></a>
## Model Experience

None, as this browser-side composer action registers no prompt, tool, or schema.

#### KV Cache effect

弹窗、名册与配对链接都不会进入模型请求，因此配对设备无法改变提示前缀或其缓存。

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **没有二维码** - 链接以文本加复制按钮呈现；扫码留待以后。
- **不能改名或过期** - 设备保留配对时的名称与凭据，直到被撤销。
- **桌面优先布局** - 弹窗按输入栏尺寸设计；更宽的移动端外壳是另一项改动。

<a id="dev-note"></a>
### Dev Note

弹窗是通用的确认表面：触发器、链接行与名册来自共享基础组件，本包不拥有任何宿主侧行为。
