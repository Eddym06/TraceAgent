---
description: "Remote 服务：把手机或另一个浏览器与本次安装配对，每台设备一个令牌、持久化名单与撤销，位于远程控制编辑器动作之后。"
kind: "package-reference"
---

# @eddym06/traceagent-host-remote-access

[English](README.md) | 中文

## 概述

`remoteAccess` Remote 是本次安装用于手机控制的设备名单。配对会创建一台带自己随机令牌的设备，并返回携带该令牌的根 URL；在手机上打开该 URL 会把令牌换成绑定那台设备的浏览器 cookie。撤销设备会删除其记录并注销其令牌，因此那台手机的下一次请求被拒绝，而其他设备照常工作。名单持久化在凭据存储中，所以已配对的手机在重启后仍有效。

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

在提供 Web 客户端且带 Web 服务器的 profile 中挂载 `@eddym06/traceagent-host-remote-access`；`web-app` bundle 已经这样做了。客户端在 `remoteAccess` 命名空间下调用三个 Remote 方法：

| 方法 | 作用 |
|---|---|
| `getState` | 返回配对链接将使用的地址、该地址是否只能从本机访问，以及每一台已配对设备。 |
| `pairDevice` | 创建一台带自己令牌的设备，并返回要在其上打开的链接。名称默认取 `defaultLabel`，再退到 `Remote device`。 |
| `revokeDevice` | 移除一台设备。它的令牌不再能交换，其已有的 cookie 在下一次请求时不再通过校验。 |

被拒绝的调用返回 `ok: false` 并带一个 `error` 字符串而非抛出，因此弹层可以就地显示原因。

### 配对链接

链接是 `<base>/?token=<设备令牌>`。当请求指明了来源时，`base` 就是调用方正在浏览的 origin，因此在隧道或 tailnet 上打开的桌面会把同一地址交给手机；否则它依次取 `publicUrl` 配置和 Web 服务器自身地址，服务器监听所有接口时使用本机第一个非内部 IPv4 地址。配置了 `publicUrl`（用 `--public-url` 设置）时优先于回环 origin：在 `127.0.0.1` 上打开桌面仍然打印出手机可打开的链接。基于回环地址的链接只在本机可用，`getState` 会把这种情况报告为 `reach: local`，弹层据此说明。位于另一个网络的手机需要能访问到服务器：隧道、tailnet，或监听所有接口并配上相应的 `trustedHosts` 授权。

### 信任

令牌就是设备的凭据，32 个随机字节，由 `client-connection` 以常量时间比较。请把链接当作密码：任何打开它的人都成为那台设备。每台设备一个链接才让撤销有意义；撤销一台手机从不把其他手机或桌面会话登出。

### 让另一网络的手机连上

Cloudflare quick tunnel 不需要账号或登录：

```sh
cloudflared tunnel --url http://127.0.0.1:3081
traceagent web --no-open --trusted-host <打印出来的 trycloudflare 主机名>
```

在桌面用启动令牌打开打印出的隧道 URL，然后从编辑器里配对手机。配对链接与二维码使用你正在浏览的 origin，因此它们指向隧道而不是 `127.0.0.1`，且因为隧道终止 HTTPS，会话 cookie 会标记为 `Secure`。隧道主机名是临时的：重启 `cloudflared` 会改变它，而已配对的设备仍然可用，因为它们的令牌是存下来的，并非由主机名推导。隧道是公开的；设备令牌是唯一凭据，所以不再使用的设备请及时撤销。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内幕 —— 点击展开</summary>

### 设计思路

服务是名单；`client-connection` 是校验方。插件加载时先读取持久化记录，并在网关回应第一次调用之前把每台设备的令牌注册到 Connection 服务，因此上一次运行配对过的手机从第一次请求起就能通过认证。配对先经凭据存储的串行写入路径写入记录，之后才在内存和 Connection 中发布该设备；写入失败则名单保持不变。撤销先写较小的名单，再注销令牌，因此只要命名该设备的记录已消失，手机就不会继续拥有访问权。

### 源码导览

| 文件 | 内容 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`Config` 与先加载后提供的 `apply` |
| [`src/gateway.ts`](src/gateway.ts) | `RemoteAccessGateway`、凭据记录、可达性 |
| [`src/types.ts`](src/types.ts) | 与编辑器动作共享的线上类型 |
| [`tests/gateway.spec.ts`](tests/gateway.spec.ts) | 名单读取、配对、撤销、可达性 |

### 存储

`remote-access/devices` 处的一条授权记录保存 `{ version, devices[] }`，每个条目保留 `id`、`label`、`createdAt` 与设备 `secret`。读到另一种 kind、另一个版本、缺少列表或含无效条目的记录时，插件加载会明确失败，而不是静默丢弃设备。

</details>

<a id="further-exploration"></a>
## 进一步探索

- [client-connection](../../client/connection/README.md) - 本名单喂给的浏览器 cookie、Host/Origin 围栏与 `Secure` 模式。
- [web-app](../../bundle/web-app/README.md) - 挂载本服务与编辑器动作的 bundle。

<a id="model-experience"></a>
## 模型体验

无：本 remote 服务不注册提示、工具或 schema。

#### KV Cache 影响

没有任何模型请求携带名单或设备令牌，因此配对与撤销不会改变提示前缀或其缓存。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **设备令牌没有过期** - 已配对的设备在被撤销前一直保留凭据；浏览器 cookie 在 `cookieMaxAgeDays` 后过期，但下一次链接交换会重新签发一个。
- **撤销是进程内的** - 运行中的服务器会立即丢弃该令牌；读取同一记录的其他进程（例如另一个进程里的 CLI）在被重载前不会重新读取。
- **没有速率限制或审计线索** - 令牌是 32 个随机字节，猜中不可行，但失败的尝试不被计数，连接也不被记录。
- **配对需要可达地址** - 回环的 `baseUrl` 生成的链接只有本机可以打开。

<a id="dev-note"></a>
### 开发备注

编辑器动作在挂载时以及弹层打开期间读取 `getState`。至少配对了一台设备时触发器显示圆点，每次变更都会重新加载名单，使两个已打开的界面保持一致。
