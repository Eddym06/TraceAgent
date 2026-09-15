/**
 * Post-edit validation: runs a deployment's configured checks so a mutating tool can
 * refuse a change that breaks the workspace and roll its transaction back instead of
 * publishing it.
 *
 * Commands are configuration, not code: a deployment lists the checks that are cheap
 * and meaningful for its tree, and an unconfigured deployment validates nothing. Each
 * command's exit code decides the outcome, and the first failure stops the run so a
 * broken compile does not also pay for the test suite. Process execution stays with
 * `ctx.subprocess`, so environment scrubbing, output bounds, cancellation, and teardown
 * remain owned by that seam.
 * @module @deepseek-ai/dsh-edit-validation
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { hostBinaryContainment } from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-subprocess'

/** One configured check. */
export interface ValidationCommand {
  /** Label reported in the failure message and the result's run list. */
  name: string
  /** Executable and arguments, never shell-interpreted. */
  argv: string[]
}

/** Plugin configuration for the edit-validation service. */
export interface Config {
  /** Working directory the commands run in; `.` resolves to the process working directory. */
  root?: string
  /** Checks run in order after a mutating operation; the first failure stops the run. Empty disables validation. */
  commands?: ValidationCommand[]
  /** Largest stdout or stderr bytes retained per command (default 65536). */
  maxOutputBytes?: number
  /** Terminate-escalation grace handed to the subprocess seam (default 2000). */
  graceMs?: number
}

/** Resolved configuration (schemastery has applied every default). */
type ResolvedConfig = Required<Config>

const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024
const DEFAULT_GRACE_MS = 2_000

/** One completed check. */
export interface ValidationRun {
  /** The configured label. */
  name: string
  /** Process exit code, or `null` when a signal ended the process. */
  exitCode: number | null
  /** Trimmed stdout and stderr, concatenated in that order. */
  output: string
}

/** The result of one validation pass. */
export interface ValidationOutcome {
  /** Whether every configured check succeeded; true when nothing is configured. */
  ok: boolean
  /** Checks that ran, in order; the last entry is the failure when `ok` is false. */
  runs: ValidationRun[]
}

/** Reject a configured bound the service cannot honor. */
function assertPositive(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`edit-validation: ${name} must be a positive safe integer`)
  }
}

/**
 * Render a failed pass as one model-facing line: the failing check, its exit code, and
 * its output. Pure, so a caller can compose the message without holding the service.
 * @param outcome - a failed outcome.
 * @returns the rendered message, or an empty string when the pass succeeded.
 */
export function formatValidationFailure(outcome: ValidationOutcome): string {
  const failure = outcome.runs.at(-1)
  if (outcome.ok || failure === undefined) return ''
  const code = failure.exitCode === null ? 'a signal' : `exit code ${String(failure.exitCode)}`
  const detail = failure.output.length === 0 ? '' : `:\n${failure.output}`
  return `validation failed: ${failure.name} exited with ${code}${detail} (the change was not published)`
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    editValidation: EditValidation
  }
}

/** Post-edit validation service mounted as `ctx.editValidation`. */
export class EditValidation extends Service {
  static inject = ['subprocess']

  static Config: z<Config> = z.object({
    root: z.string().default('.'),
    commands: z.array(z.object({
      name: z.string(),
      argv: z.array(z.string()),
    })).default([]),
    maxOutputBytes: z.number().default(DEFAULT_MAX_OUTPUT_BYTES),
    graceMs: z.number().default(DEFAULT_GRACE_MS),
  })

  private readonly config: ResolvedConfig

  constructor(ctx: Context, config: Config) {
    super(ctx, 'editValidation')
    assertPositive('maxOutputBytes', config.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES)
    assertPositive('graceMs', config.graceMs ?? DEFAULT_GRACE_MS)
    for (const command of config.commands ?? []) {
      if (command.name.trim().length === 0) throw new Error('edit-validation: every command needs a non-empty name')
      if (command.argv.length === 0) throw new Error(`edit-validation: command "${command.name}" needs a non-empty argv`)
      if (command.argv[0]?.trim().length === 0) throw new Error(`edit-validation: command "${command.name}" needs a non-empty program`)
    }
    this.config = config as ResolvedConfig
  }

  /** The configured checks, in order. */
  get commands(): readonly ValidationCommand[] {
    return this.config.commands
  }

  /**
   * Run every configured check in order against the current working tree.
   *
   * A mutating tool calls this after writing and before committing its transaction, so a
   * failure is still restorable. The first non-zero exit stops the run: later checks would
   * only report consequences of the first failure.
   *
   * @param signal - aborts the run; the subprocess seam terminates the current command.
   * @returns the outcome, with every command that ran.
   * @throws Error when the subprocess provider yields no collected output streams.
   */
  async verify(signal?: AbortSignal): Promise<ValidationOutcome> {
    const runs: ValidationRun[] = []
    for (const command of this.config.commands) {
      signal?.throwIfAborted()
      const handle = this.ctx.subprocess.spawn({
        argv: command.argv,
        cwd: this.config.root,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: this.config.maxOutputBytes },
          stderr: { maxBytes: this.config.maxOutputBytes },
        },
        graceMs: this.config.graceMs,
        ...hostBinaryContainment(),
        signal,
      })
      const outcome = await handle.done
      const stdout = handle.collected.stdout?.readFrom(0)
      const stderr = handle.collected.stderr?.readFrom(0)
      if (stdout === undefined || stderr === undefined) {
        throw new Error(`edit-validation: the check "${command.name}" produced no collected output streams`)
      }
      runs.push({
        name: command.name,
        exitCode: outcome.exitCode,
        output: [stdout.text.trim(), stderr.text.trim()].filter(part => part.length > 0).join('\n'),
      })
      if (outcome.exitCode !== 0) return { ok: false, runs }
    }
    return { ok: true, runs }
  }
}

export default EditValidation
