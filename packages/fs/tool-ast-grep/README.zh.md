---
description: "使用官方 ast-grep CLI 对源代码执行结构化搜索，并提供有界输出与受管子进程取消。"
kind: "package-reference"
---

# @eddym06/traceagent-tool-ast-grep

[English](README.md) | 中文

## 概述

本包注册只读工具 `ast_search`。它把 AST 模式与语言语法传给官方 `@ast-grep/cli`，通过 `ctx.subprocess` 执行，并返回有界、工作区相对、带 metavariable 绑定的匹配。结构化匹配能够区分语法、注释、字符串和无关文本。

每个路径都会在启动二进制前经 `ctx.fs` 解析、包含关系检查与存在性检查，因此搜索无法离开工作区，也不会静默跳过缺失目标。ast-grep 的 JSON 流使用从零开始的行列坐标，工具对外统一转换为从 1 开始的位置。

base bundle 会挂载该工具，包内包含平台专用的 ast-grep 可执行文件，不需要系统安装。`ast_search` 不修改文件；`multi_file_edit` 仍是事务性字面编辑器，AST 重写会在预览、验证与回滚接通后再加入。

## 目录

- [参数](#参数)
- [配置](#配置)
- [执行世界与包含关系](#执行世界与包含关系)
- [开发备注](#dev-note)

-----

<a id="参数"></a>
## 参数

- `pattern`：ast-grep 模式，例如 `fetch($URL)`，可带 metavariable。
- `lang`：解析语法，例如 `ts`、`javascript`、`python` 或 `rust`。
- `paths`：一个或多个工作区相对文件或目录；每个都必须存在且位于工作区内。

## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `maxMatches` | `200` | 保留的匹配数量，超出后给出省略标记 |
| `maxOutputBytes` | `4000000` | 工具解析的 ast-grep stdout 上限；更大的流会使调用失败 |
| `timeoutMs` | `60000` | 工具调用的协作式超时预算 |
| `graceMs` | `2000` | 交给 subprocess seam 的终止升级宽限期 |

-----

<a id="执行世界与包含关系"></a>
## 执行世界与包含关系

工作区之外的路径、缺失的路径，或宿主无法读取其执行世界的文件系统（远程沙箱）都会在任何进程启动前失败。Windows 上该工具选择 seam 的直接 containment，因为平台原生 wrapper 可能在结果被观察前关闭 Job runner IPC；其他子进程仍使用 Windows Job。工具声明 timeout，使常规工具超时策略可以停止停滞的搜索，输出有上限，过大的结果会明确失败而不是以截断形式进入上下文。

-----

<a id="dev-note"></a>
## 开发备注

- `src/render.ts` 解析 ast-grep 的 JSON 流，并把其从零开始的行列位置转换为其他工具统一使用的从 1 开始的值。
- `src/index.ts` 在二进制启动前通过 `ctx.fs` 校验每个路径，因此包含关系失败不会到达进程 seam。
- `tests/tool.spec.ts` 覆盖纯解析器以及针对真实工作区注册的工具。

