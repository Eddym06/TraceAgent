/**
 * Model-facing `env_doctor`: checks the machine's development setup in one call, through the
 * deployment's `pwsh` or `bash` tool, under the same sandbox and approvals as any command. It looks
 * hardest at what goes wrong on Windows: which copy of each tool runs, PATH entries, PowerShell's
 * execution policy, line endings, and long paths. It changes nothing.
 * @module @eddym06/traceagent-tool-env-doctor
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { runNestedShell } from '@eddym06/traceagent-tool-run-chain'
import type { NestedShellValue } from '@eddym06/traceagent-tool-run-chain'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import { diagnose, parseReport, SHELLS } from './report.ts'
import type { OsKind } from './report.ts'
import { bashScript, pwshScript } from './script.ts'
import type { Probe, ShellKind } from './script.ts'

export { diagnose, parseReport, SHELLS, versionOf } from './report.ts'
export type { Diagnosis, DiagnoseOptions, EolFile, OsKind, Report } from './report.ts'
export { bashScript, EOL_PATTERN, GIT_KEYS, pwshScript } from './script.ts'
export type { CheckPlan, Probe, ShellKind } from './script.ts'

export const name = 'tool-env-doctor'
export const inject = ['tools', 'systemPrompt']

/** Configuration for `env_doctor`. */
export interface Config {
  /** The shell tool the check runs in; `auto` takes `pwsh` when it is registered, otherwise `bash`. */
  shell?: 'auto' | ShellKind
  /** The programs looked for, with the first line of their version. */
  tools?: string[]
  /** Time limit for the check, in milliseconds. */
  timeoutMs?: number
  /** Most files listed for each line ending problem. */
  eolFiles?: number
}

/** The programs looked for by default. */
export const DEFAULT_TOOLS = [
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'git', 'python', 'python3', 'py', 'pip', 'uv',
  'java', 'dotnet', 'go', 'rustc', 'cargo', 'docker', 'make', 'cmake',
]

export const Config: z<Config> = z.object({
  shell: z.union(['auto', 'bash', 'pwsh']).default('auto'),
  tools: z.array(z.string()).default(DEFAULT_TOOLS),
  timeoutMs: z.natural().min(1).default(60_000),
  eolFiles: z.natural().min(1).default(10),
})

type Settings = Required<Config>

/** The arguments the model passes. */
export interface EnvDoctorArgs {
  readonly tools?: string[]
  readonly shell?: ShellKind
}

/** What a call returns. */
export interface EnvDoctorValue {
  readonly status: 'ok' | 'problems'
  readonly os: OsKind
  readonly problems: number
  readonly text: string
}

/** The guidance section the model reads. */
export const SECTION = `## env_doctor\n${[
  'When a command fails in a way that points at the machine rather than the code (a tool not found or the wrong version,',
  'a script PowerShell will not run, a path too long, line ending noise in a diff), or before you set up a project on Windows,',
  'call env_doctor once. It lists the version and place of each common tool and any other copies later on PATH,',
  'the shells, PATH entries that are missing, repeated, or quoted, PowerShell\'s execution policy, git\'s line ending settings',
  'and the files whose line endings are off, and whether Windows and git allow long paths. Pass `tools` for programs it does not',
  'look for by default. It changes nothing: a fix that needs the user\'s settings is theirs to make, so tell them what it found.',
].join(' ')}`

const VERSION_ARGS: Record<string, string> = { go: 'version', java: '-version' }
const TOOL_NAME = /^[A-Za-z0-9][\w.+-]{0,63}$/

/**
 * Check the arguments before anything runs.
 * @param args - the call arguments.
 */
export function validateEnvDoctorArgs(args: EnvDoctorArgs): void {
  if (args.tools !== undefined && (!Array.isArray(args.tools) || args.tools.length > 20 || !args.tools.every(tool => typeof tool === 'string' && TOOL_NAME.test(tool)))) {
    throw new Error('env_doctor: tools must be up to 20 program names, such as cargo or terraform')
  }
  const shell = args.shell as string | undefined
  if (shell !== undefined && shell !== 'bash' && shell !== 'pwsh') throw new Error('env_doctor: shell must be bash or pwsh')
}

/**
 * The programs one check looks for: the configured and asked-for tools with their version argument, then the shells.
 * @param tools - the tools, in order.
 * @returns the probes, each name once.
 */
export function probesFor(tools: readonly string[]): Probe[] {
  const probes = new Map<string, Probe>()
  for (const tool of tools.filter(item => TOOL_NAME.test(item))) probes.set(tool, { name: tool, versionArg: VERSION_ARGS[tool] ?? '--version' })
  for (const shell of SHELLS) if (!probes.has(shell)) probes.set(shell, { name: shell, versionArg: '' })
  return [...probes.values()]
}

async function runEnvDoctor(ctx: Context, exec: ToolExecution, args: EnvDoctorArgs, settings: Settings): Promise<EnvDoctorValue> {
  validateEnvDoctorArgs(args)
  const shell: ShellKind = args.shell ?? (settings.shell !== 'auto' ? settings.shell : ctx.tools.get('pwsh', exec.agent) === undefined ? 'bash' : 'pwsh')
  const asked = args.tools ?? []
  const tools = [...new Set([...settings.tools, ...asked])]
  const marker = `TAENV-${randomBytes(6).toString('hex')}`
  const plan = { probes: probesFor(tools), eolFiles: settings.eolFiles, marker }
  const result = await runNestedShell(ctx, exec, shell, 'env-doctor', {
    command: shell === 'bash' ? bashScript(plan) : pwshScript(plan),
    description: 'check the tools, PATH, shells, line endings, and long path settings of this machine; nothing is changed',
    timeoutMs: settings.timeoutMs,
  })
  if (result.isError) throw new Error(`env_doctor: the check could not run through ${shell}: ${result.error.message}`)
  const value = result.value as unknown as NestedShellValue
  if (value.kind === 'background') throw new Error(`env_doctor: the check moved to the background as job ${value.jobId}; read it with job_output.`)
  const report = parseReport(value.stdout.text, marker)
  if (report === undefined) {
    const said = [value.stderr.text, value.stdout.text].join('\n').trim().split('\n').slice(-5).join('\n')
    throw new Error(`env_doctor: ${shell} printed nothing the check could read${said === '' ? '.' : `:\n${said}`}`)
  }
  const { problems, text } = diagnose(report, { tools, asked, eolFiles: settings.eolFiles })
  return { status: problems.length === 0 ? 'ok' : 'problems', os: report.os, problems: problems.length, text }
}

/**
 * Register the `env_doctor` tool and its guidance.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Settings

  ctx.systemPrompt.section({
    name: 'tool:env_doctor',
    order: ctx.systemPrompt.getSectionOrder('TOOL_ENV_DOCTOR'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'env_doctor',
    description: 'Check this machine\'s development setup, with a focus on Windows: tool versions and copies on PATH, PATH entries, shells, '
      + 'PowerShell\'s execution policy, line endings, and long paths. Changes nothing.',
    parameters: {
      tools: { type: 'array', items: { type: 'string' }, description: 'More programs to look for, such as cargo or terraform; a missing one is a problem.' },
      shell: { type: 'string', enum: ['bash', 'pwsh'], description: 'The shell to check from; default pwsh when it is available.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          problems: { type: 'integer', required: true },
          os: { type: 'string', required: true, enum: ['windows', 'macos', 'linux'] },
          status: { type: 'string', required: true, enum: ['ok', 'problems'] },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { tools } = args as EnvDoctorArgs
      return { card: 'generic', title: `env_doctor${tools === undefined || tools.length === 0 ? '' : `: also ${tools.join(', ')}`}`, kind: 'execute' }
    },
    async execute(args: EnvDoctorArgs, exec) {
      return await runEnvDoctor(ctx, exec, args, settings)
    },
  }))
}
