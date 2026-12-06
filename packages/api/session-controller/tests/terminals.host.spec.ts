import { PassThrough } from 'node:stream'
import { Context } from '@eddym06/cordis'
import type { SessionId } from '@eddym06/traceagent-session'
import type { SubprocessTerminalHandle, SubprocessTerminalSpawnSpec } from '@eddym06/traceagent-subprocess'
import { describe, expect, it, vi } from 'vitest'
import { MAX_TERMINALS_PER_SESSION, TERMINAL_SCROLLBACK_CHARS, UserTerminalError, UserTerminals, userShell } from '../src/terminals.ts'

const SESSION = 'session-1' as SessionId
const OTHER = 'session-2' as SessionId

/** A scripted terminal handle: the test pushes output and settles the exit. */
function fakeHandle() {
  const output = new PassThrough()
  let finish!: (exitCode: number | null) => void
  const done = new Promise<{ exitCode: number | null; signal: null }>((resolve) => {
    finish = (exitCode) => { resolve({ exitCode, signal: null }) }
  })
  const handle = {
    pid: 1,
    output,
    done,
    write: vi.fn(() => Promise.resolve()),
    resize: vi.fn(),
    inspectForeground: vi.fn(),
    signalForeground: vi.fn(),
    terminate: vi.fn(() => Promise.resolve()),
  }
  return { handle: handle as unknown as SubprocessTerminalHandle, raw: handle, print: (text: string) => { output.write(Buffer.from(text, 'utf8')) }, exit: finish }
}

async function harness() {
  const ctx = new Context()
  const handles: ReturnType<typeof fakeHandle>[] = []
  const specs: SubprocessTerminalSpawnSpec[] = []
  ctx.provide('subprocess', {
    spawnTerminal: vi.fn((spec: SubprocessTerminalSpawnSpec) => {
      specs.push(spec)
      const next = fakeHandle()
      handles.push(next)
      return Promise.resolve(next.handle)
    }),
  } as never)
  const terminals = new UserTerminals(ctx)
  return { ctx, terminals, handles, specs }
}

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** Collect up to `count` frames from a stream. */
async function take<T>(source: AsyncIterable<T>, count: number): Promise<T[]> {
  const frames: T[] = []
  for await (const frame of source) {
    frames.push(frame)
    if (frames.length >= count) break
  }
  return frames
}

describe('userShell', () => {
  it('is PowerShell on Windows and the login shell elsewhere', () => {
    expect(userShell('win32', {})).toEqual(['powershell.exe', '-NoLogo'])
    expect(userShell('linux', { SHELL: '/bin/zsh' })).toEqual(['/bin/zsh', '-i'])
    expect(userShell('darwin', {})).toEqual(['/bin/bash', '-i'])
    expect(userShell('linux', { SHELL: '' })).toEqual(['/bin/bash', '-i'])
  })
})

describe('UserTerminals.open', () => {
  it('spawns a real xterm-style terminal in the workspace, with no sandbox in between', async () => {
    const { terminals, specs } = await harness()
    const opened = await terminals.open(SESSION, '/work/app', undefined, 100, 30)
    expect(opened).toEqual({ terminalId: 'term-1', cwd: '/work/app' })
    expect(specs[0]).toMatchObject({ cwd: '/work/app', term: 'xterm-256color', cols: 100, rows: 30 })
    expect(specs[0]?.argv.length).toBeGreaterThan(0)
  })

  it('reattaches to a live terminal and resizes it to the new viewer', async () => {
    const { terminals, handles, specs } = await harness()
    await terminals.open(SESSION, '/work/app', 'mine', 80, 24)
    const again = await terminals.open(SESSION, '/elsewhere', 'mine', 120, 40)
    expect(again).toEqual({ terminalId: 'mine', cwd: '/work/app' })
    expect(specs).toHaveLength(1)
    expect(handles[0]?.raw.resize).toHaveBeenCalledWith(120, 40)
  })

  it('spawns a fresh terminal when reopening an exited named terminal', async () => {
    const { terminals, handles, specs } = await harness()
    await terminals.open(SESSION, '/work/app', 'mine', 80, 24)
    handles[0]?.exit(0)
    await tick()
    const reopened = await terminals.open(SESSION, '/work/app', 'mine', 100, 30)
    expect(reopened).toEqual({ terminalId: 'mine', cwd: '/work/app' })
    expect(specs).toHaveLength(2)
  })

  it('keeps terminals per session, numbering the next free id', async () => {
    const { terminals } = await harness()
    await terminals.open(SESSION, '/a', undefined, 80, 24)
    await terminals.open(SESSION, '/a', undefined, 80, 24)
    await terminals.open(OTHER, '/b', undefined, 80, 24)
    expect(terminals.list(SESSION)).toEqual(['term-1', 'term-2'])
    expect(terminals.list(OTHER)).toEqual(['term-1'])
    await terminals.close(SESSION, 'term-1')
    const next = await terminals.open(SESSION, '/a', undefined, 80, 24)
    expect(next.terminalId).toBe('term-1')
  })

  it('refuses a ninth terminal of one session', async () => {
    const { terminals } = await harness()
    for (let n = 0; n < MAX_TERMINALS_PER_SESSION; n += 1) await terminals.open(SESSION, '/a', undefined, 80, 24)
    await expect(terminals.open(SESSION, '/a', undefined, 80, 24)).rejects.toThrow(UserTerminalError)
  })

  it('fails loud when the deployment has no terminal provider', async () => {
    const terminals = new UserTerminals(new Context())
    await expect(terminals.open(SESSION, '/a', undefined, 80, 24)).rejects.toThrow('no terminal provider')
  })
})

describe('UserTerminals.stream', () => {
  it('replays what was printed before attaching, then follows live output and the exit', async () => {
    const { terminals, handles } = await harness()
    await terminals.open(SESSION, '/a', 'one', 80, 24)
    handles[0]?.print('hello ')
    await tick()
    const controller = new AbortController()
    const frames = take(terminals.stream(SESSION, 'one', controller.signal), 3)
    await tick()
    handles[0]?.print('world')
    await tick()
    handles[0]?.exit(3)
    expect(await frames).toEqual([
      { type: 'data', text: 'hello ' },
      { type: 'data', text: 'world' },
      { type: 'exit', exitCode: 3 },
    ])
  })

  it('shows a shell that already ended as its output and one exit frame', async () => {
    const { terminals, handles } = await harness()
    await terminals.open(SESSION, '/a', 'one', 80, 24)
    handles[0]?.print('bye')
    await tick()
    handles[0]?.exit(0)
    await tick()
    const frames = await take(terminals.stream(SESSION, 'one', new AbortController().signal), 2)
    expect(frames).toEqual([{ type: 'data', text: 'bye' }, { type: 'exit', exitCode: 0 }])
  })

  it('ends when the viewer leaves and stops watching', async () => {
    const { terminals } = await harness()
    await terminals.open(SESSION, '/a', 'one', 80, 24)
    const controller = new AbortController()
    const frames: unknown[] = []
    const done = (async () => { for await (const frame of terminals.stream(SESSION, 'one', controller.signal)) frames.push(frame) })()
    await tick()
    controller.abort()
    await done
    expect(frames).toEqual([])
  })

  it('keeps only the newest scrollback, and decodes a multi-byte character split across chunks', async () => {
    const { terminals, handles } = await harness()
    await terminals.open(SESSION, '/a', 'one', 80, 24)
    handles[0]?.print('x'.repeat(TERMINAL_SCROLLBACK_CHARS + 10))
    const euro = Buffer.from('€', 'utf8')
    handles[0]?.raw.output.write(euro.subarray(0, 1))
    handles[0]?.raw.output.write(euro.subarray(1))
    await tick()
    const [replay] = await take(terminals.stream(SESSION, 'one', new AbortController().signal), 1)
    expect(replay?.type === 'data' && replay.text.length).toBe(TERMINAL_SCROLLBACK_CHARS)
    expect(replay?.type === 'data' && replay.text.endsWith('€')).toBe(true)
  })

  it('reports a failed shell as an exit without a code', async () => {
    const { terminals, handles } = await harness()
    await terminals.open(SESSION, '/a', 'one', 80, 24)
    const frames = take(terminals.stream(SESSION, 'one', new AbortController().signal), 1)
    await tick()
    handles[0]?.exit(null)
    expect(await frames).toEqual([{ type: 'exit', exitCode: null }])
  })

  it('rejects an unknown terminal', async () => {
    const { terminals } = await harness()
    await expect(take(terminals.stream(SESSION, 'ghost', new AbortController().signal), 1)).rejects.toThrow('no terminal "ghost"')
  })
})

describe('UserTerminals input, size, and close', () => {
  it('writes input and resizes, ignoring input after the shell ended', async () => {
    const { terminals, handles } = await harness()
    await terminals.open(SESSION, '/a', 'one', 80, 24)
    await terminals.write(SESSION, 'one', 'ls\r')
    expect(handles[0]?.raw.write).toHaveBeenCalledWith('ls\r')
    terminals.resize(SESSION, 'one', 90, 30)
    expect(handles[0]?.raw.resize).toHaveBeenCalledWith(90, 30)
    handles[0]?.exit(0)
    await tick()
    await terminals.write(SESSION, 'one', 'late')
    expect(handles[0]?.raw.write).toHaveBeenCalledTimes(1)
  })

  it('closes one terminal and treats an unknown one as closed', async () => {
    const { terminals, handles } = await harness()
    await terminals.open(SESSION, '/a', 'one', 80, 24)
    await terminals.open(SESSION, '/a', 'two', 80, 24)
    await terminals.close(SESSION, 'one')
    await terminals.close(SESSION, 'ghost')
    expect(handles[0]?.raw.terminate).toHaveBeenCalledTimes(1)
    expect(terminals.list(SESSION)).toEqual(['two'])
    await tick()
  })

  it('rejects input to an unknown terminal', async () => {
    const { terminals } = await harness()
    await expect(terminals.write(SESSION, 'ghost', 'x')).rejects.toThrow(UserTerminalError)
    expect(() => { terminals.resize(SESSION, 'ghost', 1, 1) }).toThrow(UserTerminalError)
  })
})
