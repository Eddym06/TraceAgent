/**
 * Shared path resolution and regular-file validation for model-facing read tools.
 * @module @eddym06/traceagent-tool-fs/src/read-target
 */

import { isAbsolute } from 'node:path'
import type { Context } from '@eddym06/cordis'
import { FsError } from '@eddym06/traceagent-fs'
import type { FsInfo, FsTarget } from '@eddym06/traceagent-fs'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-sandbox-policy'
import type {} from '@eddym06/traceagent-user-approval'
import { sessionCwd, sessionResolveOptions } from './session-cwd.ts'

/**
 * Ask the user before a model-facing read, listing or search reaches outside
 * the session's workspace under a confined sandbox mode. A no-op under
 * `danger-full-access`, without a sandbox-policy service, and for backends
 * whose targets are not local absolute paths.
 * @param ctx - the plugin context supplying the sandbox policy and approval services.
 * @param exec - the current tool execution, including agent, call id and cancellation.
 * @param toolName - the tool name recorded on the approval request.
 * @param path - the resolved local path about to be read.
 * @param directory - whether `path` is a directory root rather than one file.
 * @throws when the user rejects the request or no approval channel can answer it.
 */
export async function approveOutsideRead(
  ctx: Context,
  exec: ToolExecution,
  toolName: string,
  path: string,
  directory: boolean,
): Promise<void> {
  const policy = ctx.get('sandboxPolicy')
  if (policy === undefined || !isAbsolute(path)) return
  const workspaceRoot = await sessionCwd(ctx, exec, path)
  await policy.approveRead({
    ...exec.agent === undefined ? {} : { session: exec.agent.session },
    path,
    directory,
    ...workspaceRoot === undefined ? {} : { workspaceRoot },
    approval: {
      approver: ctx.get('approval'),
      agent: exec.agent,
      callId: exec.callId,
      toolName,
      signal: exec.signal,
    },
  })
}

/**
 * Resolve a model-supplied path, observe absence, and require a regular file.
 * @param ctx - the plugin context providing filesystem resolution and observation events.
 * @param exec - the current tool execution, including session cwd and cancellation.
 * @param requestedPath - the raw path supplied to the tool.
 * @param toolName - the calling tool, recorded if the read needs the user's approval.
 * @returns the resolved target and its single stat result.
 */
export async function resolveRegularReadTarget(
  ctx: Context,
  exec: ToolExecution,
  requestedPath: string,
  toolName: string,
): Promise<{ target: FsTarget; info: FsInfo }> {
  const target = await ctx.fs.resolve(requestedPath, await sessionResolveOptions(ctx, exec, requestedPath))
  await approveOutsideRead(ctx, exec, toolName, target.displayPath, false)
  const info = await ctx.fs.stat(target, exec.signal)
  if (info === undefined) {
    ctx.emit('fs/observed', target, { kind: 'absent' }, exec)
    throw new FsError(`cannot read "${target.displayPath}": not found`, 'FS_NOT_FOUND')
  }
  if (info.type !== 'file') {
    throw new FsError(`cannot read "${target.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
  }
  return { target, info }
}
