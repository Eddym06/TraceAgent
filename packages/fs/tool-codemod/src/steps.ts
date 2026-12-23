/**
 * The steps of a codemod: checking them, describing them, and running a
 * regular-expression step away from the main thread so a pattern that backtracks
 * without end is stopped by a time limit instead of freezing the agent.
 * @module @eddym06/traceagent-tool-codemod/steps
 */

import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'

/** A structural rewrite run with ast-grep. */
export interface AstStep {
  readonly kind: 'ast'
  /** ast-grep pattern with optional metavariables. */
  readonly pattern: string
  /** Replacement template reusing the pattern's metavariables. */
  readonly rewrite: string
  /** Language grammar; files of other languages are left alone. */
  readonly lang: string
}

/** A JavaScript regular-expression rewrite of every text file. */
export interface RegexStep {
  readonly kind: 'regex'
  /** The pattern, as JavaScript `RegExp` source. */
  readonly find: string
  /** The replacement, with `$1`, `$<name>`, and `$&` as in `String.prototype.replace`. */
  readonly replace: string
  /** Extra flags out of `i`, `m`, `s`, and `u`; `g` is always on. */
  readonly flags: string
}

/** One codemod step. */
export type CodemodStep = AstStep | RegexStep

/** A step as the model sends it. */
interface RawStep {
  pattern?: unknown
  rewrite?: unknown
  lang?: unknown
  find?: unknown
  replace?: unknown
  flags?: unknown
}

/** Most steps one call may run. */
export const MAX_STEPS = 20

/**
 * Check the model's steps and give each its kind.
 * @param raw - the `steps` argument.
 * @returns the checked steps, in order.
 * @throws Error naming the first step that is not valid.
 */
export function parseSteps(raw: unknown): CodemodStep[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('codemod: steps must be a non-empty list')
  if (raw.length > MAX_STEPS) throw new Error(`codemod: at most ${String(MAX_STEPS)} steps per call`)
  return raw.map((value: unknown, index) => parseStep(value, index + 1))
}

function parseStep(value: unknown, number: number): CodemodStep {
  const where = `codemod: step ${String(number)}`
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${where} must be an object`)
  const step = value as RawStep
  const ast = step.pattern !== undefined || step.rewrite !== undefined || step.lang !== undefined
  const regex = step.find !== undefined || step.replace !== undefined || step.flags !== undefined
  if (ast === regex) throw new Error(`${where} needs either pattern, rewrite, and lang, or find and replace`)
  if (ast) {
    for (const key of ['pattern', 'rewrite', 'lang'] as const) {
      const text = step[key]
      if (typeof text !== 'string' || (key !== 'rewrite' && text.trim().length === 0)) {
        throw new Error(`${where}: ${key} must be ${key === 'rewrite' ? 'a string' : 'a non-empty string'}`)
      }
    }
    return { kind: 'ast', pattern: step.pattern as string, rewrite: step.rewrite as string, lang: step.lang as string }
  }
  if (typeof step.find !== 'string' || step.find.length === 0) throw new Error(`${where}: find must be a non-empty string`)
  if (typeof step.replace !== 'string') throw new Error(`${where}: replace must be a string`)
  const flags = step.flags ?? ''
  if (typeof flags !== 'string' || !/^[imsu]*$/.test(flags) || new Set(flags).size !== flags.length) {
    throw new Error(`${where}: flags may hold only i, m, s, and u, each once`)
  }
  try {
    new RegExp(step.find, `g${flags}`)
  } catch (error: unknown) {
    throw new Error(`${where}: ${(error as Error).message}`)
  }
  return { kind: 'regex', find: step.find, replace: step.replace, flags }
}

/**
 * One line naming a step for the result.
 * @param step - the step.
 * @returns the step in a few words.
 */
export function describeStep(step: CodemodStep): string {
  return step.kind === 'ast'
    ? `ast \`${step.pattern}\` → \`${step.rewrite}\` (${step.lang})`
    : `regex /${step.find}/${step.flags} → \`${step.replace}\``
}

/** One file's text for a regex step. */
export interface RegexInput {
  readonly key: string
  readonly text: string
}

/** One file's result from a regex step; only files with a match are returned. */
export interface RegexOutput {
  readonly key: string
  readonly text: string
  readonly count: number
}

/** The worker that runs a regex step: it gets the step and the files, and posts back the changed ones. */
const REGEX_WORKER = `
const { parentPort, workerData } = require('node:worker_threads')
const { find, flags, replace, files } = workerData
const out = []
for (const file of files) {
  const regex = new RegExp(find, 'g' + flags)
  let count = 0
  for (const _ of file.text.matchAll(regex)) count++
  if (count === 0) continue
  out.push({ key: file.key, text: file.text.replace(new RegExp(find, 'g' + flags), replace), count })
}
parentPort.postMessage(out)
`

/**
 * Run one regex step over the files in a worker thread.
 * @param step - the step.
 * @param files - the files' current text.
 * @param timeoutMs - how long the step may run.
 * @param signal - stops the worker when the call is cancelled.
 * @returns the files the step changed, with their new text and match count.
 * @throws Error when the step runs past `timeoutMs`, is cancelled, or the worker fails.
 */
export function runRegexStep(
  step: RegexStep, files: readonly RegexInput[], timeoutMs: number, signal: AbortSignal,
): Promise<RegexOutput[]> {
  return new Promise((resolve, reject) => {
    // An abort that landed before this step fires no event for the listener below.
    if (signal.aborted) {
      reject(new Error('codemod was cancelled'))
      return
    }
    const worker = new Worker(REGEX_WORKER, {
      eval: true,
      workerData: { find: step.find, flags: step.flags, replace: step.replace, files },
    })
    const stop = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      void worker.terminate()
    }
    const fail = (message: string): void => {
      stop()
      reject(new Error(message))
    }
    const timer = setTimeout(() => {
      fail(`codemod: the regex /${step.find}/ ran past ${String(timeoutMs)} ms; it may backtrack without end, so write it more narrowly`)
    }, timeoutMs)
    const onAbort = (): void => {
      fail('codemod was cancelled')
    }
    signal.addEventListener('abort', onAbort)
    worker.once('message', (value: RegexOutput[]) => {
      stop()
      resolve(value)
    })
    worker.once('error', (error: Error) => {
      fail(`codemod: the regex step failed: ${error.message}`)
    })
  })
}

/** What a preview id is computed from. */
export interface PreviewBasis {
  readonly steps: readonly CodemodStep[]
  readonly paths: readonly string[]
  readonly globs: readonly string[]
  /** Each changed file's path with its bytes before and after, in path order. */
  readonly files: ReadonlyArray<{ readonly path: string; readonly before: Uint8Array; readonly after: Uint8Array }>
}

/**
 * The id that ties an apply to the preview it was checked against: the same
 * steps over the same files with the same contents give the same id.
 * @param basis - the call and the planned files.
 * @returns sixteen hex characters.
 */
export function previewId(basis: PreviewBasis): string {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({ steps: basis.steps, paths: basis.paths, globs: basis.globs }))
  for (const file of basis.files) {
    hash.update(`\0${file.path}\0`)
    hash.update(createHash('sha256').update(file.before).digest())
    hash.update(createHash('sha256').update(file.after).digest())
  }
  return hash.digest('hex').slice(0, 16)
}
