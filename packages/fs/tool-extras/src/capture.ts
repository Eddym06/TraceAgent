/**
 * Captured command execution through `ctx.subprocess`, shared by the tools of this package.
 * @module @eddym06/traceagent-tool-extras/capture
 */

import type { Context } from '@eddym06/cordis'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessSpawnSpec } from '@eddym06/traceagent-subprocess'

const STDOUT_MAX_BYTES = 8_000_000
const STDERR_MAX_BYTES = 64_000

/** Result of a captured command. */
export interface Captured {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** The executable could not be started (not installed or not on PATH). */
  readonly missing: boolean
}

/**
 * Run `argv` to completion and collect its output.
 * @param ctx - plugin context carrying `ctx.subprocess`.
 * @param exec - the call whose cancellation also stops the command.
 * @param argv - executable followed by its arguments.
 * @param timeoutMs - time after which the command is aborted.
 * @param cwd - working directory; defaults to the harness process directory.
 * @returns the exit code and output, or `missing` when the executable cannot start.
 */
export async function capture(ctx: Context, exec: ToolExecution, argv: string[], timeoutMs: number, cwd?: string): Promise<Captured> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  const onAbort = (): void => { controller.abort() }
  exec.signal.addEventListener('abort', onAbort, { once: true })
  try {
    const spec: SubprocessSpawnSpec = {
      argv,
      cwd: cwd ?? process.cwd(),
      stdio: { stdin: 'ignore', stdout: { maxBytes: STDOUT_MAX_BYTES }, stderr: { maxBytes: STDERR_MAX_BYTES } },
      graceMs: 2000,
      ...hostBinaryContainment(),
      signal: controller.signal,
    }
    const handle = ctx.subprocess.spawn(spec)
    const outcome = await handle.done
    return {
      exitCode: outcome.exitCode,
      stdout: handle.collected.stdout?.readFrom(0).text ?? '',
      stderr: handle.collected.stderr?.readFrom(0).text ?? '',
      missing: false,
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    if (/ENOENT|not found|not an executable|cannot find|could not be (found|resolved)|spawn/i.test(message) && !exec.signal.aborted) {
      return { exitCode: null, stdout: '', stderr: message, missing: true }
    }
    throw error
  } finally {
    clearTimeout(timer)
    exec.signal.removeEventListener('abort', onAbort)
  }
}
