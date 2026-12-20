import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import Loader from '@eddym06/cordis-plugin-loader'
import Include from '@eddym06/cordis-plugin-include'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@eddym06/traceagent-session'
import AgentRegistry from '@eddym06/traceagent-agent'
import type { Agent } from '@eddym06/traceagent-agent'
import TerminalSessionService from '@eddym06/traceagent-terminal'
import * as TerminalLocal from '@eddym06/traceagent-terminal-bash'
import SandboxProvider from '@eddym06/traceagent-sandbox'
import type { ConfinedArgv, SandboxPolicy } from '@eddym06/traceagent-sandbox'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import * as ToolBashPersistent from '@eddym06/traceagent-tool-bash-persistent'
import { unsupportedInbox } from '@eddym06/traceagent-agent-loop-testkit'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

class PassthroughSandbox extends SandboxProvider {
  confine(argv: readonly string[], _policy: SandboxPolicy): ConfinedArgv {
    return { argv: [...argv], enforcement: 'full', denialSignatures: [], runnerFailureRules: [] }
  }
}

function agent(ctx: Context, cwd: string): Agent {
  const id = SessionId('persistent-bash-loader-agent')
  const scope = ctx.plugin(() => {})
  const session = Session.create(id, [], {
    version: SESSION_FORMAT_VERSION, id, createdAt: 0, cwd, isSeeded: false,
  })
  const value: Agent = {
    id,
    options: {},
    session,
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

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

const suite = process.platform === 'linux' || process.platform === 'darwin' ? describe : describe.skip

suite('persistent Bash through a real cordis.yml Loader composition', () => {
  it('preserves cwd and environment across calls', async () => {
    root = await mkdtemp(join(tmpdir(), 'ta-persistent-bash-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@eddym06/traceagent-agent'",
      "- name: '@eddym06/traceagent-system-prompt'",
      "- name: '@eddym06/traceagent-tools'",
      "- name: '@eddym06/traceagent-terminal'",
      "- name: '@eddym06/traceagent-test-sandbox'",
      "- name: '@eddym06/traceagent-session-projection'",
      "- name: '@eddym06/traceagent-sandbox-policy'",
      '  config:',
      '    mode: danger-full-access',
      `    workspaceRoot: ${JSON.stringify(root)}`,
      "- name: '@eddym06/traceagent-subprocess-local'",
      "- name: '@eddym06/traceagent-terminal-bash'",
      '  config:',
      '    pollIntervalMs: 10',
      '    exactProbeAfterMs: 20',
      // The silence tier is pushed beyond the send bound, so no send below can
      // settle as inferred_idle: every case proves the controlled-prompt fast
      // path that the production defaults (3.5s silence) would otherwise mask.
      '    idleSilenceMs: 30000',
      '    handoffGraceMs: 100',
      '    scrollbackLines: 20000',
      '    timeoutMs: 2000',
      '    disposeGraceMs: 500',
      "- name: '@eddym06/traceagent-tool-bash-persistent'",
      '  config:',
      '    timeoutMs: 5000',
      '',
    ].join('\n'))

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['@eddym06/traceagent-agent', AgentRegistry],
      ['@eddym06/traceagent-system-prompt', SystemPrompt],
      ['@eddym06/traceagent-tools', ToolRuntime],
      ['@eddym06/traceagent-terminal', TerminalSessionService],
      ['@eddym06/traceagent-test-sandbox', PassthroughSandbox],
      ['@eddym06/traceagent-session-projection', SessionProjectionRegistry],
      ['@eddym06/traceagent-sandbox-policy', SandboxPolicyService],
      ['@eddym06/traceagent-subprocess-local', LocalSubprocessRuntime],
      ['@eddym06/traceagent-terminal-bash', TerminalLocal],
      ['@eddym06/traceagent-tool-bash-persistent', ToolBashPersistent],
    ])
    context.loader.internal = {
      version: 'v2',
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
        return modules.get(specifier)
      },
    } as unknown as NonNullable<typeof context.loader.internal>
    await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
    await context.loader.await()

    const owner = agent(context, root)
    const signal = new AbortController().signal
    const execute = (id: string, command: string) => context!.tools.execute({
      signal,
      callId: ToolCallId(id),
      name: 'bash',
      arguments: { command },
      agent: owner,
    })

    expect(context.tools.schemas().map(schema => schema.name)).toEqual(['bash'])
    await execute('state', 'export KEEP=loader; mkdir -p nested; cd nested')
    const observed = text(await execute('observe', 'printf "cwd=%s keep=%s\\n" "$PWD" "$KEEP"'))
    expect(observed).toContain(`cwd=${join(root, 'nested')} keep=loader`)
    expect(observed).not.toContain('TA_PERSISTENT_BASH')

    const multiline = text(await execute(
      'multiline',
      'value="line one"\nprintf "%s:%s\\n" "$value" "it\'s fine"',
    ))
    expect(multiline).toBe("line one:it's fine\n[Command finished with exit code 0]")
    expect(multiline).not.toContain('TA_PERSISTENT_BASH')

    const heredoc = text(await execute(
      'heredoc',
      "cat <<'EOF'\nalpha\nbeta\nEOF",
    ))
    expect(heredoc).toBe('alpha\nbeta\n[Command finished with exit code 0]')

    const pipeline = text(await execute(
      'pipeline',
      '{ sleep 0.1; printf "delayed\\n"; } | cat',
    ))
    expect(pipeline).toBe('delayed\n[Command finished with exit code 0]')

    // Every trailing newline is dropped before the status trailer.
    const trailing = text(await execute('trailing-newlines', 'printf "tail\\n\\n\\n"'))
    expect(trailing).toBe('tail\n[Command finished with exit code 0]')
    expect(text(await execute('nonzero', 'exit_code() { return 3; }; exit_code')))
      .toBe('[Command finished with exit code 3]')

    const large = text(await execute('large-output', 'seq 1 12050'))
    expect(large.startsWith('1\n2\n3\n')).toBe(true)
    expect(large).toContain('<response clipped>')
    expect(large).not.toContain('beginning of this command output was dropped')

    // A program that stops at a prompt is interrupted once, and the shell keeps
    // its state, so the next call runs as a command instead of being typed into it.
    // MacProcessInspector.isStdinWaiting() returns false on darwin, so stdin_read
    // prompt detection is exercised on Linux.
    if (process.platform === 'linux') {
      const prompted = text(await execute('prompt', 'python3 -c \'input("Continue? [y/N] ")\''))
      expect(prompted).toContain('Continue? [y/N]')
      expect(prompted).toContain('[input requested] A program is waiting for terminal input. Its last line: "Continue? [y/N]".')
      expect(prompted).toContain('interrupted with SIGINT')
      expect(prompted).not.toContain('next bash call starts from the workspace')
      expect(text(await execute('after-prompt', 'printf "keep=%s\\n" "$KEEP"')))
        .toBe('keep=loader\n[Command finished with exit code 0]')
    }

    // `exec` replaces the wrapper before its end marker prints; the seam's
    // stdin_read readiness is what returns the replacement shell's prompt
    // instead of spinning until the tool deadline.
    const execed = text(await execute('exec-replacement', 'exec bash --noprofile --norc -i'))
    expect(execed).toBe('ta> ')

    const exited = text(await execute('exit', 'exit'))
    expect(exited).toContain('next bash call starts from the workspace')
    expect(text(await execute('after-exit', 'printf "%s\\n" "$PWD"'))).toBe(`${root}\n[Command finished with exit code 0]`)
  }, 20_000)
})
