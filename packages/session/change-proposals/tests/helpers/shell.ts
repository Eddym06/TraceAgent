import type { Context } from '@eddym06/cordis'
import LocalBashExecutor from '@eddym06/traceagent-bash-local'
import PwshLocalExecutor from '@eddym06/traceagent-pwsh-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'

/** Mount the real shell of this system, so the specs start and stop real processes on Windows as well. */
export async function mountShell(ctx: Context): Promise<void> {
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(process.platform === 'win32' ? PwshLocalExecutor : LocalBashExecutor, { timeoutMs: 60_000 })
}
