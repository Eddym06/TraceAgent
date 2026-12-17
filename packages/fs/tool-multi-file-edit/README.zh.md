---
description: "带有明确目标、有限预览与 execution-safety 回滚的原子字面多文件编辑。"
kind: "package-reference"
---

# @eddym06/traceagent-tool-multi-file-edit

[English](README.md) | 中文

## 概述

`multi_file_edit` 会对多个明确指定的 UTF-8 文件执行一次精确字面替换。它在第一次写入前开启 `ctx.executionSafety` 事务，并使用带版本保护的 `ctx.fs.editText`；任一文件过期、缺失或匹配失败时，所有目标都会恢复。它不解释正则表达式，也不声称具有 AST 语义。

当符号身份很重要时先使用 `lsp`。当完整文件列表已知且确实需要重复文本修改时使用此工具。基于 AST/LSP 的重构会作为独立提供方加入。

## 目录

- [行为](#行为)
- [开发备注](#dev-note)

-----

<a id="行为"></a>
## 行为

- 最多 100 个明确文件条目。
- 重复路径会在任何写入前被拒绝。
- 每个 `old_string` 都必须非空且与 `new_string` 不同。
- `replace_all` 默认为 false，可替换每个文件中的全部字面匹配。
- `preview` 在事务内验证并执行完整操作，然后回滚并报告受影响路径，以及每个文件的 unified diff（上限 200 行），不修改文件。
- 成功结果只报告修改的路径与数量；完整回滚状态由事务持有。
- 文件系统沙箱与审批服务继续授权底层写入。

-----

<a id="dev-note"></a>
## 开发备注

- `execute()` 在第一次写入前开启 `ctx.executionSafety` 事务，并在任一文件过期、缺失或匹配失败时回滚所有目标。
- 每个路径都通过 `ctx.fs` 解析并检查包含关系，因此工作区之外的目标在事务开启前就会失败。
- `tests/tool.spec.ts` 覆盖原子应用、回滚、预览、匹配计数与包含关系拒绝。
