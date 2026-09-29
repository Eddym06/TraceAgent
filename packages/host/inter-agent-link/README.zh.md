---
description: "生成其他智能体平台加入所用的私有链接、在 Web 路由上接受其握手并报告成员名单的 Remote 服务，供 InterAgent 输入框操作与维护者使用。"
kind: "package-reference"
---

# @eddym06/traceagent-host-inter-agent-link

[English](README.md) | 中文

## 概述

`interAgentLink` Remote 是 InterAgent 链接中某个平台的一侧。一个平台开启链接并得到私有 URL，另一个平台粘贴它即可加入。主机在 `/interagent/join/<token>` 上响应加入请求，按加入顺序维护成员名单，最早的成员担任主导。平台处于空闲、托管或已加入三种状态之一。链接仅保存在内存中，服务器停止时即关闭。本包只承载身份与成员名单，尚不协调平台之间的编辑。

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

在提供 Web 客户端且带有 Web 服务器的配置中挂载 `@eddym06/traceagent-host-inter-agent-link`；`web-app` 捆绑包已经这样做。客户端在 `interAgentLink` 命名空间下调用四个 Remote 方法：

| 方法 | 作用 |
|---|---|
| `getState` | 返回阶段（`off`、`hosting`、`joined`）、托管时的邀请、它是否仅能从本机访问、本平台的角色与成员名单。已加入的平台会先从其主机刷新名单。 |
| `openLink` | 生成随机邀请令牌并开始接受加入。再次调用会返回同一链接。 |
| `closeLink` | 关闭邀请，或离开本平台已加入的链接。 |
| `joinLink` | 把本平台的身份提交给所粘贴链接中的邀请；主机返回成员名单。 |

失败的调用返回 `ok: false` 与 `error` 字符串而不是抛出异常，调用方可以在界面内联显示原因。

### 链接

链接形如 `<base>/interagent/join/<token>`。设置了 `publicUrl` 配置时，base 取自它；否则取自 Web 服务器自身的地址，服务器监听所有网卡时使用本机的第一个网络地址。构建在回环地址上的链接只能在本机使用，`getState` 会以 `reach: local` 报告这一点，界面据此提示。要连接其他设备，请用非回环地址启动服务器，或把 `publicUrl` 设为隧道或公网地址。

### 信任

路径中的令牌是唯一的凭据，以常量时间比较；对其他任何令牌以及未开启链接时，该路由都返回 404。持有链接的任何人都能加入，因此只把它分享给你要连接的平台。握手请求体上限为 8 KiB。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 设计理念

服务在内存中保存三项状态：邀请令牌、它托管的成员名单，以及它最后一次从所加入的主机读取的名单。主导者在读取时按加入顺序推导：加入序号最小者主导，因此没有选举消息。加入者由服务启动时创建的随机 id 标识，同一 id 重复加入不会有任何变化。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `InterAgentLinkGateway`：`interAgentLink` Remote 与 `/interagent/join` 路由 |
| [`src/types.ts`](src/types.ts) | 公开的载荷类型 |
| — | 不发布运行时不变量伴随包；状态只是一个令牌与两份简短的名单。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [InterAgent 接缝词汇](../../experimental/inter-agent/README.md)——本服务遵循的平台身份、名单与主导词汇。
- [HTTP 服务器子系统](../webserver/README.zh.md)——加入路由注册的位置。
- [InterAgent 输入框操作](../../client/ui-inter-agent/README.zh.md)——调用本服务的浏览器界面。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包是仅 Remote 的服务，不注册任何面向模型的内容。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **尚无共享编辑** — 链接只承载身份与成员名单；接缝词汇中的编辑候选、锁授权与文件镜像尚未实现。
- **仅内存** — 服务器停止后，链接、名单与平台 id 都会丢失。
- **没有主导者交接** — 托管平台离开后，已加入的平台保留最后一份名单，不会选出新的主导者。
- **可达性由运维负责** — 服务器不会开放端口或创建隧道。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者背景 — 点击展开</summary>

加入路由有意置于浏览器会话令牌之外：加入的平台只持有邀请。这也是邀请令牌又长又随机的原因。

</details>
