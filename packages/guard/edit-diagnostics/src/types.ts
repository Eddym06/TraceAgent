/**
 * Shared types of the post-edit diagnostics guard.
 * @module @eddym06/traceagent-edit-diagnostics/types
 */

/** One error the check found. */
export interface Issue {
  /** Absolute path of the file the error is in. */
  readonly path: string
  /** One-based line. */
  readonly line: number
  /** One-based column. */
  readonly column: number
  readonly message: string
}

/** An inclusive one-based line range; `from > to` means no line changed. */
export interface LineRegion {
  readonly from: number
  readonly to: number
}

/** Outcome of a command the parsers ran; `undefined` from a runner means the command could not start. */
export interface RunResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}

/** Runs `argv` to completion within `timeoutMs`; resolves `undefined` when the executable cannot start. */
export type Runner = (argv: string[], timeoutMs: number) => Promise<RunResult | undefined>

/** Capabilities the syntax parsers may use beyond pure JavaScript parsing. */
export interface ParserTools {
  /** Command runner for languages whose parser is an external program (Python, shell). */
  readonly run?: Runner
}
