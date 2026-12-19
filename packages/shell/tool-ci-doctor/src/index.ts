/**
 * `ci_doctor` tool: why a branch's GitHub Actions runs failed, without reading their logs. It finds
 * the newest commit's failed runs with the GitHub CLI, keeps only the failed jobs' logs, cleans them,
 * and lists each error with its test, file, and line, marked new, already failing on the default
 * branch, failing on other branches too, or likely flaky. The `gh` commands run through the
 * session's own shell tool, so its sandbox and permissions apply.
 * @module @eddym06/traceagent-tool-ci-doctor
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { readSmallText } from '@eddym06/traceagent-fs'
import { pickShell, runNestedShell } from '@eddym06/traceagent-tool-run-chain'
import type { NestedShellValue, ShellKind } from '@eddym06/traceagent-tool-run-chain'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-system-prompt'
import { classify, extractErrors, signature, splitJobs } from './parse.ts'
import type { CiError, CiVerdict } from './parse.ts'

export { classify, extractErrors, signature, splitJobs } from './parse.ts'
export type { CiError, CiErrorKind, CiJobLog, CiVerdict } from './parse.ts'

export const name = 'tool-ci-doctor'
export const inject = ['tools', 'systemPrompt']

/** Configuration for `ci_doctor`. */
export interface Config {
  /** The shell tool the `gh` commands run through; `auto` takes `bash` when it is registered, otherwise `pwsh`. */
  shell?: 'auto' | ShellKind
  /** Time limit of each `gh` command, in milliseconds. */
  timeoutMs?: number
  /** How many of the branch's latest runs are read to find the newest commit's runs. */
  listRuns?: number
  /** Most failed runs read in one call. */
  maxRuns?: number
  /** Most failed runs of the same workflow on other branches compared with, when it has not run on the default branch. */
  baselineRuns?: number
  /** Most errors shown per job. */
  maxErrorsPerJob?: number
  /** Most explaining lines shown under an error. */
  detailLines?: number
  /** Lines shown from the end of a job whose log names no error. */
  tailLines?: number
  /** Largest log, in bytes, read in full from the shell's spill file. */
  maxLogBytes?: number
}

export const Config: z<Config> = z.object({
  shell: z.union(['auto', 'bash', 'pwsh']).default('auto'),
  timeoutMs: z.natural().min(1).default(90_000),
  listRuns: z.natural().min(1).default(30),
  maxRuns: z.natural().min(1).default(3),
  baselineRuns: z.natural().min(1).default(2),
  maxErrorsPerJob: z.natural().min(1).default(8),
  detailLines: z.natural().min(1).default(4),
  tailLines: z.natural().min(1).default(15),
  maxLogBytes: z.natural().min(1).default(64 * 1024 * 1024),
})

/** The arguments the model passes. */
export interface CiDoctorArgs {
  /** A run id or a run's URL. */
  readonly run?: string
  readonly branch?: string
  readonly pr?: number
  readonly workdir?: string
}

/** The result value. */
export interface CiDoctorValue {
  /** `failed` when a run failed, `passed` when all finished runs passed, `running` when none failed yet, `none` without runs. */
  status: 'failed' | 'passed' | 'running' | 'none'
  /** The errors by verdict. */
  counts: Record<CiVerdict, number>
  /** The model-facing text. */
  text: string
}

const BRANCH = /^[\w.][\w./-]*$/
const RUN = /^(?:\d+|https:\/\/\S+\/actions\/runs\/(\d+)(?:\/\S*)?)$/

/**
 * Check the arguments before anything runs.
 * @param args - the call arguments.
 */
export function validateCiDoctorArgs(args: CiDoctorArgs): void {
  const given = [args.run, args.branch, args.pr].filter(value => value !== undefined)
  if (given.length > 1) throw new Error('Pass at most one of run, branch, and pr.')
  if (args.run !== undefined && (typeof args.run !== 'string' || !RUN.test(args.run.trim()))) {
    throw new Error('run must be a run id or a GitHub Actions run URL (…/actions/runs/<id>).')
  }
  if (args.branch !== undefined && (typeof args.branch !== 'string' || !BRANCH.test(args.branch))) {
    throw new Error('branch must be a branch name such as main or feature/x.')
  }
  if (args.pr !== undefined && (!Number.isInteger(args.pr) || args.pr < 1)) throw new Error('pr must be a pull request number.')
}

/**
 * The run id in a run argument.
 * @param run - a run id or a run URL.
 * @returns the id.
 */
export function runIdOf(run: string): string {
  const text = run.trim()
  return RUN.exec(text)?.[1] ?? text
}

/** One run as `gh run list` describes it. */
export interface RunInfo {
  readonly databaseId: number
  readonly workflowName: string
  readonly workflowDatabaseId: number
  readonly headBranch: string
  readonly headSha: string
  readonly status: string
  readonly conclusion: string
  readonly url: string
}

const FAILED = new Set(['failure', 'timed_out', 'startup_failure'])

const RUN_FIELDS = 'databaseId,workflowName,workflowDatabaseId,headBranch,headSha,status,conclusion,url'

const VERDICT_LABEL: Record<CiVerdict, string> = {
  'new': 'new',
  'on-main': 'already failing on the default branch',
  'elsewhere': 'also failing on other branches',
  'flaky': 'likely flaky',
}

/** The errors of one job, with their verdicts. */
export interface JobReport {
  readonly job: string
  readonly errors: ReadonlyArray<{ readonly error: CiError; readonly verdict: CiVerdict }>
  /** The job's last lines, when its log names no error. */
  readonly tail: readonly string[]
  /** Errors left out over the per-job limit. */
  readonly more: number
}

/** One failed run, read. */
export interface RunReport {
  readonly run: RunInfo
  /** What it was compared with, as a sentence. */
  readonly baseline: string
  readonly jobs: readonly JobReport[]
  /** Why its log could not be read, when it could not. */
  readonly note?: string
}

/**
 * The location and title of an error, as one line.
 * @param error - the error.
 * @returns `file:line title`, or the title alone.
 */
function errorLine(error: CiError): string {
  const where = error.file === undefined ? '' : `${error.file}${error.line === undefined ? '' : `:${String(error.line)}`} `
  return `${where}${error.title}`
}

/**
 * The model-facing text of a diagnosis.
 * @param head - the opening sentence.
 * @param reports - the failed runs.
 * @returns the text.
 */
export function formatDiagnosis(head: string, reports: readonly RunReport[]): string {
  const lines = [head]
  const counts = countVerdicts(reports)
  for (const report of reports) {
    const failedJobs = report.jobs.length
    lines.push('', `## ${report.run.workflowName} (run ${String(report.run.databaseId)}, ${report.run.conclusion}): ${String(failedJobs)} failed job${failedJobs === 1 ? '' : 's'}`)
    lines.push(report.baseline)
    if (report.note !== undefined) lines.push(report.note)
    for (const job of report.jobs) {
      lines.push('', `### ${job.job}`)
      for (const { error, verdict } of job.errors) {
        lines.push(`- ${VERDICT_LABEL[verdict]}: ${errorLine(error)}`)
        for (const detail of error.detail) lines.push(`    ${detail}`)
      }
      if (job.more > 0) lines.push(`- … ${String(job.more)} more errors in this job.`)
      if (job.errors.length === 0) lines.push('No error line was recognized; the job\'s last lines:', '~~~text', ...job.tail, '~~~')
    }
  }
  const total = counts.new + counts['on-main'] + counts.elsewhere + counts.flaky
  if (total > 0) {
    lines.push('', `Errors: ${String(counts.new)} new, ${String(counts['on-main'])} already failing on the default branch, ${String(counts.elsewhere)} also failing on other branches, ${String(counts.flaky)} likely flaky.`)
  }
  lines.push('Whole log of a run: gh run view <run> --log-failed.')
  return lines.join('\n')
}

/**
 * Count the errors by verdict.
 * @param reports - the failed runs.
 * @returns the counts.
 */
export function countVerdicts(reports: readonly RunReport[]): Record<CiVerdict, number> {
  const counts: Record<CiVerdict, number> = { 'new': 0, 'on-main': 0, 'elsewhere': 0, 'flaky': 0 }
  for (const report of reports) {
    for (const job of report.jobs) for (const { verdict } of job.errors) counts[verdict] += 1
  }
  return counts
}

/** Thrown when a `gh` or `git` command does not give what the diagnosis needs. */
class CommandFailed extends Error {}

const SECTION = `## ci_doctor\n${[
  'When GitHub Actions fails on a branch or pull request, call ci_doctor before reading any CI log.',
  'It reads only the failed jobs of the newest commit (the current branch by default; or pass branch, pr, or a run id or URL),',
  'and lists each error with its test, file, and line, marked new, already failing on the default branch, failing on other branches too, or likely flaky.',
  'Fix the new ones; report the others instead of chasing them. It needs the GitHub CLI (gh) signed in.',
].join(' ')}`

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>

  ctx.systemPrompt.section({
    name: 'tool:ci_doctor',
    order: ctx.systemPrompt.getSectionOrder('TOOL_CI_DOCTOR'),
    text: SECTION,
  })

  /** Run one command and return its whole output; reads the spill file when the shell cut it. */
  const run = async (exec: ToolExecution, shell: ShellKind, args: CiDoctorArgs, step: string, command: string): Promise<string> => {
    const result = await runNestedShell(ctx, exec, shell, `ci:${step}`, {
      command,
      description: command,
      timeoutMs: settings.timeoutMs,
      workdir: args.workdir,
    })
    if (result.isError) throw new CommandFailed(`\`${command}\` did not run: ${result.error.message}`)
    const value = result.value as unknown as NestedShellValue
    if (value.kind === 'background') throw new CommandFailed(`\`${command}\` moved to the background as job ${value.jobId}; raise timeoutMs.`)
    if (value.timedOut) throw new CommandFailed(`\`${command}\` timed out.`)
    if (value.exitCode !== 0) {
      const said = [value.stderr.text, value.stdout.text].map(text => text.trim()).filter(text => text.length > 0).join('\n')
      throw new CommandFailed(`\`${command}\` exited ${String(value.exitCode)}${said.length > 0 ? `:\n${said.split('\n').slice(-10).join('\n')}` : '.'}`)
    }
    const spill = value.stdout.spillPath
    const fs = ctx.get('fs')
    if (spill === undefined || fs === undefined) return value.stdout.text
    return await readSmallText(fs, spill, { cwd: '/', maxBytes: settings.maxLogBytes, signal: exec.signal }) ?? value.stdout.text
  }

  const json = async <T>(exec: ToolExecution, shell: ShellKind, args: CiDoctorArgs, step: string, command: string): Promise<T> => {
    const text = await run(exec, shell, args, step, command)
    try {
      return JSON.parse(text) as T
    } catch {
      throw new CommandFailed(`\`${command}\` did not print JSON: ${text.trim().slice(0, 200)}`)
    }
  }

  ctx.tools.register(defineTool({
    name: 'ci_doctor',
    description: 'Why GitHub Actions failed on a branch, PR, or run: only the failed jobs\' errors, each with its test, file, and line, marked new, already failing on the default branch, or likely flaky. Uses the gh CLI.',
    parameters: {
      run: { type: 'string', description: 'A run id or run URL to read instead of the newest commit\'s failed runs.' },
      branch: { type: 'string', description: 'The branch whose newest commit to read. Default the current branch.' },
      pr: { type: 'integer', description: 'A pull request number; its head branch is read.' },
      workdir: { type: 'string', description: 'The folder inside the repository to run gh in; relative to the workspace.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', required: true, enum: ['failed', 'passed', 'running', 'none'] },
          counts: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
              'new': { type: 'integer', required: true },
              'on-main': { type: 'integer', required: true },
              'elsewhere': { type: 'integer', required: true },
              'flaky': { type: 'integer', required: true },
            },
          },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { run: runArg, branch, pr } = args as CiDoctorArgs
      const target = runArg === undefined ? branch ?? (pr === undefined ? undefined : `PR #${String(pr)}`) : `run ${runIdOf(runArg)}`
      return { card: 'generic', title: `ci_doctor${target === undefined ? '' : `: ${target}`}`, kind: 'execute' }
    },
    async execute(args: CiDoctorArgs, exec): Promise<CiDoctorValue> {
      validateCiDoctorArgs(args)
      const shell = pickShell(ctx, exec, settings.shell)
      try {
        return await diagnose(exec, shell, args)
      } catch (error) {
        if (!(error instanceof CommandFailed)) throw error
        throw new Error(`ci_doctor could not read the runs: ${error.message}\nIt needs the GitHub CLI (gh), signed in (gh auth login), in a clone of a GitHub repository.`)
      }
    },
  }))

  const diagnose = async (exec: ToolExecution, shell: ShellKind, args: CiDoctorArgs): Promise<CiDoctorValue> => {
    const empty: Record<CiVerdict, number> = { 'new': 0, 'on-main': 0, 'elsewhere': 0, 'flaky': 0 }
    let failed: RunInfo[]
    let head: string
    if (args.run === undefined) {
      const branch = await branchOf(exec, shell, args)
      const runs = await json<RunInfo[]>(exec, shell, args, 'list', `gh run list --branch ${branch} --limit ${String(settings.listRuns)} --json ${RUN_FIELDS}`)
      const sha = runs[0]?.headSha
      if (sha === undefined) return { status: 'none', counts: empty, text: `No GitHub Actions runs on ${branch}.` }
      const latest = new Map<number, RunInfo>()
      for (const item of runs.filter(entry => entry.headSha === sha)) {
        if (!latest.has(item.workflowDatabaseId)) latest.set(item.workflowDatabaseId, item)
      }
      const current = [...latest.values()]
      failed = current.filter(item => FAILED.has(item.conclusion))
      const running = current.filter(item => item.status !== 'completed')
      const where = `${branch} at ${sha.slice(0, 7)}`
      if (failed.length === 0) {
        if (running.length > 0) {
          return { status: 'running', counts: empty, text: `CI on ${where}: nothing failed yet; still running: ${running.map(item => item.workflowName).join(', ')}.` }
        }
        return { status: 'passed', counts: empty, text: `CI on ${where}: all ${String(current.length)} workflows passed.` }
      }
      head = `CI on ${where}: ${String(failed.length)} of ${String(current.length)} workflows failed (${failed.map(item => item.workflowName).join(', ')})`
        + `${running.length > 0 ? `; still running: ${running.map(item => item.workflowName).join(', ')}` : ''}.`
    } else {
      const id = runIdOf(args.run)
      const one = await json<RunInfo>(exec, shell, args, 'view', `gh run view ${id} --json ${RUN_FIELDS}`)
      failed = [one]
      head = `CI run ${id} (${one.workflowName}) on ${one.headBranch} at ${one.headSha.slice(0, 7)}: ${one.conclusion || one.status}.`
    }
    const repo = await json<{ defaultBranchRef: { name: string } }>(exec, shell, args, 'repo', 'gh repo view --json defaultBranchRef')
    const reports: RunReport[] = []
    for (const item of failed.slice(0, settings.maxRuns)) {
      reports.push(await readRun(exec, shell, args, item, repo.defaultBranchRef.name))
    }
    if (failed.length > settings.maxRuns) head += ` The first ${String(settings.maxRuns)} are read; pass run for another.`
    const counts = countVerdicts(reports)
    return { status: 'failed', counts, text: formatDiagnosis(head, reports) }
  }

  const branchOf = async (exec: ToolExecution, shell: ShellKind, args: CiDoctorArgs): Promise<string> => {
    let branch = args.branch
    if (branch === undefined && args.pr !== undefined) {
      branch = (await json<{ headRefName: string }>(exec, shell, args, 'pr', `gh pr view ${String(args.pr)} --json headRefName`)).headRefName
    }
    branch ??= (await run(exec, shell, args, 'branch', 'git rev-parse --abbrev-ref HEAD')).trim()
    if (branch === 'HEAD' || !BRANCH.test(branch)) throw new CommandFailed(`the checkout is not on a branch (${branch}); pass branch, pr, or run.`)
    return branch
  }

  const failedLog = async (exec: ToolExecution, shell: ShellKind, args: CiDoctorArgs, id: number): Promise<string> =>
    await run(exec, shell, args, `log:${String(id)}`, `gh run view ${String(id)} --log-failed`)

  const signaturesOf = async (exec: ToolExecution, shell: ShellKind, args: CiDoctorArgs, ids: readonly number[]): Promise<Set<string>> => {
    const found = new Set<string>()
    for (const id of ids) {
      for (const job of splitJobs(await failedLog(exec, shell, args, id))) {
        for (const error of extractErrors(job.lines, 0)) found.add(signature(error))
      }
    }
    return found
  }

  const readRun = async (
    exec: ToolExecution, shell: ShellKind, args: CiDoctorArgs, item: RunInfo, defaultBranch: string,
  ): Promise<RunReport> => {
    if (item.conclusion === 'startup_failure') {
      return {
        run: item,
        baseline: 'Not compared: the workflow never started.',
        jobs: [],
        note: `The workflow could not start, so it has no jobs or logs: its file, its trigger, or the repository's Actions permissions are wrong. ${item.url}`,
      }
    }
    const log = await failedLog(exec, shell, args, item.databaseId)
    const others = await json<RunInfo[]>(
      exec, shell, args, `base:${String(item.databaseId)}`,
      `gh run list --workflow ${String(item.workflowDatabaseId)} --limit ${String(settings.listRuns)} --json ${RUN_FIELDS}`,
    )
    const done = others.filter(other => other.status === 'completed' && other.databaseId !== item.databaseId)
    const main = done.find(other => other.headBranch === defaultBranch)
    let onMain = new Set<string>()
    let elsewhere = new Set<string>()
    let baseline: string
    if (main !== undefined) {
      if (FAILED.has(main.conclusion)) {
        onMain = await signaturesOf(exec, shell, args, [main.databaseId])
        baseline = `Its latest run on ${defaultBranch} failed too (run ${String(main.databaseId)}); errors seen there are marked.`
      } else {
        baseline = `Its latest run on ${defaultBranch} ended ${main.conclusion} (run ${String(main.databaseId)}).`
      }
    } else {
      const failures = done
        .filter(other => other.headBranch !== item.headBranch && FAILED.has(other.conclusion) && other.conclusion !== 'startup_failure')
        .slice(0, settings.baselineRuns)
      elsewhere = await signaturesOf(exec, shell, args, failures.map(other => other.databaseId))
      baseline = failures.length === 0
        ? `It has not run on ${defaultBranch} or failed on another branch recently, so nothing could be compared.`
        : `It has not run on ${defaultBranch}; compared with its latest failed runs on ${failures.map(other => other.headBranch).join(', ')}.`
    }
    const jobs = splitJobs(log).map((job): JobReport => {
      const errors = extractErrors(job.lines, settings.detailLines)
      return {
        job: job.job,
        errors: errors.slice(0, settings.maxErrorsPerJob).map(error => ({ error, verdict: classify(error, onMain, elsewhere) })),
        tail: errors.length === 0 ? job.lines.filter(line => line.trim().length > 0).slice(-settings.tailLines) : [],
        more: Math.max(0, errors.length - settings.maxErrorsPerJob),
      }
    })
    return {
      run: item,
      baseline,
      jobs,
      ...jobs.length === 0 ? { note: 'Its failed-job log is empty; GitHub may still be writing it, or the run was cancelled.' } : {},
    }
  }
}
