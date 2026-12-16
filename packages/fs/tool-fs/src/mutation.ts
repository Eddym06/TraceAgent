/**
 * The validated-mutation path shared by `write`, `edit`, `replace_lines`, and `delete`.
 *
 * Each tool changes exactly one file, so the recovery question is not a partial
 * multi-file failure but a change that turns out to break the workspace. This
 * module wires that: it runs the deployment's configured checks after the write
 * lands and before the change is accepted, and restores the file when a check
 * fails.
 *
 * Both capabilities are read with `ctx.get()` rather than declared in `inject`,
 * because each is genuinely optional: a deployment without them keeps the plain
 * unconditional provider call, and a composition that never mounted them must
 * still register these tools.
 *
 * Validation runs ONLY when a transaction is available to undo it. Without
 * `executionSafety` a failing check could only report a break the caller cannot
 * undo, which is worse than not checking: the file would stay broken and the
 * model would be told so. So the gate is "a check list AND a way to roll back",
 * and a deployment that has neither pays nothing at all.
 * @module @eddym06/traceagent-tool-fs/src/mutation
 */

import type { Context } from '@eddym06/cordis'
import type { FsTarget, FsWriteOutcome } from '@eddym06/traceagent-fs'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type { SandboxExecutionPolicy } from '@eddym06/traceagent-sandbox'
import type {} from '@eddym06/traceagent-execution-safety'
import type {} from '@eddym06/traceagent-edit-validation'
import { formatValidationFailure } from '@eddym06/traceagent-edit-validation'
import { remediateFsError } from './error.ts'
import type { FsSandboxController } from './sandbox.ts'

/** What one mutation produced, whatever the tool's own result value is. */
export interface MutationResult<T> {
  /** The tool's own outcome, produced by the guarded provider call. */
  readonly value: T
}

/**
 * Whether this deployment validates a mutation at all.
 *
 * True only when checks are configured AND a transaction can undo them. Kept
 * separate and exported so a caller can decide whether to open a transaction
 * before it has read anything.
 * @param ctx - the plugin context.
 * @returns whether a mutation runs the validated path.
 */
export function validatesMutations(ctx: Context): boolean {
  const safety = ctx.get('executionSafety')
  const validation = ctx.get('editValidation')
  return safety !== undefined && validation !== undefined && validation.commands.length > 0
}

/**
 * Name the configured checks so prompt text can tell the model what already ran.
 *
 * The prompt must describe this deployment's actual checks, not a generic
 * promise: a model told "the checks passed" needs to know which ones to judge
 * whether the change is really covered.
 * @param ctx - the plugin context.
 * @returns the configured check names, joined for prose.
 */
export function describeMutations(ctx: Context): string {
  const commands = ctx.get('editValidation')?.commands ?? []
  return commands.map(command => `\`${command.name}\``).join(', ')
}

/**
 * Run one single-file mutation, validating it when this deployment can undo the
 * result.
 *
 * With validation inactive the mutation runs exactly as before — one guarded
 * provider call, no snapshot, no extra read — so an unconfigured deployment
 * pays nothing.
 *
 * With validation active the sequence is: capture the target, run the mutation,
 * run the checks, then commit. A failing check or a failed mutation restores the
 * captured file and rethrows, so the caller never observes a published change
 * the checks rejected. The version recorded as observed is the one that survives
 * — the pre-mutation version only when the mutation was rolled back, which the
 * caller never sees because the rollback rethrows.
 *
 * @param ctx - the plugin context.
 * @param exec - the tool-execution context supplying cancellation.
 * @param target - the resolved target this mutation changes.
 * @param mutate - performs the guarded provider call and returns the tool's outcome.
 * @param sandboxPolicy - the policy the mutation is stamped with, reused for the rollback so a
 *   confining filesystem fences the restore like the write; omit on a filesystem that does not confine.
 * @returns the mutation's own result.
 * @throws Error when the mutation fails, the checks fail, or the rollback cannot restore the file.
 */
export async function runMutation<T>(
  ctx: Context,
  exec: { readonly signal: AbortSignal },
  target: FsTarget,
  mutate: () => Promise<MutationResult<T>>,
  sandboxPolicy?: SandboxExecutionPolicy,
): Promise<MutationResult<T>> {
  const safety = ctx.get('executionSafety')
  const validation = ctx.get('editValidation')
  if (safety === undefined || validation === undefined || validation.commands.length === 0) {
    return await mutate()
  }

  const transaction = await safety.begin([target], { signal: exec.signal, ...sandboxPolicy === undefined ? {} : { sandboxPolicy } })
  let value: T
  try {
    value = (await mutate()).value
    const outcome = await validation.verify(exec.signal)
    if (!outcome.ok) throw new Error(formatValidationFailure(outcome))
  } catch (error: unknown) {
    const outcome = await transaction.rollback()
    if (outcome.failures.length > 0) {
      const detail = outcome.failures.map(failure => `${failure.path}: ${failure.reason}`).join('; ')
      throw new Error(
        `${error instanceof Error ? error.message : String(error)} — and the rollback could not restore ${String(outcome.failures.length)} file(s): ${detail}`,
        { cause: error },
      )
    }
    throw error
  }
  transaction.commit()
  return { value }
}

/**
 * Run one tool's provider call through {@link runMutation}, give its failure the model-facing
 * remedy, and record the surviving version as observed.
 *
 * @param ctx - the plugin context.
 * @param exec - the tool execution, for cancellation and the observed event.
 * @param target - the resolved target this mutation changes.
 * @param sandbox - maps a sandbox denial to the shared marker.
 * @param sandboxPolicy - the policy the call is stamped with, if any.
 * @param mutate - performs the guarded provider call.
 * @returns the provider's outcome.
 */
export async function runObservedMutation<O extends { version: FsWriteOutcome['version'] }>(
  ctx: Context,
  exec: ToolExecution,
  target: FsTarget,
  sandbox: Pick<FsSandboxController, 'mapError'>,
  sandboxPolicy: SandboxExecutionPolicy | undefined,
  mutate: () => Promise<O>,
): Promise<O> {
  const mutated = await runMutation(ctx, exec, target, async () => {
    let value: O
    try {
      value = await mutate()
    } catch (error: unknown) {
      // A sandbox denial becomes the shared [sandbox: …] marker (the model
      // recognizes it from bash); guarded mutation failures receive their
      // stable model-facing diagnostic; anything else passes through.
      throw remediateFsError(sandbox.mapError(error, sandboxPolicy), target.displayPath)
    }
    return { value }
  }, sandboxPolicy)
  ctx.emit('fs/observed', target, { kind: 'present', version: mutated.value.version }, exec)
  return mutated.value
}
