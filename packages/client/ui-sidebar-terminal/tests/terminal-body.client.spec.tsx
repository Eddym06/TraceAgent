// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { TerminalOverviewRow, type TerminalOverviewRowProps } from '../src/client/OverviewRow.tsx'

/** The emulator needs a canvas and layout jsdom lacks, so a recording stand-in takes its place. */
const emulators: FakeEmulator[] = []

class FakeEmulator {
  cols = 100
  rows = 30
  options: { theme?: unknown } = {}
  written: string[] = []
  disposed = false
  private dataListener: ((data: string) => void) | undefined
  private resizeListener: ((size: { cols: number; rows: number }) => void) | undefined
  constructor(readonly config: unknown) { emulators.push(this) }
  loadAddon(): void {}
  open(): void {}
  focus(): void {}
  write(text: string): void { this.written.push(text) }
  onData(listener: (data: string) => void) { this.dataListener = listener; return { dispose: () => { this.dataListener = undefined } } }
  onResize(listener: (size: { cols: number; rows: number }) => void) {
    this.resizeListener = listener
    return { dispose: () => { this.resizeListener = undefined } }
  }
  dispose(): void { this.disposed = true }
  type(data: string): void { this.dataListener?.(data) }
  size(cols: number, rows: number): void { this.resizeListener?.({ cols, rows }) }
}

vi.mock('@xterm/xterm', () => ({ Terminal: FakeEmulator }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('../src/client/xterm.css?inline', () => ({ default: '.xterm{}' }))

const { TerminalBody } = await import('../src/client/TerminalBody.tsx')
type BodyProps = Parameters<typeof TerminalBody>[0]

afterEach(() => {
  cleanup()
  emulators.length = 0
  document.head.querySelectorAll('style[data-plugin-css]').forEach((tag) => { tag.remove() })
})

class FakeObserver {
  observe(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = FakeObserver as never

function frames(...items: Array<{ type: 'data'; text: string } | { type: 'exit'; exitCode: number | null }>) {
  return async function* () { for (const item of items) yield item }
}

function mount(over: { open?: BodyProps['open']; stream?: BodyProps['stream']; visible?: boolean } = {}) {
  const tabSignal = new AbortController()
  const injected = {
    open: over.open ?? vi.fn().mockResolvedValue(undefined),
    stream: over.stream ?? vi.fn(frames({ type: 'data', text: 'PS> ' })),
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(),
    scheme: () => 'dark' as const,
    onScheme: vi.fn(() => () => {}),
  }
  const props = {
    sessionId: 's-1',
    useTabInfo: () => ({ tab: { id: 'tab-9', visible: over.visible ?? true, signal: tabSignal.signal } }),
    ...injected,
    t: makeTranslate(en),
  } as unknown as BodyProps
  const view = render(<TerminalBody {...props} />)
  return { view, injected, tabSignal }
}

describe('TerminalBody', () => {
  it('opens a shell named after the tab at the emulator size, draws what streams in, and sends keystrokes and sizes back', async () => {
    const { injected } = mount()
    await waitFor(() => { expect(emulators[0]?.written).toEqual(['PS> ']) })
    expect(injected.open).toHaveBeenCalledWith('s-1', 'tab-tab-9', 100, 30)
    emulators[0]?.type('dir\r')
    expect(injected.write).toHaveBeenCalledWith('s-1', 'tab-tab-9', 'dir\r')
    emulators[0]?.size(120, 40)
    expect(injected.resize).toHaveBeenCalledWith('s-1', 'tab-tab-9', 120, 40)
  })

  it('announces the end of the shell with its exit code', async () => {
    mount({ stream: vi.fn(frames({ type: 'exit', exitCode: 2 })) })
    await waitFor(() => { expect(emulators[0]?.written.join('')).toContain('exit code 2') })
  })

  it('says the shell ended without a code when it was cut short', async () => {
    mount({ stream: vi.fn(frames({ type: 'exit', exitCode: null })) })
    await waitFor(() => { expect(emulators[0]?.written.join('')).toContain(en['terminal.exitedSignal']) })
  })

  it('shows why the terminal could not open and tries again with a new emulator', async () => {
    const open = vi.fn().mockResolvedValueOnce('no provider').mockResolvedValue(undefined)
    mount({ open })
    await screen.findByText('The terminal could not be opened: no provider')
    screen.getByRole('button', { name: en['terminal.retry'] }).click()
    await waitFor(() => { expect(open).toHaveBeenCalledTimes(2) })
    expect(emulators).toHaveLength(2)
    expect(emulators[0]?.disposed).toBe(true)
  })

  it('closes the shell when its tab is closed, and disposes the emulator when the body goes', async () => {
    const { injected, tabSignal, view } = mount()
    await waitFor(() => { expect(injected.stream).toHaveBeenCalled() })
    tabSignal.abort()
    expect(injected.close).toHaveBeenCalledWith('s-1', 'tab-tab-9')
    view.unmount()
    expect(emulators[0]?.disposed).toBe(true)
  })

  it('survives a dropped stream', async () => {
    const stream = vi.fn(() => (async function* () { throw new Error('dropped') })())
    mount({ stream })
    await waitFor(() => { expect(stream).toHaveBeenCalled() })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('TerminalOverviewRow', () => {
  it('opens the terminal in its session and closes the menu', () => {
    const open = vi.fn()
    const dismiss = vi.fn()
    render(<TerminalOverviewRow {...{ sessionId: 's-1', dismiss, open, t: makeTranslate(en) } as unknown as TerminalOverviewRowProps} />)
    screen.getByRole('menuitem', { name: en['type.label'] }).click()
    expect(open).toHaveBeenCalledWith('s-1')
    expect(dismiss).toHaveBeenCalledTimes(1)
  })
})
