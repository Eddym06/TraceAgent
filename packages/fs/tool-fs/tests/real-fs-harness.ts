/**
 * Shared fixture for the delete and replace_lines suites: the real tool stack over `LocalFileSystem`
 * in a private temporary directory, with the observation policy, a confining backend, or the
 * validation stack mounted on request. This helper lives outside the spec glob so importing it
 * registers no tests.
 */

import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { Context } from '@eddym06/cordis'
import { turnBoundaryProjectionDefinition } from '@eddym06/traceagent-agent-loop'
import EditValidation from '@eddym06/traceagent-edit-validation'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import type { FsBytesWriteOutcome, FsTarget, FsVersion, FsWriteIntent, FsWriteOutcome } from '@eddym06/traceagent-fs'
import { FsError } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import * as FsPolicy from '@eddym06/traceagent-fs-observation-policy'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { SessionId, SessionLogOffset } from '@eddym06/traceagent-session'
import type { SandboxExecutionPolicy, SandboxMode } from '@eddym06/traceagent-sandbox'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import * as ToolFs from '@eddym06/traceagent-tool-fs'

/** Which services the fixture mounts around the tool-fs plugin. */
export interface RealFsOptions {
  /** Mount `fs-observation-policy` (read-before-mutate, version guards). */
  policy?: boolean
  /** Standing sandbox mode of a confining backend; absent mounts the plain backend. */
  sandbox?: SandboxMode
  /** Mount execution-safety and edit-validation with these checks. */
  checks?: readonly { name: string; argv: string[] }[]
  /** Overrides `pathOpsMaxFileBytes` of the tool-fs config. */
  pathOpsMaxFileBytes?: number
  /** Overrides `pathOpsMaxEntries` of the tool-fs config. */
  pathOpsMaxEntries?: number
}

/** A mounted tool stack and the temporary directory it works in. */
export interface RealFs {
  ctx: Context
  /** Canonical absolute path of the private temporary directory. */
  dir: string
  /** Run one tool call and settle its result. */
  call: (name: string, args: unknown) => ReturnType<Context['tools']['execute']>
  /** Policies the confining backend recorded on mutations, in call order; empty on the plain backend. */
  stamped: () => (SandboxExecutionPolicy | undefined)[]
  /** Unmount everything and remove the temporary directory. */
  dispose: () => Promise<void>
}

/** The text blocks of a tool result, joined. */
export function resultText(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

/**
 * The real local backend reporting a standing sandbox mode, recording each per-call policy and
 * denying like a fence under read-only.
 * @param mode - the standing mode the backend reports.
 * @returns a filesystem plugin class whose instances expose the recorded policies as stamped.
 */
function confiningFileSystem(mode: SandboxMode) {
  return class ConfiningLocalFileSystem extends LocalFileSystem {
    readonly stamped: (SandboxExecutionPolicy | undefined)[] = []

    override get sandboxMode(): SandboxMode {
      return mode
    }

    override async remove(
      target: FsTarget,
      expected?: { version: FsVersion },
      signal?: AbortSignal,
      policy?: SandboxExecutionPolicy,
    ): Promise<void> {
      this.fence(policy)
      return super.remove(target, expected, signal)
    }

    override async writeText(
      target: FsTarget,
      content: string,
      expected?: FsWriteIntent,
      signal?: AbortSignal,
      policy?: SandboxExecutionPolicy,
    ): Promise<FsWriteOutcome> {
      this.fence(policy)
      return super.writeText(target, content, expected, signal)
    }

    override async writeBytes(
      target: FsTarget,
      content: Uint8Array,
      expected?: FsWriteIntent,
      signal?: AbortSignal,
      policy?: SandboxExecutionPolicy,
    ): Promise<FsBytesWriteOutcome> {
      this.fence(policy)
      return super.writeBytes(target, content, expected, signal)
    }

    override async makeDir(target: FsTarget, signal?: AbortSignal, policy?: SandboxExecutionPolicy): Promise<boolean> {
      this.fence(policy)
      return super.makeDir(target, signal)
    }

    override async removeDir(target: FsTarget, signal?: AbortSignal, policy?: SandboxExecutionPolicy): Promise<void> {
      this.fence(policy)
      return super.removeDir(target, signal)
    }

    private fence(policy: SandboxExecutionPolicy | undefined): void {
      this.stamped.push(policy)
      if (policy?.mode === 'read-only') throw new FsError('read-only mode denies mutation', 'FS_SANDBOX_DENIED')
    }
  }
}

let callCounter = 0

/**
 * A calling agent with the smallest session the sandbox policy can fold: one open turn and the
 * workspace as its cwd.
 * @param cwd - the session workspace.
 * @returns the fake agent.
 */
function sandboxedAgent(cwd: string): object {
  const id = SessionId('ta-tool-fs-del')
  const events = [{ type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } }]
  return {
    id,
    session: {
      id,
      header: { version: 0, id, createdAt: 0, cwd, isSeeded: false },
      inheritedEventCount: SessionLogOffset(0),
      firstLiveSeq: SessionLogOffset(0),
      get seq() { return SessionLogOffset(events.length) },
      eventAt: (seq: number) => events[seq],
      snapshotEvents: () => events,
      append: () => { throw new Error('the fixture session is read-only') },
    },
  }
}


/**
 * Mount the tool stack in a fresh private directory.
 * @param options - the services to mount around tool-fs.
 * @returns the mounted stack; call `dispose` when done.
 */
export async function mountRealFs(options: RealFsOptions = {}): Promise<RealFs> {
  const root = await realpath(tmpdir())
  const dir = await mkdtemp(join(root, 'ta-tool-fs-del-'))
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  if (options.sandbox !== undefined) {
    await ctx.plugin(SessionProjectionRegistry)
    ctx.sessionProjections.register(turnBoundaryProjectionDefinition)
    await ctx.plugin(SandboxPolicyService, { mode: options.sandbox })
    await ctx.plugin(confiningFileSystem(options.sandbox), { cwd: dir })
  } else {
    await ctx.plugin(LocalFileSystem, { cwd: dir })
  }
  if (options.policy === true) await ctx.plugin(FsPolicy)
  if (options.checks !== undefined) {
    // Both services inject `subprocess`; without a provider they stay pending.
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(ExecutionSafety, { root: dir })
    await ctx.plugin(EditValidation, { root: dir, commands: [...options.checks] })
  }
  const fiber = await ctx.plugin(ToolFs, {
    ...options.pathOpsMaxFileBytes === undefined ? {} : { pathOpsMaxFileBytes: options.pathOpsMaxFileBytes },
    ...options.pathOpsMaxEntries === undefined ? {} : { pathOpsMaxEntries: options.pathOpsMaxEntries },
  })
  const signal = new AbortController().signal
  // One stable owner: the observation policy keys what was read by the calling agent.
  const agent = (options.sandbox === undefined ? { session: { header: {} } } : sandboxedAgent(dir)) as never
  return {
    ctx,
    dir,
    stamped: () => (ctx.fs as unknown as { stamped?: (SandboxExecutionPolicy | undefined)[] }).stamped ?? [],
    call: (name, args) => ctx.tools.execute({ signal, callId: ToolCallId(`real-${++callCounter}`), name, arguments: args, agent }),
    dispose: async () => {
      await fiber.dispose()
      // Only the private directory this fixture created is removed.
      if (dir.startsWith(root + sep)) await rm(dir, { recursive: true, force: true })
    },
  }
}
