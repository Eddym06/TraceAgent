/**
 * Model-facing tools over the EnvyClock vault (`ctx.envyclock`): ask the user
 * for values, see which ones exist, use them in a command or a web request, and
 * delete them. The tools take and return value names; the plain values go from
 * the vault to a child process's environment or to the wire.
 * @module @eddym06/traceagent-tool-envyclock
 */

import { FiberState } from '@eddym06/cordis'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent } from '@eddym06/traceagent-agent'
import type { EnvyClockEntryInfo, EnvyClockFileCheck, EnvyClockOutcome } from '@eddym06/traceagent-envyclock'
import { boundContextSummary, createUserMessage } from '@eddym06/traceagent-llm'
import type { TextBlock } from '@eddym06/traceagent-llm'
import type { UserMessage } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-shell-env'
import type {} from '@eddym06/traceagent-system-prompt'
import { pickShell, runNestedShell } from '@eddym06/traceagent-tool-run-chain'
import type { NestedShellValue } from '@eddym06/traceagent-tool-run-chain'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-user-approval'
import { planRequest, sendRequest } from './http.ts'
import type { HttpAnswer, HttpPlan } from './http.ts'
import { meaningOf, SERVICE_IDS, serviceTest, verdictOf } from './services.ts'

export const name = 'tool-envyclock'
export const inject = ['tools', 'systemPrompt', 'envyclock', 'shellEnv']

/** Plugin config. */
export interface Config {
  /** Shell tool `envyclock_run` uses; `auto` picks `bash` when the agent has it and `pwsh` otherwise. */
  shell?: 'auto' | 'bash' | 'pwsh'
  /** Time limit of an `envyclock_http` request that names none, in milliseconds. */
  requestTimeoutMs?: number
  /** Bytes of an `envyclock_http` response body returned to the model. */
  maxResponseBytes?: number
}

export const Config: z<Config> = z.object({
  shell: z.union(['auto', 'bash', 'pwsh'] as const).default('auto'),
  requestTimeoutMs: z.number().min(1).default(60_000),
  maxResponseBytes: z.number().step(1).min(1).default(32_000),
})

const SECTION = `## EnvyClock\n${[
  'EnvyClock holds API keys, passwords, tokens, and other personal values. You can use them and never see them.',
  '- When a task needs such a value, call envyclock_request: the user gets a form, you go on with the rest of the work, and a message tells you the names of what was saved. Ask for everything the task needs in one form. Never ask for a value in the chat.',
  '- Use a value with envyclock_http for a web request (write <<NAME>> where it goes) or envyclock_run for a command, which receives it as an environment variable: $NAME in bash, $env:NAME in PowerShell. Prefer envyclock_http when one request is enough, because the value then reaches only the host the user approved.',
  '- Programs read the value from their environment, so write code that reads process.env.NAME or its equivalent, and start the program with envyclock_run.',
  '- Results show [EnvyClock:NAME] where a value was hidden. Never try to print, encode, copy, or save a value.',
  '- In .env files the same labels stand for the secret values. Read and edit those files with the file tools: rename, move, or remove lines freely and keep each label exactly as it is, because the real value is written in its place. A label works only as the value of NAME= in a .env file. Create such a file only when the project reads one, and make sure Git ignores it.',
  '- When a key fails or a .env file looks wrong, call envyclock_env_check, which names the problem without showing the value, then envyclock_test, which asks the service. Fix what you can with an edit; when the value itself is wrong, call envyclock_request with the same name and say in problem what is wrong with it.',
  '- If a service rejects a value, call envyclock_request with the same name so the user can replace it.',
].join('\n')}`

/** Response headers worth the model's attention. */
const SHOWN_HEADER = /^(?:content-type|location|retry-after|www-authenticate|x-request-id)$/

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const

/** Names as a sentence lists them. */
function listed(names: readonly string[]): string {
  return names.join(', ')
}

function requireAgent(exec: ToolExecution): Agent {
  if (exec.agent === undefined) throw new Error('EnvyClock tools need an agent session')
  return exec.agent
}

function infoLine(info: EnvyClockEntryInfo): string {
  const reach = info.hosts.length === 0 ? 'no hosts approved for envyclock_http' : `envyclock_http may send it to ${listed(info.hosts)}`
  const commands = info.commands === 'allow' ? 'commands may use it without asking' : 'the user is asked before a command uses it'
  return `- ${info.name} (${info.scope}): ${info.label}. ${info.purpose} [${reach}; ${commands}; updated ${info.updatedAt.slice(0, 10)}]`
}

/** One finding, with the way to put it right. */
function problemLine(problem: EnvyClockFileCheck['problems'][number]): string {
  const place = problem.line === 0 ? problem.variable : `${problem.variable} (line ${String(problem.line)})`
  const remedy = problem.repair !== undefined
    ? `; write ${problem.repair} in place of its label to repair it`
    : problem.remedy === 'user' ? '; only the user has the right value' : ''
  return `${place}: ${problem.problem}${remedy}`
}

function checkText({ file, leftOutOfGit, problems }: { file: string; leftOutOfGit: boolean; problems: readonly string[] }): string {
  const lines = [
    ...leftOutOfGit ? [] : ['Git would commit this file; add it to .gitignore, and if it was already committed, the user should replace its keys'],
    ...problems,
  ]
  return lines.length === 0 ? `${file}: nothing wrong` : [`${file}:`, ...lines.map(line => `- ${line}`)].join('\n')
}

/** What the agent is told when the user, or a failure, ended a form. */
function endingText(names: readonly string[], outcome: Exclude<EnvyClockOutcome, { kind: 'closed' }>): string {
  switch (outcome.kind) {
    case 'declined':
      return `The user declined to give ${listed(names)}. Do not ask again for the same thing; continue without it or explain what cannot be done.`
    case 'failed':
      return `The EnvyClock form for ${listed(names)} failed: ${outcome.message}. `
        + (outcome.answered ? 'The user had answered it, so tell them what went wrong before you ask again.' : 'Ask again with envyclock_request if you still need it.')
    case 'saved':
      return [
        outcome.saved.length === 0
          ? `The user submitted the form for ${listed(names)}, and nothing was saved.`
          : `The user saved ${listed(outcome.saved.map(info => info.name))} in EnvyClock. Use it with envyclock_run or envyclock_http, and go on with the work that needed it.`,
        outcome.skipped.length === 0 ? '' : `Left empty by the user: ${listed(outcome.skipped)}.`,
        outcome.memoryProblem === undefined
          ? ''
          : `The memory note that lists stored values could not be updated: ${outcome.memoryProblem}`,
      ].filter(line => line !== '').join('\n')
  }
}

/** A notice about a form, as the agent and the collapsed transcript row show it. */
function formNotice(text: string, summary: string): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'plugin', plugin: name, form: 'notice', summary: boundContextSummary(summary) },
  })
}

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>

  ctx.systemPrompt.section({
    name: 'tool:envyclock',
    order: ctx.systemPrompt.getSectionOrder('TOOL_BASH'),
    text: SECTION,
  })

  /** Tell the agent how a form ended; a closed one was reported by whoever closed it. */
  const report = (agent: Agent, names: readonly string[], outcome: EnvyClockOutcome): void => {
    // While the application shuts down, an agent may already be without its inbox.
    if (outcome.kind === 'closed' || ctx.fiber.state !== FiberState.ACTIVE) return
    const message = formNotice(endingText(names, outcome), `EnvyClock form ${outcome.kind}: ${listed(names)}`)
    // Only something the user did opens a turn. A form that broke on its own, as when the application
    // closes, waits for the next one.
    if (agent.status === 'idle' && (outcome.kind !== 'failed' || outcome.answered)) agent.followup(message)
    else agent.inject(message)
  }

  // A message the user sends takes the place of the form they left open. The notice enters the inbox
  // while the message does, so both reach the model in the same step.
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (message.source.kind !== 'user') return
    const closed = ctx.envyclock.close(agent).flat()
    if (closed.length === 0) return
    agent.inject(formNotice(
      `The user sent a message instead of answering the EnvyClock form for ${listed(closed)}, so the form is closed and nothing was saved. `
      + 'Attend to the message first; ask again with envyclock_request if you still need the values.',
      `EnvyClock form closed: ${listed(closed)}`,
    ))
  })

  // Injected, not woken: whoever reopened the session decides when the agent goes on.
  ctx.on('agent/created', ({ agent }) => {
    const lost = ctx.envyclock.takeLost(agent)
    if (lost.length === 0) return
    agent.inject(formNotice(
      `The EnvyClock form for ${listed(lost)} is gone because the session was closed while it waited; nothing was saved from it. `
      + 'Ask again with envyclock_request if you still need the values.',
      `EnvyClock form lost: ${listed(lost)}`,
    ))
  })

  /**
   * Put one use of stored values in front of the user. The question is graded
   * high risk, so no preset or autonomy level answers it for them.
   */
  const confirm = async (
    exec: ToolExecution, agent: Agent, question: { readonly reason: string; readonly reasonCode: string; readonly reversible?: false },
  ): Promise<void> => {
    const approval = ctx.get('approval')
    const outcome = approval === undefined
      ? 'unavailable'
      : await approval.request({
        agent,
        toolName: exec.name,
        callId: exec.callId,
        ...question,
        risk: 'high',
        signal: exec.signal,
      })
    if (outcome === 'allowed-once') return
    throw new Error(outcome === 'rejected'
      ? 'the user, or a session that turns off approval questions, did not allow this use of the stored value; do not try another way to use it'
      : 'this use of the stored value needs the user\'s approval, and nobody answered')
  }

  /** Send a request whose failure, which may quote the filled-in address, is told without a value. */
  const send = async (plan: HttpPlan, values: ReadonlyMap<string, string>, signal: AbortSignal, timeoutMs: number): Promise<HttpAnswer> => {
    const timeout = AbortSignal.timeout(timeoutMs)
    try {
      return await sendRequest(plan, values, { maxBytes: settings.maxResponseBytes, signal: AbortSignal.any([signal, timeout]) })
    } catch (error) {
      if (timeout.aborted) throw new Error(`${plan.host} did not answer in time`)
      const cause = (error as Error).cause
      throw new Error(ctx.envyclock.mask(`the request to ${plan.host} failed: ${cause instanceof Error ? cause.message : (error as Error).message}`))
    }
  }

  ctx.tools.register(defineTool({
    name: 'envyclock_request',
    description: 'Ask the user for API keys, passwords, tokens, or other personal values through a private form. '
      + 'It returns at once: go on with the work that does not need the values, and a message tells you the names of what was saved, never the values. Use the same name again to replace a value or to approve another host for it.',
    parameters: {
      reason: { type: 'string', required: true, description: 'One or two sentences for the user, in their language: what you will do with these values.' },
      values: {
        type: 'array',
        required: true,
        description: 'The fields of the form. Put everything the task needs in one form.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Environment-variable name to use the value by, such as OPENAI_API_KEY.' },
            label: { type: 'string', required: true, description: 'Short field title in the user\'s language, such as "OpenAI API key".' },
            purpose: { type: 'string', required: true, description: 'One sentence in the user\'s language: what it is for and where to find it.' },
            hosts: { type: 'array', items: { type: 'string' }, description: 'Hosts envyclock_http may send it to, such as api.openai.com. The user sees and approves them. Name only the service the value belongs to.' },
            scope: { type: 'string', enum: ['workspace', 'global'], description: 'workspace (default): only this project. global: every project, for a personal account key.' },
            optional: { type: 'boolean', description: 'Whether the user may leave it empty.' },
            problem: { type: 'string', description: 'What is wrong with the value there is now, in the user\'s language, such as "Le falta 1 carácter". Shown on the field.' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', required: true, enum: ['pending'] },
          values: { type: 'array', required: true, items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `The user now has a form for ${listed(value.values)}. Go on with everything that does not need these values; a message tells you when the user `
          + 'answers, so do not wait for it, check on it, or ask in the chat. When nothing else is left, end your turn with a short note on what you are waiting for.',
      }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const { names, outcome } = await ctx.envyclock.request({
        agent,
        reason: args.reason,
        items: args.values.map(value => ({
          name: value.name,
          label: value.label,
          purpose: value.purpose,
          scope: value.scope ?? 'workspace',
          hosts: value.hosts ?? [],
          optional: value.optional ?? false,
          ...value.problem === undefined ? {} : { problem: value.problem },
        })),
      })
      void outcome.then((ending) => { report(agent, names, ending) })
      return { status: 'pending' as const, values: [...names] }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'envyclock_list',
    description: 'List the values stored in EnvyClock that this project can use: name, purpose, and what each may be used for. The values themselves are never shown.',
    parameters: {},
    output: {
      schema: { type: 'array', items: { type: 'string' } },
      render: (_args, lines) => [{ type: 'text', text: lines.length === 0 ? 'EnvyClock holds no values for this project.' : lines.join('\n') }],
    },
    async execute(_args, exec) {
      return (await ctx.envyclock.list(requireAgent(exec))).map(infoLine)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'envyclock_run',
    description: 'Run one shell command that needs stored values. Each named value is an environment variable of that command only. '
      + 'The user is asked first unless they already allowed the value in commands. Hidden values appear as [EnvyClock:NAME] in the output.',
    parameters: {
      command: { type: 'string', required: true, description: 'The command, in the shell the session uses. Refer to a value as $NAME in bash or $env:NAME in PowerShell.' },
      description: { type: 'string', required: true, description: 'What the command does, in 5-10 words (shown to the user).' },
      values: { type: 'array', required: true, items: { type: 'string' }, description: 'Names of the stored values this command needs, and no others.' },
      workdir: { type: 'string', description: 'Working directory; relative to the workspace.' },
      timeoutMs: { type: 'number', description: 'Time limit in milliseconds.' },
      run_in_background: { type: 'boolean', description: 'Return a job id immediately; read the output with job_output.' },
      service: { type: 'boolean', description: 'Start a server that stays up, in the background and without a time limit.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          output: { type: 'string', required: true },
          exitCode: { required: true, oneOf: [{ type: 'integer' }, { type: 'null' }] },
          jobId: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.output }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const names = [...new Set(args.values)]
      if (names.length === 0) throw new Error('name the stored values the command needs, or use the shell tool for a command that needs none')
      const shell = pickShell(ctx, exec, settings.shell)
      const entries = await ctx.envyclock.open(agent, names)
      const unasked = entries.filter(entry => entry.info.commands === 'ask').map(entry => entry.info.name)
      if (unasked.length > 0) {
        await confirm(exec, agent, { reason: `EnvyClock: use ${listed(unasked)} in a command`, reasonCode: 'envyclock.command' })
      }
      const endLoan = ctx.shellEnv.lend(exec, Object.fromEntries(entries.map(entry => [entry.info.name, entry.value])))
      try {
        const result = await runNestedShell(ctx, exec, shell, 'envyclock', {
          command: args.command,
          description: args.description,
          timeoutMs: args.timeoutMs,
          workdir: args.workdir,
          background: args.service === true ? 'service' : args.run_in_background === true ? 'job' : undefined,
        })
        if (result.isError) throw new Error(result.error.message)
        const value = result.value as unknown as NestedShellValue
        return {
          // Both shell tools render nothing but text.
          output: result.content.map(block => (block as TextBlock).text).join('\n'),
          exitCode: value.kind === 'foreground' ? value.exitCode : null,
          ...value.kind === 'background' ? { jobId: value.jobId } : {},
        }
      } finally {
        endLoan()
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'envyclock_http',
    description: 'Send one web request with stored values. Write <<NAME>> in the url path or query, a header, the body, or basic_auth, and the harness fills it in. '
      + 'Only hosts the user approved for the value receive it; another host asks the user first. Redirects are returned, not followed.',
    parameters: {
      method: { type: 'string', required: true, enum: [...HTTP_METHODS] },
      url: { type: 'string', required: true, description: 'Full https address.' },
      headers: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true },
            value: { type: 'string', required: true, description: 'Such as "Bearer <<OPENAI_API_KEY>>".' },
          },
        },
      },
      body: { type: 'string', description: 'Request body as text. Set the content-type header with it.' },
      basic_auth: {
        type: 'object',
        additionalProperties: false,
        properties: {
          username: { type: 'string', required: true },
          password: { type: 'string', required: true },
        },
        description: 'Login for HTTP Basic authentication; either field may hold <<NAME>>.',
      },
      timeoutMs: { type: 'number', description: 'Time limit in milliseconds.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'integer', required: true },
          headers: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: { name: { type: 'string', required: true }, value: { type: 'string', required: true } },
            },
          },
          body: { type: 'string', required: true },
          truncated: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => {
        const shown = value.headers.filter(header => SHOWN_HEADER.test(header.name))
        return [{
          type: 'text',
          text: [
            `HTTP ${String(value.status)}`,
            ...shown.map(header => `${header.name}: ${header.value}`),
            '',
            value.body,
            ...value.truncated ? ['[the rest of the body was cut]'] : [],
          ].join('\n'),
        }]
      },
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const plan = planRequest({
        method: args.method,
        url: args.url,
        headers: args.headers ?? [],
        ...args.body === undefined ? {} : { body: args.body },
        ...args.basic_auth === undefined ? {} : { basicAuth: args.basic_auth },
      })
      const entries = await ctx.envyclock.open(agent, plan.names)
      const unapproved = entries.filter(entry => !entry.info.hosts.includes(plan.host)).map(entry => entry.info.name)
      if (unapproved.length > 0) {
        await confirm(exec, agent, { reason: `EnvyClock: send ${listed(unapproved)} to ${plan.host}`, reasonCode: 'envyclock.host' })
      }
      const values = new Map(entries.map(entry => [entry.info.name, entry.value]))
      const answer = await send(plan, values, exec.signal, args.timeoutMs ?? settings.requestTimeoutMs)
      return { ...answer, headers: answer.headers.map(header => ({ ...header })) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'envyclock_env_check',
    description: 'Check the .env files of the project without showing a value: spaces and quotes that slipped in, missing or extra characters, '
      + 'a key of another service, two keys swapped, repeated, empty, or missing variables, and whether Git leaves the file out.',
    parameters: {},
    output: {
      schema: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            file: { type: 'string', required: true },
            leftOutOfGit: { type: 'boolean', required: true },
            problems: { type: 'array', required: true, items: { type: 'string' } },
          },
        },
      },
      render: (_args, files) => [{ type: 'text', text: files.length === 0 ? 'The project has no .env file.' : files.map(checkText).join('\n\n') }],
    },
    async execute(_args, exec) {
      return (await ctx.envyclock.checkEnvFiles(requireAgent(exec))).map(file => ({
        file: file.name, leftOutOfGit: file.leftOutOfGit, problems: file.problems.map(problemLine),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'envyclock_test',
    description: 'Ask a service whether it accepts a stored key or one of a .env file, with a request that only reads and costs nothing. '
      + 'It tells an expired, a revoked, a mistyped, and a limited key apart. The user is asked first unless they approved the service for the value.',
    parameters: {
      name: { type: 'string', required: true, description: 'Name of the value: the text after "EnvyClock:" in its label.' },
      service: { type: 'string', enum: [...SERVICE_IDS], description: 'The service, when the name does not tell.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          service: { type: 'string', required: true },
          verdict: { type: 'string', required: true, enum: ['works', 'expired', 'revoked', 'rejected', 'no-permission', 'limit', 'unclear'] },
          status: { type: 'integer', required: true },
        },
      },
      render: (args, value) => [{ type: 'text', text: `${args.name} at ${value.service} (HTTP ${String(value.status)}): ${meaningOf(value.verdict)}` }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const { id, template } = serviceTest(args.name, args.service)
      const plan = planRequest(template)
      const entries = await ctx.envyclock.open(agent, [args.name])
      if (entries.some(entry => !entry.info.hosts.includes(plan.host))) {
        await confirm(exec, agent, { reason: `EnvyClock: test ${args.name} with ${plan.host}`, reasonCode: 'envyclock.test' })
      }
      // The answer's body describes the user's account, so only what it says about the key goes on.
      const answer = await send(plan, new Map(entries.map(entry => ['KEY', entry.value])), exec.signal, settings.requestTimeoutMs)
      return { service: id, verdict: verdictOf(answer), status: answer.status }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'envyclock_forget',
    description: 'Delete a stored value for good, when the user asks for it. The user confirms the deletion.',
    parameters: {
      name: { type: 'string', required: true, description: 'Name of the stored value.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { deleted: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: `Deleted ${value.deleted} from EnvyClock.` }],
    },
    async execute(args, exec) {
      const agent = requireAgent(exec)
      const [entry] = await ctx.envyclock.open(agent, [args.name])
      await confirm(exec, agent, { reason: `EnvyClock: delete ${args.name}`, reasonCode: 'envyclock.forget', reversible: false })
      await ctx.envyclock.remove((entry as NonNullable<typeof entry>).info)
      return { deleted: args.name }
    },
  }))
}
