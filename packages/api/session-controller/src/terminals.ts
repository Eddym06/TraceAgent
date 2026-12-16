/**
 * Interactive terminals for the human at the Web UI: one real PTY per
 * (Session, terminal id), spawned in the Session's workspace with full access
 * and no sandbox, because it is the user's own shell and not the agent's.
 *
 * It is a different thing from the agent-owned `terminal` service: those
 * sessions belong to an Agent, speak a line-oriented protocol with its sandbox
 * policy, and are torn down with the Agent. These outlive a page reload, replay
 * a bounded scrollback to whoever attaches, and stop only when the user closes
 * them or the Host shuts down.
 */
import { StringDecoder } from 'node:string_decoder'
import type { Context } from '@eddym06/cordis'
import type { SessionId } from '@eddym06/traceagent-session'
import type { SubprocessTerminalHandle } from '@eddym06/traceagent-subprocess'
import type { SessionTerminalFrame } from './types.ts'

/** Characters of output retained per terminal for a late or returning viewer. */
export const TERMINAL_SCROLLBACK_CHARS = 256 * 1024

/** Terminals one Session may keep open at once. */
export const MAX_TERMINALS_PER_SESSION = 8

/** TERM-to-KILL grace when a terminal is closed. */
const CLOSE_GRACE_MS = 2_000

/** One live terminal and everyone watching it. */
interface Entry {
  readonly handle: SubprocessTerminalHandle
  readonly cwd: string
  scrollback: string
  exit: { readonly exitCode: number | null } | undefined
  readonly watchers: Set<(frame: SessionTerminalFrame) => void>
}

/** Why a terminal request cannot be served; the Remote layer wraps it with the Session and reason. */
export class UserTerminalError extends Error {}

/**
 * The shell the user gets: PowerShell on Windows, their login shell elsewhere.
 * @param platform - platform whose conventions apply.
 * @param env - environment variables to read.
 * @returns the shell the user gets: PowerShell on Windows, their login shell elsewhere.
 */
export function userShell(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly string[] {
  if (platform === 'win32') return ['powershell.exe', '-NoLogo']
  return [env['SHELL'] !== undefined && env['SHELL'] !== '' ? env['SHELL'] : '/bin/bash', '-i']
}

/** The Host's registry of user terminals, keyed by Session and terminal id. */
export class UserTerminals {
  private readonly entries = new Map<string, Entry>()

  /** @param ctx - Host context carrying the `subprocess` service. */
  constructor(private readonly ctx: Context) {
    ctx.effect(() => () => { void this.disposeAll() }, 'user terminals teardown')
  }

  private static key(sessionId: SessionId, terminalId: string): string {
    return `${sessionId}\u0000${terminalId}`
  }

  /**
   * Open a terminal, or reattach to a live one and resize it to the viewer.
   * @param sessionId - Session whose workspace is the working directory.
   * @param cwd - the Session's workspace directory.
   * @param terminalId - id to open or reattach; a new one is minted when omitted.
   * @param cols - viewer width in columns.
   * @param rows - viewer height in rows.
   * @returns the terminal id and where it runs.
   */
  async open(
    sessionId: SessionId,
    cwd: string,
    terminalId: string | undefined,
    cols: number,
    rows: number,
  ): Promise<{ readonly terminalId: string; readonly cwd: string }> {
    const id = terminalId ?? `term-${this.nextOrdinal(sessionId)}`
    const key = UserTerminals.key(sessionId, id)
    const existing = this.entries.get(key)
    if (existing !== undefined) {
      if (existing.exit === undefined) {
        existing.handle.resize?.(cols, rows)
        return { terminalId: id, cwd: existing.cwd }
      }
      this.entries.delete(key)
    }
    if (this.count(sessionId) >= MAX_TERMINALS_PER_SESSION) {
      throw new UserTerminalError(`at most ${String(MAX_TERMINALS_PER_SESSION)} terminals per session`)
    }
    const subprocess = this.ctx.get('subprocess')
    if (subprocess === undefined) throw new UserTerminalError('this deployment has no terminal provider')
    const argv = userShell(process.platform, process.env)
    const handle = await subprocess.spawnTerminal({
      argv: [...argv],
      cwd,
      term: 'xterm-256color',
      rows,
      cols,
      graceMs: CLOSE_GRACE_MS,
    })
    const entry: Entry = { handle, cwd, scrollback: '', exit: undefined, watchers: new Set() }
    this.entries.set(UserTerminals.key(sessionId, id), entry)
    const decoder = new StringDecoder('utf8')
    handle.output.on('data', (chunk: Buffer) => {
      const text = decoder.write(chunk)
      if (text === '') return
      entry.scrollback += text
      if (entry.scrollback.length > TERMINAL_SCROLLBACK_CHARS) {
        entry.scrollback = entry.scrollback.slice(entry.scrollback.length - TERMINAL_SCROLLBACK_CHARS)
      }
      for (const watcher of entry.watchers) watcher({ type: 'data', text })
    })
    const announceExit = (exitCode: number | null): void => {
      entry.exit = { exitCode }
      for (const watcher of entry.watchers) watcher({ type: 'exit', exitCode })
    }
    handle.done.then((outcome) => { announceExit(outcome.exitCode) }, () => { announceExit(null) })
    return { terminalId: id, cwd }
  }

  /**
   * Replay the retained output, then follow the terminal until it exits or the viewer leaves.
   * @param sessionId - owning Session.
   * @param terminalId - terminal to watch.
   * @param signal - the viewer leaving.
   * @returns data frames, then one exit frame when the shell ends.
   */
  async *stream(sessionId: SessionId, terminalId: string, signal: AbortSignal): AsyncGenerator<SessionTerminalFrame> {
    const entry = this.require(sessionId, terminalId)
    const queue: SessionTerminalFrame[] = []
    let wake: (() => void) | undefined
    const watcher = (frame: SessionTerminalFrame): void => {
      queue.push(frame)
      wake?.()
    }
    // Attach and snapshot in one synchronous step: output printed while the replay is being
    // consumed lands in the queue and is not part of the snapshot, so nothing is lost or doubled.
    entry.watchers.add(watcher)
    const snapshot = entry.scrollback
    const alreadyExited = entry.exit
    const onAbort = (): void => { wake?.() }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      if (snapshot !== '') yield { type: 'data', text: snapshot }
      if (alreadyExited !== undefined) {
        yield { type: 'exit', exitCode: alreadyExited.exitCode }
        return
      }
      while (!signal.aborted) {
        const frame = queue.shift()
        if (frame === undefined) {
          await new Promise<void>((resolve) => { wake = resolve })
          wake = undefined
          continue
        }
        yield frame
        if (frame.type === 'exit') return
      }
    } finally {
      entry.watchers.delete(watcher)
      signal.removeEventListener('abort', onAbort)
    }
  }

  /**
   * Type into a terminal.
   * @param sessionId - owning Session.
   * @param terminalId - terminal to write to.
   * @param data - raw input, escape sequences included.
   */
  async write(sessionId: SessionId, terminalId: string, data: string): Promise<void> {
    const entry = this.require(sessionId, terminalId)
    if (entry.exit !== undefined) return
    await entry.handle.write(data)
  }

  /**
   * Resize a terminal to its viewer.
   * @param sessionId - owning Session.
   * @param terminalId - terminal to resize.
   * @param cols - new width.
   * @param rows - new height.
   */
  resize(sessionId: SessionId, terminalId: string, cols: number, rows: number): void {
    this.require(sessionId, terminalId).handle.resize?.(cols, rows)
  }

  /**
   * Close a terminal and everything running in it.
   * @param sessionId - owning Session.
   * @param terminalId - terminal to close; an unknown one is already closed.
   */
  async close(sessionId: SessionId, terminalId: string): Promise<void> {
    const key = UserTerminals.key(sessionId, terminalId)
    const entry = this.entries.get(key)
    if (entry === undefined) return
    this.entries.delete(key)
    await entry.handle.terminate()
  }

  /**
   * The ids of one Session's live terminals, oldest first.
   * @param sessionId - session the call is about.
   * @returns the ids of one Session's live terminals, oldest first.
   */
  list(sessionId: SessionId): readonly string[] {
    const prefix = `${sessionId}\u0000`
    return [...this.entries.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
  }

  /**
   * Read the retained scrollback and exit state of one terminal, or `undefined` if absent.
   * @param sessionId - session the call is about.
   * @param terminalId - terminal to read.
   * @returns the retained scrollback and exit state of one terminal, or `undefined` if absent.
   */
  read(sessionId: SessionId, terminalId: string): {
    readonly text: string
    readonly exited: boolean
    readonly exitCode: number | null
  } | undefined {
    const entry = this.entries.get(UserTerminals.key(sessionId, terminalId))
    if (entry === undefined) return undefined
    return {
      text: entry.scrollback,
      exited: entry.exit !== undefined,
      exitCode: entry.exit?.exitCode ?? null,
    }
  }

  private require(sessionId: SessionId, terminalId: string): Entry {
    const entry = this.entries.get(UserTerminals.key(sessionId, terminalId))
    if (entry === undefined) throw new UserTerminalError(`no terminal "${terminalId}" in this session`)
    return entry
  }

  private count(sessionId: SessionId): number {
    return this.list(sessionId).length
  }

  /** A terminal id no live terminal of this Session holds. */
  private nextOrdinal(sessionId: SessionId): number {
    const taken = new Set(this.list(sessionId))
    for (let n = 1; ; n += 1) if (!taken.has(`term-${String(n)}`)) return n
  }

  private async disposeAll(): Promise<void> {
    const entries = [...this.entries.values()]
    this.entries.clear()
    await Promise.allSettled(entries.map(entry => entry.handle.terminate()))
  }
}
