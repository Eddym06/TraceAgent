---
description: "把手机或另一个浏览器与本安装配对的远程服务：每个设备一个令牌、持久化的设备名册，以及撤销能力，服务于远程控制输入栏操作。"
kind: "package-reference"
---

# @eddym06/traceagent-host-remote-access

[English](README.md) | 中文

## Summary

`remoteAccess` Remote 是本安装用于手机控制的设备名册。配对会创建一个带独立随机令牌的设备，并返回携带该令牌的根地址；在手机上打开该地址，会把令牌换成绑定到该设备的浏览器 cookie。撤销设备会删除它的记录并注销令牌，因此那台手机的下一次请求会被拒绝，而其他设备与桌面会话继续工作。名册保存在凭据存储中，所以已配对的手机在重启后仍然有效。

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

在提供 Web 客户端并具备 Web 服务器的 profile 中挂载 `@eddym06/traceagent-host-remote-access`；`web-app` bundle 已经这样做了。客户端通过 `remoteAccess` 命名空间调用三个 Remote 方法：

| 方法 | 作用 |
|---|---|
| `getState` | 返回配对链接会使用的地址、该地址是否只能从本机访问，以及所有已配对设备。 |
| `pairDevice` | 创建一个带独立令牌的设备，并返回要在该设备上打开的链接。名称默认为 `defaultLabel`，再回退到 `Remote device`。 |
| `revokeDevice` | 删除一个设备。它的令牌不再能换取 cookie，已有 cookie 在下一次请求时不再通过校验。 |

被拒绝的调用返回 `ok: false` 与 `error` 字符串，而不是抛出异常，因此弹窗可以就地显示原因。

### The pairing link

链接为 `<base>/?token=<device token>`。`base` 来自配置的 `publicUrl`；未设置时取 Web 服务器自身地址，若监听所有接口则使用本机第一个非内部 IPv4 地址。基于回环地址的链接只能在本机打开，`getState` 会以 `reach: local` 告知弹窗。另一网络上的手机需要该地址可达：tailnet、隧道，或与 `trustedHosts` 匹配的全接口绑定。

### Trust

令牌就是该设备的凭据：32 个随机字节，由 `client-connection` 以常量时间比较。请把链接当作密码：打开它的人就成为该设备。每个设备一个链接才能让撤销有意义；撤销一台手机不会登出其他设备或桌面会话。

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>实现细节 — 点击展开</summary>

### Design concept

服务负责名册，`client-connection` 负责校验。插件加载时先读取持久化记录，并在网关应答第一次调用之前把每个设备的令牌注册到 Connection 服务，因此上一次运行中配对的手机从第一个请求起就能通过认证。配对先通过凭据存储的串行写入路径写记录，成功后才在内存与 Connection 中发布设备；写入失败则名册保持不变。撤销先写入较小的名册，再注销令牌，因此记录消失后手机不可能继续拥有访问权。

### Source map

| 文件 | 内容 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`Config` 与先加载再提供的 `apply` |
| [`src/gateway.ts`](src/gateway.ts) | `RemoteAccessGateway`、凭据记录、可达性判断 |
| [`src/types.ts`](src/types.ts) | 与输入栏操作共享的协议类型 |
| [`tests/gateway.spec.ts`](tests/gateway.spec.ts) | 名册读取、配对、撤销、可达性 |

### Storage

一个位于 `remote-access/devices` 的 grant 记录保存 `{ version, devices[] }`，每个条目包含 `id`、`label`、`createdAt` 与设备 `secret`。若记录的 kind、版本、列表或条目无效，插件加载会直接失败，而不是静默丢弃设备。

</details>

<a id="further-exploration"></a>
## Further Exploration

- [client-connection](../../client/connection/README.md) - 本名册为其提供设备的浏览器 cookie、Host/Origin 防护与 `Secure` 模式。
- [web-app](../../bundle/web-app/README.md) - 挂载该服务与输入栏操作的 bundle。

<a id="model-experience"></a>
## Model Experience

None, as this remote service registers no prompt, tool, or schema.

#### KV Cache effect

模型请求不会携带名册或设备令牌，因此配对与撤销都无法改变提示前缀或其缓存。

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **设备令牌没有过期时间** - 已配对设备会保留凭据直到被撤销；浏览器 cookie 按 `cookieMaxAgeDays` 过期，但下一次链接换取会重新签发。
- **撤销只在进程内生效** - 运行中的服务器会立即丢弃令牌；另一个进程（如命令行）读取同一记录时，要等插件重新加载才会看到。
- **没有限流或审计** - 令牌是 32 个随机字节，猜测不可行，但失败尝试没有计数，连接也没有记录。
- **配对需要可达地址** - 回环 `baseUrl` 生成的链接只有本机能够打开。

<a id="dev-note"></a>
### Dev Note

输入栏操作在挂载时读取 `getState`，弹窗打开期间也会读取。至少配对一个设备时触发器显示圆点，每次变更后都会重新加载名册，使两个打开的表面保持一致。
