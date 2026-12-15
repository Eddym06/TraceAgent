/**
 * A subagent provider for an agent that offers only a one-shot print command: each run spawns it with the
 * task, and its standard output is the answer.
 * @module @eddym06/traceagent-host-external-agents/print-provider
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@eddym06/cordis'
import { SessionId } from '@eddym06/traceagent-session'
import { NO_START_CAPABILITIES, resolveChildCwd, settleRunResult, subprocessRunHandle } from '@eddym06/traceagent-subagent'
import type { ResolvedSubagentStartRequest, SubagentProvider } from '@eddym06/traceagent-subagent'
import type {} from '@eddym06/traceagent-subprocess'

/** Most output kept from one run. */
const MAX_OUTPUT_BYTES = 200_000
/** Time a cancelled process gets before it is killed. */
const GRACE_MS = 3_000

/** How one print run is started. */
export interface PrintProviderSpec {
  readonly providerName: string
  /** Executable image; a script shim is refused, since the task text would pass through `cmd`. */
  readonly executable: string
  /** Flags placed before the task. */
  readonly args: readonly string[]
}

/**
 * Build the provider.
 * @param ctx - context carrying `ctx.subprocess`.
 * @param spec - program and fixed flags.
 * @returns a one-shot provider that inherits only the parent session's working directory.
 */
export function createPrintProvider(ctx: Context, spec: PrintProviderSpec): SubagentProvider {
  if (/\.(cmd|bat)$/i.test(spec.executable)) {
    throw new Error(`external-agents: ${spec.executable} is a script shim; a print agent needs its executable`)
  }
  return {
    name: spec.providerName,
    capabilities: NO_START_CAPABILITIES,
    inheritsParentContext: false,
    start(request: ResolvedSubagentStartRequest) {
      if (request.signal.aborted) throw new Error('subagent request was aborted before the agent started')
      const cwd = resolveChildCwd('external-agents', undefined, request.parent.session.header.cwd)
      const task = request.prompt.map(block => block.type === 'text' ? block.text : '').join('\n').trim()
      const controller = new AbortController()
      const onAbort = (): void => { controller.abort() }
      request.signal.addEventListener('abort', onAbort, { once: true })
      const child = ctx.subprocess.spawn({
        argv: [spec.executable, ...spec.args, '--print', task],
        cwd,
        stdio: { stdin: 'ignore', stdout: { maxBytes: MAX_OUTPUT_BYTES }, stderr: { maxBytes: 4_000 } },
        graceMs: GRACE_MS,
        signal: controller.signal,
      })
      const read = (stream: 'stdout' | 'stderr'): string => child.collected[stream]?.readFrom(0).text.trim() ?? ''
      const output = () => [{ type: 'text' as const, text: read('stdout') }]
      const result = settleRunResult({
        attempt: async () => {
          const outcome = await child.done
          if (outcome.exitCode !== 0) throw new Error(`exit code ${String(outcome.exitCode)}: ${read('stderr')}`)
          return { output: output(), stopReason: 'completed' }
        },
        collectOutput: output,
        collectDiagnostic: () => read('stderr'),
        cancelled: () => controller.signal.aborted,
        onError: (error) => { ctx.logger.warn(`external-agents "${spec.providerName}": ${error.message}`) },
        signal: request.signal,
        onAbort,
      })
      return Promise.resolve(subprocessRunHandle({
        id: SessionId(randomUUID()),
        result,
        signal: request.signal,
        onAbort,
        requestCancel: onAbort,
        teardown: async () => {
          child.terminate()
          await child.waitForExit()
        },
      }))
    },
  }
}
