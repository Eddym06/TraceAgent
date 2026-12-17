---
description: "面向需要在不运行 git 的情况下展示已计算出的文件变更的维护者，说明进程内的有界 unified diff。"
kind: "package-library"
---

# ta-util-unified-patch

[English](README.md) | 中文

## 概述

零依赖的 unified diff 写入器，在同一进程内计算。`unifiedPatch` 比较一个文件的两个版本，输出 Files 面板已能分类与着色的 `diff --git` 形式，不需要第二个进程，也不需要临时文件。`boundedPatch` 在同一个行数预算下输出多个文件，因此工具预览可以向模型展示一次编辑会改动什么，而不会产生无界的结果。两者遇到超出上限的输入都会拒绝，而不是猜测。

## 目录

- [使用本包](#use-this-package)
- [API](#api)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

它是**库，不是服务也不是插件**：无 `ctx`、不注册任何东西、不持有状态。

不发布运行时不变量伴生入口；这个纯工具不拥有事件流或可变运行时数据，补丁文本与上限由单元测试验证。

传入你已持有的前后文本。不存在或已不存在的文件在对应一侧传 `undefined`，头部会为它写 `/dev/null`。

-----

<a id="api"></a>
## API

```ts
import { boundedPatch, unifiedPatch } from '@eddym06/traceagent-util-unified-patch'
```

| 导出 | 职责 |
|---|---|
| `unifiedPatch(path, before, after, context?)` | 单个文件的 unified 补丁，每处变更周围保留 `context` 行未变内容（默认 3）；无变化时回答 `''`，任一侧超出上限时回答 `undefined`。 |
| `boundedPatch(files, maxLines?, context?)` | 按调用方顺序输出多个文件的补丁，截断为 `maxLines` 个完整行（默认 200），随后是一行统计被省略的行数，以及每个过大而无法比较的文件各一行。 |
| `MAX_PATCH_LINES`、`MAX_PATCH_CELLS` | 上限：单侧最多的行数，以及行对齐最多可填充的单元数。 |
| `DEFAULT_CONTEXT`、`DEFAULT_PREVIEW_LINES` | 默认上下文行数与默认预览预算。 |

<a id="model-experience"></a>
## 模型体验

间接影响，通过 `ta-tool-multi-file-edit` 与 `ta-tool-ast-grep`——它们在预览调用的结果末尾附上 `boundedPatch` 生成的 diff。

#### KV Cache 影响

自身没有。携带该 diff 的工具对该结果的缓存行为负责。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **只做行级 diff**——对齐按整行比较，因此长行内的一处改动会把整行打印两次；没有词级或行内视图。
- **只处理文本**——调用方在调用前自行解码字节；二进制文件按其解码后的文本输出。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

该写入器从 `ta-api-workspace-git` 迁到这里；`ta-api-workspace-git` 仍用 `unifiedPatch` 为 Session 变更来源服务，这样编辑工具无需依赖 API 包即可共用它。

</details>
