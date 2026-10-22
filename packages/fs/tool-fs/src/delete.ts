/**
 * Model-facing single-file removal. It obtains an optional version guard from the single
 * `fs/edit-intent` slot, calls `ctx.fs.remove`, then records the target as absent; no policy
 * means an unconditional removal. Directories, symbolic links, and special files are refused by
 * the provider, never followed or recursed into.
 * @module @eddym06/traceagent-tool-fs/src/delete
 */

import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { GenericCallView } from '@eddym06/traceagent-tools'
import { FsError } from '@eddym06/traceagent-fs'
import { remediateFsError } from './error.ts'
import { describeMutations, runMutation, validatesMutations } from './mutation.ts'
import { sessionResolveOptions } from './session-cwd.ts'
import type { FsSandboxController } from './sandbox.ts'

/**
 * The `delete` tool's validated arguments: the base parameter plus the two
 * escalation fields, advertised only under a confining `ctx.fs`.
 */
interface DeleteToolArgs {
  file_path: string
  sandbox_permissions?: string
  justification?: string
}

/**
 * Validate value constraints the schema DSL can't express: a non-blank `file_path`.
 * @param args - the schema-validated raw tool arguments.
 * @returns the camelCased input.
 */
export function parseDeleteArgs(args: { file_path: string }): { filePath: string } {
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  return { filePath: args.file_path }
}

/**
 * Format a removal as one model-facing text block body.
 * @param displayPath - the backend-resolved path rendered in the envelope's `<path>` element.
 * @returns the model-facing confirmation envelope.
 */
export function formatDeleteOutput(displayPath: string): string {
  return `<path>${displayPath}</path>
<type>file</type>
<content>
Deleted file
</content>`
}

/**
 * Register the `delete` tool and its scope-aware system-prompt guidance.
 * @param ctx - the plugin context; registrations are effects scoped to it, and execution uses its `fs` service.
 * @param sandbox - the shared sandbox-escalation API (advertisement, mode stamping, denial mapping).
 */
export function applyDeleteTool(ctx: Context, sandbox: FsSandboxController): void {
  ctx.systemPrompt.section({
    name: 'tool:delete',
    order: ctx.systemPrompt.getSectionOrder('TOOL_DELETE'),
    text: ({ scope }) => ctx.tools.get('delete', scope) === undefined
      ? ''
      : 'Use the delete tool to remove one whole file instead of a shell command such as rm. It never deletes directories or symbolic links. Read the file first (the default fs-observation-policy requires it), unless you just created or edited it in this session.'
        + (validatesMutations(ctx) ? ` This deployment checks ${describeMutations(ctx)} after every deletion and restores the file when a check fails, so a deletion that reports success has already passed them; do not re-run those checks by hand after deleting.` : ''),
  })

  ctx.tools.register(defineTool({
    name: 'delete',
    description: 'Delete one existing file. Directories and symbolic links are refused.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path of the file to delete, resolved by the filesystem backend.' },
      ...sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {},
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatDeleteOutput(value.path) }],
    },
    async execute(args: DeleteToolArgs, exec) {
      const input = parseDeleteArgs(args)
      // Resolve the per-call sandbox policy BEFORE anything executes; an
      // escalating call throws its distinct text on any non-grant.
      const sandboxPolicy = await sandbox.resolvePolicy('delete', args, exec)
      const resolveOptions = await sessionResolveOptions(ctx, exec, input.filePath, sandboxPolicy?.workspaceRoot)
      // A symbolic link is refused as itself: resolving it would delete the file it
      // points at, which is not what a request to delete the link path means.
      const entry = await ctx.fs.lstat(input.filePath, resolveOptions.cwd === undefined ? {} : { cwd: resolveOptions.cwd }, exec.signal)
      if (entry?.type === 'symlink') {
        throw new FsError(
          `cannot delete "${input.filePath}": it is a symbolic link; delete the file it points to by its own path`,
          'FS_NOT_REGULAR_FILE',
        )
      }
      const target = await ctx.fs.resolve(input.filePath, resolveOptions)
      await runMutation(ctx, exec, target, async () => {
        try {
          // Single-slot decision: the policy plugin returns { version: vObserved } or
          // throws FS_NOT_OBSERVED / FS_NOT_FOUND; the bare default is undefined
          // (unconditional removal).
          const guard = await ctx.waterfall('fs/edit-intent', target, exec, () => undefined)
          await ctx.fs.remove(target, guard, exec.signal, sandboxPolicy)
        } catch (error: unknown) {
          throw remediateFsError(sandbox.mapError(error, sandboxPolicy), target.displayPath)
        }
        return { value: undefined }
      }, sandboxPolicy)
      ctx.emit('fs/observed', target, { kind: 'absent' }, exec)
      return { path: target.displayPath }
    },
    // Pure display: a generic card with the `delete` category and a follow-along location.
    presentCall(args): GenericCallView {
      return {
        card: 'generic',
        title: `Delete ${args.file_path}`,
        kind: 'delete',
        locations: [{ path: args.file_path }],
      }
    },
  }))
}
