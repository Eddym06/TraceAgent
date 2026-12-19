/**
 * The workspace root that bounds one edit call.
 * @module @eddym06/traceagent-tool-multi-file-edit/src/workspace
 */

import type { Context } from '@eddym06/cordis'
import type { FsTarget } from '@eddym06/traceagent-fs'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'

/* jscpd:ignore-start -- ta-tool-ast-grep keeps the same workspace bound; the two tools ship independently and share no package. */
/**
 * The workspace root that bounds one call: the session's own cwd when it has one,
 * otherwise the filesystem provider's default workspace. A session running in an
 * isolated branch view is bounded by that view's directory, so a relative path
 * resolves where the session actually writes and the sandbox policy sees one root.
 * No `process.cwd()` guess is involved, so containment always follows the mounted provider.
 * @param ctx - the plugin context carrying `ctx.fs`.
 * @param exec - the tool-execution context supplying the session and cancellation.
 * @returns the canonical workspace root target.
 */
export async function workspaceTarget(ctx: Context, exec: ToolExecution): Promise<FsTarget> {
  const sessionCwd = exec.agent?.session.header.cwd
  const sessionId = exec.agent?.session.id
  const isolated = sessionId === undefined
    ? undefined
    : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, sessionCwd)
  return await ctx.fs.resolve(
    isolated ?? (sessionCwd === undefined || sessionCwd.length === 0 ? '.' : sessionCwd),
    { signal: exec.signal },
  )
}
/* jscpd:ignore-end */

/**
 * Name a file the way a patch header does: relative to the workspace root when it sits
 * inside it, so the header reads `a/src/x.ts` rather than repeating an absolute path.
 * @param displayPath - the file's display path.
 * @param rootDisplayPath - the workspace root's display path.
 * @returns the root-relative path with forward slashes, or the display path when it lies elsewhere.
 */
export function patchPath(displayPath: string, rootDisplayPath: string): string {
  const path = displayPath.replaceAll('\\', '/')
  const root = rootDisplayPath.replaceAll('\\', '/').replace(/\/$/, '')
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
}
