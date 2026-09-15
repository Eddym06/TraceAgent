---
description: "面向多文件 Agent 操作的原生恢复 guard：有界文件快照与非破坏性的 Git 工作区观察。"
kind: "package-reference"
---

# @deepseek-ai/dsh-execution-safety

[English](README.md) | 中文

## 摘要

该包在 base bundle 中挂载 `ctx.executionSafety`。它为多文件工具提供内存事务：原子恢复普通文件、删除快照后新建的文件、拒绝配置工作区之外的路径，并释放已提交的事务而不回滚。Git checkpoint 是通过 `ctx.subprocess` 获取的只读观察；它们绝不会 reset、stash、commit 或覆盖用户修改。

## 使用

base bundle 会自动挂载该服务。多文件消费者在应用修改前捕获其目标：

```ts
const transaction = await ctx.executionSafety.begin(paths)
try {
  await applyChanges()
  transaction.commit()
} catch (error) {
  await transaction.rollback()
  throw error
}
```

在复杂操作之前，使用 `checkpoint()` 或 `observeGit()` 捕获状态与二进制安全 diff。执行世界中必须有 Git 可用；不含 Git 仓库的目录返回 `available: false`。

## 所有权与限制

事务只拥有 `begin()` 时列出的文件。它不跟随符号链接，只接受普通文件或缺失目标，也不递归快照目录。服务把进程创建委托给 `ctx.subprocess`，因此环境清理、输出限制、取消、进程隔离和 teardown 仍由 subprocess seam 拥有。

该服务是恢复原语，不是权限策略。文件系统沙箱与审批服务仍负责授权变更。
