/**
 * Derive the working directory a filesystem tool resolves relative paths against: the calling
 * agent's per-session workspace (`exec.agent.session.header.cwd`), so each session's
 * `read`/`write`/`edit` act on its workspace, not the server's launch directory.
 * Non-agent calls return `undefined`, leaving the fallback in the provider rather than reading
 * `process.cwd()` at the tool boundary.
 * @module @eddym06/traceagent-tool-fs/session-cwd
 */

import type { Context } from '@eddym06/cordis'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { canonicalPath } from '@eddym06/traceagent-sandbox'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'

const PARENT_PATH_SEGMENT = /(?:^|[\\/])\.\.(?:[\\/]|$)/

/**
 * The session workspace cwd for this call, or `undefined` when none applies.
 * @param exec - the tool-execution context; only its optional `agent` is read.
 * @param requestedPath - the path the provider will resolve; parent traversal
 *   makes a symlinked cwd's filesystem identity observable.
 * @returns the calling agent's session cwd, or undefined for a non-agent caller (the backend then applies its own default).
 * @param ctx - plugin context the call runs in.
 */
export async function sessionCwd(ctx: Context, exec: ToolExecution, requestedPath: string): Promise<string | undefined> {
  const cwd = exec.agent?.session.header.cwd
  const sessionId = exec.agent?.session.id
  const logicalRoot = cwd === undefined || (!PARENT_PATH_SEGMENT.test(cwd) && !PARENT_PATH_SEGMENT.test(requestedPath))
    ? cwd
    : canonicalPath(cwd)
  const isolated = sessionId === undefined
    ? undefined
    : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, logicalRoot)
  return isolated ?? logicalRoot
}

/**
 * Resolution options shared by all model-facing filesystem tools.
 * @param exec - the tool-execution context supplying session cwd and cancellation.
 * @param requestedPath - the path the provider will resolve.
 * @param policyWorkspaceRoot - resolved per-call root, when a mutation carries sandbox policy.
 * @returns provider resolution options for the current tool call.
 * @param ctx - plugin context the call runs in.
 */
export function sessionResolveOptions(
  ctx: Context,
  exec: ToolExecution,
  requestedPath: string,
  policyWorkspaceRoot?: string,
): Promise<{ cwd?: string; signal?: AbortSignal }> {
  return sessionCwd(ctx, exec, requestedPath).then((sessionCwd) => {
    const cwd = policyWorkspaceRoot ?? sessionCwd
    return {
      ...cwd !== undefined ? { cwd } : {},
      signal: exec.signal,
    }
  })
}
