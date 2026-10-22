/**
 * Ambient actor for one filesystem mutation chain. A tool-execution wrapper
 * installs it once around the tool body, so a backend can attribute a mutation
 * without every tool forwarding an extra argument through the filesystem seam.
 * @module @eddym06/traceagent-fs/mutation-scope
 */

import { AsyncLocalStorage } from 'node:async_hooks'

const mutationActors = new AsyncLocalStorage<object | undefined>()
const suppressedMutations = new AsyncLocalStorage<boolean>()

/**
 * Run work with one opaque actor visible to every filesystem backend it
 * reaches. Nested calls inherit the nearest actor.
 * @param actor - opaque tool-execution context, or `undefined` to clear it.
 * @param work - the synchronous or asynchronous work that may mutate files.
 * @returns whatever `work` returns.
 */
export function runWithFsMutationActor<T>(actor: object | undefined, work: () => T): T {
  return mutationActors.run(actor, work)
}

/**
 * The actor installed by {@link runWithFsMutationActor} on the current async
 * chain.
 * @returns the opaque actor, or `undefined` outside a tool execution.
 */
export function currentFsMutationActor(): object | undefined {
  return mutationActors.getStore()
}

/**
 * Run work whose mutations must not be captured as user edits. Restoring a
 * journaled turn writes files that no turn owns, so a capture listener that
 * honoured them would journal its own undo and report the turn as partial.
 * @param work - the synchronous or asynchronous work that may mutate files.
 * @returns whatever `work` returns.
 */
export function runWithSuppressedFsMutations<T>(work: () => T): T {
  return suppressedMutations.run(true, work)
}

/**
 * Whether the current async chain restores journaled state instead of editing it.
 * @returns true inside {@link runWithSuppressedFsMutations}.
 */
export function fsMutationsSuppressed(): boolean {
  return suppressedMutations.getStore() === true
}
