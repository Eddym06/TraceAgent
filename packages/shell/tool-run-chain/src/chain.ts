/**
 * Pure planning and reporting for one command chain: which steps run together,
 * which run at all, and how each step's output is cut down for the model.
 * @module @eddym06/traceagent-tool-run-chain/src/chain
 */

/** When a step runs, judged against every step that ran before its group. */
export type StepRule = 'success' | 'failure' | 'always'

/** One command of a chain as the model writes it. */
export interface ChainStep {
  readonly command: string
  readonly description?: string
  /** `success` (default): only if nothing before failed; `failure`: only if something did; `always`: either way. */
  readonly run?: StepRule
  /** Start together with the step before it instead of after it. */
  readonly parallel?: boolean
  readonly workdir?: string
  readonly timeoutMs?: number
}

/** What happened to one step. */
export type StepStatus = 'passed' | 'failed' | 'skipped'

/** One step's outcome as the result reports it. */
export interface StepOutcome {
  readonly index: number
  readonly command: string
  readonly status: StepStatus
  readonly exitCode: number | null
  readonly durationMs: number
  /** Combined stdout and stderr, uncut. */
  readonly output: string
  /** Why it failed or was skipped when the output does not say. */
  readonly note?: string
}

/**
 * Split the steps into groups that start together: a `parallel` step joins the group of the step before it.
 * @param steps - the chain.
 * @returns the step indices of each group, in order.
 */
export function groupSteps(steps: readonly ChainStep[]): number[][] {
  const groups: number[][] = []
  steps.forEach((step, index) => {
    const last = groups.at(-1)
    if (step.parallel === true && last !== undefined) last.push(index)
    else groups.push([index])
  })
  return groups
}

/**
 * Whether a step runs.
 * @param rule - the step's rule.
 * @param anyFailed - whether a step that ran before its group failed.
 * @returns true when it runs.
 */
export function shouldRun(rule: StepRule | undefined, anyFailed: boolean): boolean {
  if (rule === 'always') return true
  if (rule === 'failure') return anyFailed
  return !anyFailed
}

/** Lines that usually carry the reason a command failed. */
const IMPORTANT_LINE = new RegExp([
  String.raw`\b(?:error|errors|fail|failed|failure|failing|exception|traceback|panic|fatal|denied|cannot|unable|not found|undefined reference)\b`,
  'err!', '✗', '×',
  String.raw`^\s*at \S.*:\d+:\d+`,
  String.raw`^\s*File ".*", line \d+`,
].join('|'), 'i')

/**
 * Cut long output to a line budget, keeping its first lines, its last lines, and in between
 * every line that looks like an error, as far as the budget allows.
 * @param text - the output.
 * @param maxLines - the most lines to keep.
 * @returns the output, with each gap marked.
 */
export function trimOutput(text: string, maxLines: number): string {
  const lines = text.replace(/\s+$/, '').split('\n')
  if (lines.length <= maxLines) return lines.join('\n')
  const head = Math.min(5, Math.floor(maxLines / 4))
  const tail = Math.floor(maxLines / 2)
  const keep = new Set<number>()
  for (let index = 0; index < head; index++) keep.add(index)
  for (let index = lines.length - tail; index < lines.length; index++) keep.add(index)
  let budget = maxLines - keep.size
  for (let index = head; index < lines.length - tail && budget > 0; index++) {
    if (IMPORTANT_LINE.test(lines[index] as string)) {
      keep.add(index)
      budget--
    }
  }
  const out: string[] = []
  let skipped = 0
  lines.forEach((line, index) => {
    if (keep.has(index)) {
      if (skipped > 0) out.push(`… ${String(skipped)} lines not shown`)
      skipped = 0
      out.push(line)
    } else {
      skipped++
    }
  })
  return out.join('\n')
}

/**
 * A duration a person reads at a glance.
 * @param ms - milliseconds.
 * @returns the text.
 */
export function formatDuration(ms: number): string {
  return ms < 1000 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`
}

/**
 * The first line of a chain result.
 * @param outcomes - every step's outcome.
 * @param totalMs - the wall time of the whole chain.
 * @returns the summary.
 */
export function summaryLine(outcomes: readonly StepOutcome[], totalMs: number): string {
  const count = (status: StepStatus) => outcomes.filter(outcome => outcome.status === status).length
  const steps = outcomes.length === 1 ? '1 step' : `${String(outcomes.length)} steps`
  return `${steps}: ${String(count('passed'))} passed, ${String(count('failed'))} failed, ${String(count('skipped'))} skipped (${formatDuration(totalMs)})`
}

/**
 * One line per step under the summary.
 * @param outcome - the step.
 * @returns the line.
 */
export function stepLine(outcome: StepOutcome): string {
  const number = String(outcome.index + 1)
  if (outcome.status === 'skipped') return `skipped ${number}. ${outcome.command}${outcome.note === undefined ? '' : ` (${outcome.note})`}`
  const exit = outcome.status === 'failed' && outcome.exitCode !== null ? `, exit ${String(outcome.exitCode)}` : ''
  const word = outcome.status === 'passed' ? 'ok' : 'FAILED'
  return `${word} ${number}. ${outcome.command}${exit} (${formatDuration(outcome.durationMs)})`
}
