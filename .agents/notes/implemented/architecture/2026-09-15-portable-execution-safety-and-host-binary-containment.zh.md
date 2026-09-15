# Agent Note: Portable execution safety and host-binary containment

Status: implemented

[English](2026-09-15-portable-execution-safety-and-host-binary-containment.md) | 中文

## Problem

两个缺口让多文件操作既不安全也不可用。

首先，`ctx.executionSafety` 使用 Node 自身的文件系统 API 采集快照。这仅对本地后端正确：远程或沙箱文件系统提供方位于不同的执行世界，因此在 harness 宿主上采集的快照可能描述的是与被编辑文件不同的对象，而恢复操作可能写到错误的世界，或直接失败。该服务也没有定义重复 `commit()`、`commit()` 之后 `rollback()`、并发回滚或部分恢复失败时的行为，并且对采集量没有任何上限。

其次，在 Windows 上每个宿主原生命令都会失败。`ast-grep`、打包的 `ripgrep` 和 `git` 都会以 `subprocess-local: Windows Job runner exited with exit code 0 before proving its managed range empty` 中止，即使命令已正常退出。直接探测把原因定位在结果投递，而不是执行：

```text
default  (managed) -> FAILED: Windows Job runner exited with exit code 0 before proving its managed range empty
fallback          -> exit=0 out="git version 2.50.0.windows.1"
```

## Decision

`ctx.executionSafety` 在文件系统 seam 之上拥有事务，而宿主原生命令在 Windows 上选择提供方的直接 containment。

**事务通过 `ctx.fs` 运行。** `begin(targets)` 接收已解析的 `FsTarget`，通过 `ctx.fs.stat`/`ctx.fs.readBytes` 读取每个目标，并通过 `ctx.fs.writeBytes`/`ctx.fs.remove` 恢复。因此事务始终读写与改动相同的执行世界，服务自身也不需要做路径解析。调用方负责解析与包含关系检查；服务负责恢复保真度。

**seam 新增了两个变更操作。** `FileSystem.writeBytes(target, content, expected?, signal?, sandboxPolicy?)` 以原子方式写入原始字节，其守卫语义与 `writeText` 相同，返回 `FsBytesWriteOutcome` 且不携带文本 diff 基准，因为载荷不是解码后的文本。`FileSystem.remove(target, expected?, signal?, sandboxPolicy?)` 删除单个普通文件，并拒绝符号链接、目录或任何其他非普通条目，因此删除操作绝不会沿着链接进入其目标。`fs-local`、`fs-sandbox` 与 `fs-e2b` 都实现了这两者；`fs-sandbox` 用与 `writeText` 相同的按调用策略对其加围栏。

**事务状态是显式的。** 事务处于 `active`、`committed`、`rolled_back` 或 `rollback_failed` 之一。`commit()` 仅在真正执行提交的那次调用返回 `true`，因此第二次提交是可被调用方察觉的空操作。`rollback()` 会被记忆化，因此重复与并发调用共享同一次恢复；已提交的事务绝不会被回滚，并报告自身的终态。恢复是无条件的：版本守卫会破坏“覆盖失败操作所留下的内容”这一目的。逐文件失败会收集进 `RollbackOutcome.failures`，同时其余文件仍会被尝试。失败也会被记录日志，因为清理路径不得掩盖导致它的错误。

**采集是有界的。** `maxFiles`、`maxFileBytes` 与 `maxTotalBytes` 会在保留任何快照之前拒绝过大的事务，非普通文件目标会被拒绝。`abandonedAfterMs` 报告超期仍未关闭的事务，而不是强制关闭它，因为回滚另一个调用方仍在进行中的操作比报告它更糟。插件释放时仍会在文件系统提供方还在挂载状态下恢复每个未完成的事务。

**宿主原生二进制在 Windows 上选择直接 containment。** subprocess seam 中的 `hostBinaryContainment()` 在 Windows 上返回 `{ containment: 'fallback' }`，其他平台不返回任何字段。`spawn` 会直接尊重显式的 `containment: 'fallback'`，而提供方仍会发出其较弱 containment 的警告，使部署能够看到某个命令脱离了平台 runner。该 helper 被 `ast_search`、`tool-fs-search` 的 ripgrep 调用以及 `execution-safety` 的 Git 调用使用——这些都是 harness 自行构建 argv 的命令，绝不是调用方提供的 shell 文本。

**`multi_file_edit` 明确声明其结果。** 它在开启任何事务之前通过 `ctx.fs` 解析并检查每个路径的包含关系，返回 `{ mode, atomic, changedFiles, files: [{ path, matches, lineDelta }] }`，并在回滚失败时把它与原始编辑失败一并放入抛出的错误中，而不是隐藏它。在 `preview` 模式下它记录编辑前的观测版本，因为那正是文件最终所处的版本。

## Alternatives considered

**让服务继续使用 Node 的文件系统 API，并记录为仅本地可用。** 已否决：seam 的存在意义就是让提供方替换能带动整个产品，而一个静默保护了与操作不同世界的安全服务比没有服务更糟。

**在文件系统 seam 中提供通用事务或重命名操作，而不是 `writeBytes`/`remove`。** 已否决：事务是带有策略（限制、状态、日志）的消费方关注点，由提供方拥有的事务 API 会迫使每个后端重新实现它。两个原语变更让 seam 保持精简，并让 `executionSafety` 拥有策略。

**自动回滚超过 `abandonedAfterMs` 的事务。** 已否决：拥有该操作的一方可能仍在运行，在其下方恢复会破坏正确的结果。报告是如实的；释放仍是强制边界。

**修复 Windows Job runner，而不是按命令选择 containment。** 原则上更可取，也仍是最终的正确方向。目前否决，因为该故障发生在原生结果投递中，三个互不相关的原生二进制都可复现，且仅凭父端的 TypeScript 无法诊断。按命令的选择很小、可回退，并在警告中可见；而重写 runner 需要原生层面的调试。

**让 `subprocess-local` 在 Windows 上默认回退。** 已否决：该包刻意不提供配置（“每项处置方式与限制都随 spec 传入”），而静默削弱每个进程——包括调用方提供的 shell 文本——的后代 containment 属于每个消费方的安全决策，而不是平台默认值。

**使用快照中的版本守卫来恢复。** 已否决：被回滚的操作按定义已经改动了文件，因此该守卫会拒绝调用方要求的正是这次恢复。

## Consequences

回滚现在会报告它无法恢复的内容，而不是丢弃这一事实；调用方可以区分“没有需要恢复的内容”“已恢复”和“恢复失败”。`multi_file_edit` 会让工作树要么完全变更、要么完全保持原样，并准确告知模型每个编辑触及了哪些文件、匹配了多少次。

代价是 Windows 上三个宿主原生命令的 containment 保证变弱：它们的后代不再由 Job 对象拥有，因此逃逸的进程不保证会被终止。该警告在服务生命周期内只发出一次，而 helper 刻意保持狭窄——argv 来自模型或用户的命令不得采用它。

文件系统 seam 增加了两个抽象方法，因此每个提供方与每个测试替身都必须实现它们；遗漏的新提供方会在编译期失败，而不是在运行期失败。

## Testing

`packages/guard/execution-safety/tests/execution-safety.spec.ts` 覆盖文本与二进制内容的恢复、快照之后新建文件的删除、已不存在的创建计为未变更、非普通目标在采集前被拒绝、文件与字节限制、去重、仅提交一次、提交后再回滚、共享的并发回滚，以及释放时的清理。`packages/fs/tool-multi-file-edit/tests/tool.spec.ts` 覆盖原子应用、后续失败时的回滚、preview 不改动文件、`replace_all` 计数、工作区包含关系、缺失与重复路径，以及纯参数 helper。`packages/fs/tool-ast-grep/tests/tool.spec.ts` 覆盖流解析（包括 ast-grep 发出的从零开始的坐标）、上限、渲染、工作区包含关系、缺失路径，以及在注释中包含相同文本时仍被忽略的真实搜索。

## Deferred

`write`、`edit` 和 `str_replace_editor` 仍在不开启事务的情况下变更，因此它们的保证弱于 `multi_file_edit`。编辑后验证流程（`commit()` 之前的 diagnostics、typecheck、tests）尚未构建。`ast_replace` 与 LSP 的 diagnostics/document symbol 操作尚未构建。Windows Job runner 的原生结果投递仍未修复。
