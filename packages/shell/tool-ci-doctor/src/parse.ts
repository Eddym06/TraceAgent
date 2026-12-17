/**
 * Reading a GitHub Actions failed-job log: lines cleaned of timestamps and colour codes, grouped by
 * job, the errors in each (failed tests, type and lint errors, panics, annotated errors) with their
 * file and line, and how each compares with the same workflow's failures elsewhere.
 * @module @eddym06/traceagent-tool-ci-doctor/parse
 */

/** What kind of failure an error line is. */
export type CiErrorKind = 'test' | 'type' | 'lint' | 'panic' | 'step' | 'error'

/** One error found in a job's log. */
export interface CiError {
  readonly kind: CiErrorKind
  /** The test's name, the error's message, or the failed step. */
  readonly title: string
  readonly file?: string
  readonly line?: number
  /** The message and the lines that explain it, cleaned. */
  readonly detail: readonly string[]
}

/** How an error compares with the same workflow's failures on the default branch or other branches. */
export type CiVerdict = 'new' | 'on-main' | 'elsewhere' | 'flaky'

/** The cleaned lines of one job. */
export interface CiJobLog {
  readonly job: string
  readonly lines: readonly string[]
}

// The log's own colour codes.
const ANSI = /\u001B\[[0-9;]*[A-Za-z]/g
const TIMESTAMP = /^\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/
const GROUP = /^##\[(?:group|endgroup)\]/
const CODE_PATH = String.raw`[^\s:()'"]+\.[A-Za-z]{1,5}`

/**
 * Split a `gh run view --log-failed` text into its jobs' cleaned lines.
 * @param text - the log, one `job<TAB>step<TAB>time text` line per log line.
 * @returns each job's lines in order, without timestamps, colour codes, or group markers.
 */
export function splitJobs(text: string): CiJobLog[] {
  const jobs = new Map<string, string[]>()
  for (const raw of text.split(/\r?\n/)) {
    const first = raw.indexOf('\t')
    const second = first < 0 ? -1 : raw.indexOf('\t', first + 1)
    if (second < 0) continue
    const line = raw.slice(second + 1).replace(TIMESTAMP, '').replace(ANSI, '').trimEnd()
    if (GROUP.test(line)) continue
    const job = raw.slice(0, first)
    const lines = jobs.get(job) ?? []
    lines.push(line)
    jobs.set(job, lines)
  }
  return [...jobs].map(([job, lines]) => ({ job, lines }))
}

interface Rule {
  readonly pattern: RegExp
  /** The error a match starts, or undefined to skip the line. */
  readonly start: (match: RegExpMatchArray) => Omit<CiError, 'detail'> | undefined
  /** Whether the lines after the match explain it. */
  readonly follow: boolean
}

const RULES: readonly Rule[] = [
  {
    // vitest: " FAIL  |project| tests/a.spec.ts > suite > test"
    pattern: new RegExp(String.raw`^\s*FAIL\s+(?:\|?[\w-]+\|?\s+)?(${CODE_PATH})\s+>\s+(.+)$`),
    start: match => ({ kind: 'test', title: match[2] as string, file: match[1] as string }),
    follow: true,
  },
  {
    // jest: "  ● suite › test"
    pattern: /^\s*●\s+(.+›.+)$/,
    start: match => ({ kind: 'test', title: match[1] as string }),
    follow: true,
  },
  {
    // pytest: "FAILED tests/test_a.py::test_b - AssertionError: ..."
    pattern: new RegExp(String.raw`^FAILED\s+(${CODE_PATH})::(\S+)(?:\s+-\s+(.*))?$`),
    start: match => ({ kind: 'test', title: match[3] === undefined ? match[2] as string : `${match[2] as string}: ${match[3]}`, file: match[1] as string }),
    follow: false,
  },
  {
    // go: "--- FAIL: TestName (0.00s)"
    pattern: /^\s*--- FAIL: (\S+)/,
    start: match => ({ kind: 'test', title: match[1] as string }),
    follow: true,
  },
  {
    // tsc: "src/a.ts(3,5): error TS2322: ..." or "src/a.ts:3:5 - error TS2322: ..."
    pattern: new RegExp(String.raw`^(${CODE_PATH})(?:\((\d+),\d+\):|:(\d+):\d+ -) error (TS\d+: .*)$`),
    start: match => ({ kind: 'type', title: match[4] as string, file: match[1] as string, line: Number(match[2] ?? match[3]) }),
    follow: false,
  },
  {
    // linters: "src/a.ts:3:5: error rule: message" or "src/a.ts:3:5  error  message  rule"
    pattern: new RegExp(String.raw`^(${CODE_PATH}):(\d+):\d+:?\s+error:?\s+(.*)$`),
    start: match => ({ kind: 'lint', title: (match[3] as string).trim(), file: match[1] as string, line: Number(match[2]) }),
    follow: false,
  },
  {
    // rust: "thread 'name' panicked at src/a.rs:3:5:"
    pattern: new RegExp(String.raw`thread '(.+)' panicked at (${CODE_PATH}):(\d+):\d+`),
    start: match => ({ kind: 'panic', title: match[1] as string, file: match[2] as string, line: Number(match[3]) }),
    follow: true,
  },
  {
    // a gate runner's or a test runner's summary: "== FAILED lint (3.1s) ==", "  - FAILED lint (3.1s, exit 1)"
    pattern: /^\s*(?:==\s*|-\s+)?FAILED\s+(.+?)(?:\s*\([^)]*\))?(?:\s*==)?$/,
    start: match => ({ kind: 'step', title: match[1] as string }),
    follow: false,
  },
  {
    // GitHub's own annotation; the exit-code line only says the step failed.
    pattern: /^##\[error\](.*)$/,
    start: match => /^Process completed with exit code \d+\.?$/.test(match[1] as string)
      ? undefined
      : { kind: 'error', title: (match[1] as string).trim() },
    follow: false,
  },
]

const MESSAGE = /^\s*(?:[\w.]*(?:Error|Exception)\b|panicked|assert|Expected|Received|expected|[-+] )/
const LOCATION = new RegExp(String.raw`(?:[❯›]\s*|at\s.*\(|^\s*)(${CODE_PATH}):(\d+)(?::\d+)?`)

/**
 * The errors in one job's cleaned lines.
 * @param lines - the job's lines.
 * @param detailLines - the most explaining lines kept per error.
 * @returns the errors in order, each once.
 */
export function extractErrors(lines: readonly string[], detailLines: number): CiError[] {
  const found: CiError[] = []
  const seen = new Set<string>()
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] as string
    for (const rule of RULES) {
      const match = line.match(rule.pattern)
      if (match === null) continue
      const head = rule.start(match)
      if (head === undefined) break
      const detail: string[] = []
      let location: { file: string; line: number } | undefined
      if (rule.follow) {
        for (let next = index + 1; next < lines.length && next <= index + 40; next++) {
          const text = (lines[next] as string).trim()
          if (RULES.some(other => other.pattern.test(lines[next] as string))) break
          const at = text.match(LOCATION)
          if (location === undefined && at !== null && !text.includes('node_modules')) {
            location = { file: at[1] as string, line: Number(at[2]) }
          }
          if (detail.length < detailLines && text.length > 0 && MESSAGE.test(text)) detail.push(text)
        }
      }
      const error: CiError = {
        ...head,
        ...head.line === undefined && location !== undefined ? { file: location.file, line: location.line } : {},
        detail,
      }
      const key = signature(error)
      if (!seen.has(key)) {
        seen.add(key)
        found.push(error)
      }
      break
    }
  }
  // GitHub repeats a test's message as an annotation; keep only the test.
  const explained = found.flatMap(error => error.kind === 'error' ? [] : [error.title, ...error.detail]).map(text => text.slice(0, 40))
  return found.filter(error => error.kind !== 'error' || !explained.includes(error.title.slice(0, 40)))
}

/**
 * What stays the same when the same failure happens in another run: the kind, the file, and the
 * title with numbers, ids, and temporary folder names taken out.
 * @param error - the error.
 * @returns a comparable key.
 */
export function signature(error: Pick<CiError, 'kind' | 'title' | 'file'>): string {
  const title = error.title
    .replace(/\b[0-9a-f]{7,40}\b/gi, '#')
    .replace(/[\w-]*-[A-Za-z0-9]{6}(?=[\\/])/g, '#')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
  return `${error.kind}|${error.file ?? ''}|${title}`
}

const FLAKY = new RegExp([
  String.raw`\bE(?:TIMEDOUT|CONNRESET|CONNREFUSED|AI_AGAIN|NOTFOUND|PIPE)\b`,
  String.raw`socket hang up`,
  String.raw`rate limit|too many requests|\b429\b`,
  String.raw`\b50[234]\b|bad gateway|service unavailable|gateway time-?out`,
  String.raw`timed out|time-?out of \d+|exceeded timeout|test timed out`,
  String.raw`runner has received a shutdown signal|lost communication with the server|no space left on device`,
].join('|'), 'i')

/**
 * Compare an error with the failures seen elsewhere.
 * @param error - the error.
 * @param onMain - signatures of the same workflow's failures on the default branch.
 * @param elsewhere - signatures of its failures on other branches.
 * @returns `on-main` or `elsewhere` when seen there, `flaky` for a network, timeout, runner, or
 * benchmark timing failure, else `new`.
 */
export function classify(error: CiError, onMain: ReadonlySet<string>, elsewhere: ReadonlySet<string>): CiVerdict {
  const key = signature(error)
  if (onMain.has(key)) return 'on-main'
  if (elsewhere.has(key)) return 'elsewhere'
  const text = [error.title, ...error.detail].join('\n')
  if (FLAKY.test(text) || /\.bench\.[cm]?[jt]sx?$/.test(error.file ?? '')) return 'flaky'
  return 'new'
}
