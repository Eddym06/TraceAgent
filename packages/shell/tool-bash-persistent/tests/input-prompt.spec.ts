import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@eddym06/traceagent-session'
import AgentRegistry from '@eddym06/traceagent-agent'
import type { Agent } from '@eddym06/traceagent-agent'
import TerminalSessionService from '@eddym06/traceagent-terminal'
import type {
  TerminalBackendSession,
  TerminalInputOwner,
  TerminalSendOperation,
  TerminalSendRequest,
  TerminalSendResult,
  TerminalSessionStatus,
  TerminalSignal,
  TerminalWaitReason,
} from '@eddym06/traceagent-terminal'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import * as ToolBashPersistent from '@eddym06/traceagent-tool-bash-persistent'
import { unsupportedInbox } from '@eddym06/traceagent-agent-loop-testkit'

const contexts: Context[] = []
let callNumber = 0

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

interface Markers { start: string; end: string }

/** One scripted settle: text appended to scrollback and the send's wait facts. */
interface Step {
  output: (markers: Markers) => string
  waitReason?: TerminalWaitReason
  inputOwner?: TerminalInputOwner
  /** Settle only when the send's signal aborts. */
  untilAbort?: boolean
  /** Also hand the output back as the send's streamed delta. */
  streamed?: boolean
  /** Text that reaches the scrollback only after the send settled. */
  late?: string
}

class ScriptedSession implements TerminalBackendSession {
  readonly motd = 'ta> '
  readonly pid = 7
  scrollback = ''
  markers: Markers = { start: '', end: '' }
  signals: TerminalSignal[] = []
  closed: string[] = []
  status: () => TerminalSessionStatus = () => ({ kind: 'running' })

  constructor(private readonly steps: Step[], private readonly signalFails = false) {}

  startSend(request: TerminalSendRequest): TerminalSendOperation {
    if (request.text.startsWith('stty -echo')) return this.settled({ viewport: this.motd, waitReason: 'stdin_read', sessionStatus: this.status(), truncated: false })
    const start = /__TA_PERSISTENT_BASH_START_[^_]+(?:-[^_]+)*__/.exec(request.text)?.[0]
    const end = /__TA_PERSISTENT_BASH_END_[^:]+:/.exec(request.text)?.[0]
    if (start !== undefined && end !== undefined) this.markers = { start, end }
    const step = this.steps.shift() ?? { output: () => '' }
    const settle = (): TerminalSendResult => {
      const output = step.output(this.markers)
      this.scrollback += output
      const late = step.late
      if (late !== undefined) setTimeout(() => { this.scrollback += late }, 5)
      return {
        viewport: output,
        waitReason: step.waitReason ?? 'stdin_read',
        ...step.inputOwner === undefined ? {} : { inputOwner: step.inputOwner },
        sessionStatus: this.status(),
        truncated: false,
      }
    }
    if (step.untilAbort !== true) return this.settled(settle(), step.streamed === true)
    const done = new Promise<TerminalSendResult>((resolve) => {
      request.signal?.addEventListener('abort', () => { resolve(settle()) }, { once: true })
    })
    return { done, readOutput: () => ({ delta: '', truncated: false }), cancel: () => false }
  }

  read() {
    const lines = this.scrollback.split('\n')
    return { text: this.scrollback, totalLines: lines.length, lineBegin: 0, lineEnd: lines.length, truncated: false }
  }

  signal(signal: TerminalSignal) {
    this.signals.push(signal)
    return this.signalFails
      ? Promise.reject(new Error('no foreground group'))
      : Promise.resolve({ delivered: true as const, targetPgid: 42 })
  }

  async close(reason: string) {
    this.closed.push(reason)
    this.status = () => ({ kind: 'exited', exitCode: 0, signal: null })
  }

  private settled(result: TerminalSendResult, streamed = false): TerminalSendOperation {
    const delta = streamed ? result.viewport : ''
    return { done: Promise.resolve(result), readOutput: () => ({ delta, truncated: false }), cancel: () => false }
  }
}

function owner(ctx: Context): Agent {
  const id = SessionId(`input-prompt-owner-${++callNumber}`)
  const scope = ctx.plugin(() => {})
  const value: Agent = {
    id,
    options: {},
    session: Session.create(id, [], { version: SESSION_FORMAT_VERSION, id, createdAt: 0, isSeeded: false, cwd: '/w' }),
    inbox: unsupportedInbox(),
    status: 'idle',
    ctx: scope.ctx,
    send: () => {},
    followup: () => {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    inject: () => {},
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  ctx.agents.register(value)
  return value
}

async function run(steps: Step[], options: { signalFails?: boolean; timeoutMs?: number } = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(TerminalSessionService)
  const session = new ScriptedSession(steps, options.signalFails)
  ctx.terminals.registerBackend({ type: 'stub', spawn: async () => session })
  await ctx.plugin(ToolBashPersistent, { backendType: 'stub', timeoutMs: options.timeoutMs ?? 5_000 })
  const result = await ctx.tools.execute({
    signal: new AbortController().signal,
    callId: ToolCallId(`input-prompt-${callNumber}`),
    name: 'bash',
    arguments: { command: 'apt install thing' },
    agent: owner(ctx),
  })
  const text = result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
  return { text, session }
}

const asked: Step = {
  output: m => `${m.start}\nInstall it? [Y/n] `,
  inputOwner: 'program',
}
const NOTICE = '[input requested] A program is waiting for terminal input. Its last line: "Install it? [Y/n]". '
  + 'This bash tool cannot answer prompts, so the command was interrupted with SIGINT.'
const RESET = 'The persistent bash shell was reset'

describe('tool-bash-persistent input prompts', () => {
  it('interrupts a program prompt once and keeps the shell when the command then ends', async () => {
    const { text, session } = await run([asked, { output: m => `^C\n${m.end}130\nta> ` }])
    expect(session.signals).toEqual(['SIGINT'])
    expect(session.closed).toEqual([])
    expect(text).toContain('Install it? [Y/n] ^C\n[Command finished with exit code 130]\n')
    expect(text).toContain(NOTICE)
    expect(text).not.toContain(RESET)
  })

  it('keeps the shell when the interrupt returns its prompt without the end marker', async () => {
    const { text, session } = await run([asked, { output: () => '^C\nta> ', inputOwner: 'shell' }])
    expect(session.closed).toEqual([])
    expect(text).toContain('Install it? [Y/n] ^C\nta> \n')
    expect(text).toContain(NOTICE)
  })

  it('quotes the retained scrollback when the settled send carried no output', async () => {
    const { text } = await run([
      { output: m => `${m.start}\nInstall it? [Y/n] ` , waitReason: 'inferred_idle' },
      { output: () => '', inputOwner: 'program' },
      { output: () => '\nta> ', inputOwner: 'shell' },
    ])
    expect(text).toContain(NOTICE)
  })

  it('resets the shell when the program keeps the terminal after the interrupt', async () => {
    const { text, session } = await run([asked, { output: () => '\nStill there? ', inputOwner: 'program' }])
    expect(session.signals).toEqual(['SIGINT'])
    expect(session.closed).toHaveLength(1)
    expect(text).toContain(NOTICE)
    expect(text).toContain(RESET)
  })

  it('resets the shell when the interrupt cannot be delivered', async () => {
    const { text, session } = await run([asked], { signalFails: true })
    expect(session.closed).toHaveLength(1)
    expect(text).toContain(NOTICE)
    expect(text).toContain(RESET)
  })

  it('names the interrupted prompt when the command then times out', async () => {
    const { text } = await run([asked, { output: () => '^C\n', waitReason: 'timeout', untilAbort: true }], { timeoutMs: 200 })
    expect(text).toContain('Your command timed out')
    expect(text).toContain('[Command timed out or OOM]\n' + NOTICE)
    expect(text).toContain(RESET)
  })

  it('names the prompt that reaches the terminal after the program started reading', async () => {
    const { text, session } = await run([
      { output: m => `${m.start}\n`, inputOwner: 'program', late: 'Install it? [Y/n] ' },
      { output: m => `^C\n${m.end}130\nta> ` },
    ])
    expect(session.signals).toEqual(['SIGINT'])
    expect(text).toContain(NOTICE)
  })

  it('names a streamed prompt without the command markers', async () => {
    const { text } = await run([
      { output: m => `${m.start}\nInstall it? [Y/n] `, inputOwner: 'program', streamed: true },
      { output: m => `^C\n${m.end}130\nta> ` },
    ])
    expect(text).toContain(NOTICE)
  })

  it('says no prompt was printed when none reaches the terminal', async () => {
    const { text, session } = await run([
      { output: m => `${m.start}\n`, inputOwner: 'program' },
      { output: m => `^C\n${m.end}130\nta> ` },
    ])
    expect(session.signals).toEqual(['SIGINT'])
    expect(text).toContain('[input requested] A program is waiting for terminal input and printed no prompt.')
    expect(text).not.toContain('Its last line')
  })
})
