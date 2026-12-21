/**
 * Native process tracer: runs any program under `strace` (Linux) through a small
 * POSIX shell runner and turns the system-call log into a report of the
 * processes it started, the files it opened, the network addresses it reached,
 * the signals it received, and how it ended.
 *
 * Like the Node and Python tracers, nothing runs here: `trace_prepare` writes
 * the runner and returns the command, which the model runs through its own
 * shell tool so the sandbox and approval policy still apply.
 * @module @eddym06/traceagent-tool-extras/native-trace
 */

import { createReadStream } from 'node:fs'

/**
 * POSIX shell runner: `sh native-runner.sh <report.strace> <program> [args...]`.
 * It creates the report directory (with a `.gitignore`) and execs `strace`
 * limited to file, process, network, and signal system calls, so the exit
 * status the shell sees is the traced program's own.
 */
export const NATIVE_RUNNER = String.raw`#!/bin/sh
out=$1
shift
dir=$(dirname "$out")
mkdir -p "$dir" || exit 125
[ -e "$dir/.gitignore" ] || printf '*\n' > "$dir/.gitignore"
if ! command -v strace >/dev/null 2>&1; then
  echo "trace: strace is not installed on this machine; install it (for example: apt-get install strace) to trace native programs" >&2
  exit 127
fi
exec strace -f -ttt -T -s 256 -e trace=file,process,network,signal -o "$out" -- "$@"
`

/** One process the traced program started (the first one is the program itself). */
export interface NativeProcess {
  readonly pid: number
  /** The program it ran last, from a successful `execve`; absent for a fork that never ran another program. */
  readonly program?: string
  readonly argv?: readonly string[]
  readonly exit?: NativeExit
}

/** How one process ended. */
export type NativeExit =
  | { readonly kind: 'exited'; readonly code: number }
  | { readonly kind: 'killed'; readonly signal: string; readonly coreDumped: boolean }

/** One file the program opened successfully. */
export interface NativeFile {
  readonly path: string
  readonly opens: number
  /** True when at least one open asked for write access or creation. */
  readonly written: boolean
}

/** One path the program failed to open or execute. */
export interface NativeFailure {
  readonly path: string
  readonly error: string
  readonly count: number
}

/** One `connect` or `bind` call. */
export interface NativeNetworkCall {
  readonly call: 'connect' | 'bind'
  readonly address: string
  /** `ok`, or the error name (`EINPROGRESS` is a non-blocking connect still in progress). */
  readonly result: string
  readonly count: number
}

/** A parsed `strace` log. */
export interface NativeTraceReport {
  readonly command: string
  readonly rootPid?: number
  readonly exit?: NativeExit
  readonly durationMs: number
  readonly processes: readonly NativeProcess[]
  readonly files: readonly NativeFile[]
  readonly failures: readonly NativeFailure[]
  readonly network: readonly NativeNetworkCall[]
  readonly signals: readonly { readonly name: string; readonly count: number }[]
  readonly syscalls: readonly { readonly name: string; readonly count: number }[]
}

const LINE = /^(\d+) (\d+(?:\.\d+)?) (.*)$/
const EXITED = /^\+\+\+ exited with (\d+) \+\+\+$/
const KILLED = /^\+\+\+ killed by (SIG\w+)( \(core dumped\))? \+\+\+$/
const SIGNAL = /^--- (SIG\w+) /
const RESUMED = /^<\.\.\. \w+ resumed>(.*)$/
const UNFINISHED = ' <unfinished ...>'
const CALL = /^(\w+)\((.*)\) = (.+?)(?: <[\d.]+>)?$/
const QUOTED = /"((?:[^"\\]|\\.)*)"(\.\.\.)?/g
const OPEN_CALLS = new Set(['open', 'openat', 'openat2', 'creat'])
const WRITE_FLAGS = /O_WRONLY|O_RDWR|O_CREAT|O_TRUNC|O_APPEND/

/**
 * One capture group of a regular-expression match.
 * @param match - the match.
 * @param index - the group number.
 * @returns the group's text, or an empty string when the group did not take part.
 */
function group(match: RegExpExecArray | RegExpMatchArray, index: number): string {
  return match[index] ?? ''
}

/**
 * Undo the C escapes `strace` prints inside a quoted string.
 * @param text - the string between the quotes.
 * @returns the unescaped text.
 */
function unescape(text: string): string {
  return text.replace(/\\(x[0-9a-f]{2}|[0-7]{1,3}|.)/gi, (_match, code: string) => {
    if (code.startsWith('x') || code.startsWith('X')) return String.fromCharCode(Number.parseInt(code.slice(1), 16))
    if (/^[0-7]+$/.test(code)) return String.fromCharCode(Number.parseInt(code, 8))
    return ({ n: '\n', t: '\t', r: '\r', v: '\v', f: '\f' } as Record<string, string>)[code] ?? code
  })
}

/**
 * Every quoted string in a call's arguments, in order, with `...` kept where strace cut one.
 * @param args - the text between the call's parentheses.
 * @returns the strings.
 */
function quotedStrings(args: string): string[] {
  return [...args.matchAll(QUOTED)].map(match => `${unescape(group(match, 1))}${group(match, 2)}`)
}

/**
 * The peer a `connect` or `bind` names, from strace's decoded `sockaddr`.
 * @param args - the call's arguments.
 * @returns the address as `host:port`, `[v6]:port`, or `unix:<path>`; the family name otherwise.
 */
function socketAddress(args: string): string {
  const unix = /sun_path=(@?)"((?:[^"\\]|\\.)*)"/.exec(args)
  if (unix) return `unix:${group(unix, 1)}${unescape(group(unix, 2))}`
  const port = /sin6?_port=htons\((\d+)\)/.exec(args)?.[1]
  const v4 = /inet_addr\("([^"]+)"\)/.exec(args)?.[1]
  if (v4 !== undefined && port !== undefined) return `${v4}:${port}`
  const v6 = /inet_pton\(AF_INET6, "([^"]+)"/.exec(args)?.[1]
  if (v6 !== undefined && port !== undefined) return `[${v6}]:${port}`
  return /sa_family=(\w+)/.exec(args)?.[1] ?? 'unknown'
}

/**
 * The error name of a failed call, or `ok`.
 * @param result - the text after ` = `.
 * @returns `ok`, or the `E...` name.
 */
function outcome(result: string): string {
  return /^-1 (E[A-Z0-9]+)/.exec(result)?.[1] ?? 'ok'
}

/** Mutable state while a log is read. */
class StraceAccumulator {
  private readonly processes = new Map<number, { program?: string; argv?: string[]; exit?: NativeExit }>()
  private readonly pending = new Map<number, string>()
  private readonly files = new Map<string, { opens: number; written: boolean }>()
  private readonly failures = new Map<string, NativeFailure>()
  private readonly network = new Map<string, NativeNetworkCall>()
  private readonly signals = new Map<string, number>()
  private readonly syscalls = new Map<string, number>()
  private first: number | undefined
  private last = 0
  private rootPid: number | undefined

  /**
   * Fold one log line in.
   * @param line - one line of `strace -f -ttt -T` output.
   */
  add(line: string): void {
    const match = LINE.exec(line)
    if (!match) return
    const pid = Number(match[1])
    const time = Number(match[2])
    this.first ??= time
    this.last = time
    this.rootPid ??= pid
    this.process(pid)
    let text = group(match, 3)
    const exited = EXITED.exec(text)
    if (exited) {
      this.process(pid).exit = { kind: 'exited', code: Number(exited[1]) }
      return
    }
    const killed = KILLED.exec(text)
    if (killed) {
      this.process(pid).exit = { kind: 'killed', signal: group(killed, 1), coreDumped: group(killed, 2) !== '' }
      return
    }
    const signal = SIGNAL.exec(text)
    if (signal) {
      this.signals.set(group(signal, 1), (this.signals.get(group(signal, 1)) ?? 0) + 1)
      return
    }
    if (text.endsWith(UNFINISHED)) {
      this.pending.set(pid, text.slice(0, -UNFINISHED.length))
      return
    }
    const resumed = RESUMED.exec(text)
    if (resumed) {
      const head = this.pending.get(pid)
      if (head === undefined) return
      this.pending.delete(pid)
      text = `${head}${group(resumed, 1)}`
    }
    this.call(pid, text)
  }

  /**
   * The record for a pid, created on first sight.
   * @param pid - the process id.
   * @returns its mutable record.
   */
  private process(pid: number): { program?: string; argv?: string[]; exit?: NativeExit } {
    let record = this.processes.get(pid)
    if (record === undefined) {
      record = {}
      this.processes.set(pid, record)
    }
    return record
  }

  /**
   * Fold one complete system call in.
   * @param pid - the calling process.
   * @param text - `name(args) = result <duration>`.
   */
  private call(pid: number, text: string): void {
    const parsed = CALL.exec(text)
    if (!parsed) return
    const name = group(parsed, 1)
    const args = group(parsed, 2)
    const result = group(parsed, 3)
    this.syscalls.set(name, (this.syscalls.get(name) ?? 0) + 1)
    const error = outcome(result)
    const strings = quotedStrings(args)
    if (name === 'execve' || name === 'execveat') {
      const [path, ...argv] = strings
      if (path === undefined) return
      if (error === 'ok') Object.assign(this.process(pid), { program: path, argv })
      else this.fail(path, error)
      return
    }
    if (OPEN_CALLS.has(name)) {
      const path = strings[0]
      if (path === undefined) return
      if (error !== 'ok') {
        this.fail(path, error)
        return
      }
      const file = this.files.get(path) ?? { opens: 0, written: false }
      file.opens++
      file.written ||= name === 'creat' || WRITE_FLAGS.test(args)
      this.files.set(path, file)
      return
    }
    if (name === 'connect' || name === 'bind') {
      const address = socketAddress(args)
      const key = `${name} ${address} ${error}`
      const previous = this.network.get(key)
      this.network.set(key, { call: name, address, result: error, count: (previous?.count ?? 0) + 1 })
    }
  }

  /**
   * Count one failed open or exec.
   * @param path - the path it named.
   * @param error - the error name.
   */
  private fail(path: string, error: string): void {
    const key = `${error} ${path}`
    this.failures.set(key, { path, error, count: (this.failures.get(key)?.count ?? 0) + 1 })
  }

  /**
   * The finished report.
   * @returns the aggregated trace.
   */
  report(): NativeTraceReport {
    const byCount = <T extends { count: number }>(items: Iterable<T>): T[] => [...items].sort((a, b) => b.count - a.count)
    const processes = [...this.processes].map(([pid, record]) => ({ pid, ...record }))
    const root = this.rootPid === undefined ? undefined : this.processes.get(this.rootPid)
    return {
      command: root?.argv?.join(' ') ?? '',
      ...this.rootPid === undefined ? {} : { rootPid: this.rootPid },
      ...root?.exit === undefined ? {} : { exit: root.exit },
      durationMs: this.first === undefined ? 0 : Math.round((this.last - this.first) * 1000),
      processes,
      files: [...this.files].map(([path, file]) => ({ path, ...file })).sort((a, b) => b.opens - a.opens),
      failures: byCount(this.failures.values()),
      network: byCount(this.network.values()),
      signals: byCount([...this.signals].map(([name, count]) => ({ name, count }))),
      syscalls: byCount([...this.syscalls].map(([name, count]) => ({ name, count }))),
    }
  }
}

/**
 * Parse an `strace -f -ttt -T` log.
 * @param lines - the log's lines.
 * @returns the aggregated report.
 */
export async function parseStrace(lines: AsyncIterable<string> | Iterable<string>): Promise<NativeTraceReport> {
  const accumulator = new StraceAccumulator()
  for await (const line of lines) accumulator.add(line)
  return accumulator.report()
}

/**
 * Describe how a process ended.
 * @param exit - its exit record, if strace saw one.
 * @returns a short phrase.
 */
function describeExit(exit: NativeExit | undefined): string {
  if (exit === undefined) return 'did not finish inside the trace'
  if (exit.kind === 'exited') return `exited with code ${String(exit.code)}`
  return `was killed by ${exit.signal}${exit.coreDumped ? ' (core dumped)' : ''}`
}

/**
 * Show control characters in a path or argument as escapes, so one entry stays on one line.
 * @param text - a path or argument as the program passed it.
 * @returns the text with C0 control characters escaped.
 */
function printable(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, (character) => {
    const named: Record<string, string> = { '\n': '\\n', '\t': '\\t', '\r': '\\r' }
    return named[character] ?? `\\x${character.charCodeAt(0).toString(16).padStart(2, '0')}`
  })
}

/**
 * Turn a native trace into readable text.
 * @param report - the parsed trace.
 * @param top - most entries to list per section.
 * @returns a compact text summary.
 */
export function renderNativeTrace(report: NativeTraceReport, top = 25): string {
  const more = (total: number): string[] => (total > top ? [`     ... ${String(total - top)} more`] : [])
  const lines = [
    `native run of "${printable(report.command)}" ${describeExit(report.exit)} in ${String(report.durationMs)} ms.`,
    '',
    `${String(report.processes.length)} process(es):`,
  ]
  for (const child of report.processes.slice(0, top)) {
    const what = child.argv === undefined ? '(fork, no exec)' : printable(child.argv.join(' '))
    lines.push(`  ${String(child.pid).padStart(7)}  ${describeExit(child.exit)}  ${what}`)
  }
  lines.push(...more(report.processes.length))
  const written = report.files.filter(file => file.written).length
  lines.push('', `${String(report.files.length)} file(s) opened, ${String(written)} for writing:`)
  for (const file of report.files.slice(0, top)) lines.push(`${String(file.opens).padStart(7)}×  ${printable(file.path)}${file.written ? '  (write)' : ''}`)
  lines.push(...more(report.files.length))
  if (report.failures.length > 0) {
    lines.push('', 'Failed opens and execs:')
    for (const failure of report.failures.slice(0, top)) lines.push(`${String(failure.count).padStart(7)}×  ${failure.error}  ${printable(failure.path)}`)
    lines.push(...more(report.failures.length))
  }
  if (report.network.length > 0) {
    lines.push('', 'Network:')
    for (const call of report.network.slice(0, top)) lines.push(`${String(call.count).padStart(7)}×  ${call.call} ${call.address} → ${call.result}`)
    lines.push(...more(report.network.length))
  }
  if (report.signals.length > 0) lines.push('', `Signals received: ${report.signals.map(signal => `${signal.name}×${String(signal.count)}`).join(', ')}`)
  lines.push('', `Traced system calls: ${report.syscalls.slice(0, top).map(call => `${call.name} ${String(call.count)}`).join(', ')}`)
  lines.push('', 'Note: only file, process, network, and signal system calls are traced; paths are as the program passed them.')
  return lines.join('\n')
}

/**
 * Read, parse, and render an `strace` log file line by line.
 * @param path - the log file.
 * @param top - how many entries to list per section.
 * @returns the rendered report.
 */
export async function readNativeTrace(path: string, top?: number): Promise<string> {
  return renderNativeTrace(await parseStrace(fileLines(path)), top)
}

/**
 * The lines of a text file, read in chunks so a long log never sits in memory whole.
 * `node:readline` is avoided because the browser worker runtime does not provide it.
 * @param path - the file.
 * @yields each line without its `\n` or `\r\n` ending.
 */
async function* fileLines(path: string): AsyncGenerator<string> {
  let rest = ''
  for await (const chunk of createReadStream(path, 'utf8') as AsyncIterable<string>) {
    rest += chunk
    let end = rest.indexOf('\n')
    while (end !== -1) {
      yield rest.slice(0, end).replace(/\r$/, '')
      rest = rest.slice(end + 1)
      end = rest.indexOf('\n')
    }
  }
  if (rest !== '') yield rest
}
