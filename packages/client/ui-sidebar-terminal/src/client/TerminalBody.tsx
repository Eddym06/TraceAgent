/**
 * The Terminal tab's body: a real terminal emulator over the user's own shell.
 *
 * The Host keeps the shell alive and replays a bounded scrollback to whoever
 * attaches, so closing the tab, reloading the page or switching sessions never
 * loses the shell. This body only draws it: xterm.js renders the bytes the Host
 * streams, sends keystrokes back, and reports its size so the shell wraps where
 * the pane does. The terminal id is derived from the tab record, so each tab
 * owns one shell and reopening the same tab reattaches to it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import xtermCss from './xterm.css?inline'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './TerminalBody.module.css'

/** The two schemes the emulator draws for. */
export type TerminalScheme = 'dark' | 'light'

/** One frame of the Host terminal stream. */
export type TerminalFrame =
  | { readonly type: 'data'; readonly text: string }
  | { readonly type: 'exit'; readonly exitCode: number | null }

/** What the body asks of its plugin: the Host terminal calls and the theme. */
export interface TerminalBodyInjected {
  /** Open or reattach; resolves to a failure message on error. */
  readonly open: (sessionId: string, terminalId: string, cols: number, rows: number) => Promise<string | undefined>
  /** Follow the terminal output. */
  readonly stream: (sessionId: string, terminalId: string, signal: AbortSignal) => AsyncIterable<TerminalFrame>
  /** Send raw input. */
  readonly write: (sessionId: string, terminalId: string, data: string) => void
  /** Report the pane size. */
  readonly resize: (sessionId: string, terminalId: string, cols: number, rows: number) => void
  /** Close the shell. */
  readonly close: (sessionId: string, terminalId: string) => void
  /** The resolved scheme now. */
  readonly scheme: () => TerminalScheme
  /** Subscribe to scheme changes. */
  readonly onScheme: (listener: (scheme: TerminalScheme) => void) => () => void
}

/** The body's composed props. */
export type TerminalBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & TerminalBodyInjected
  & PropsLocale<'sidebarTerminal'>

/** Colours for each scheme; the pane background is transparent so the panel surface shows through. */
export const PALETTES = {
  dark: {
    background: '#00000000', foreground: '#d7dae0', cursor: '#d7dae0', selectionBackground: '#3b4252',
    black: '#3b4252', red: '#e06c75', green: '#98c379', yellow: '#e5c07b',
    blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#d7dae0',
    brightBlack: '#5c6370', brightRed: '#ef7a85', brightGreen: '#a9d68a', brightYellow: '#f0cf8c',
    brightBlue: '#74bdfc', brightMagenta: '#d98af0', brightCyan: '#6bc7d3', brightWhite: '#ffffff',
  },
  light: {
    background: '#00000000', foreground: '#24292f', cursor: '#24292f', selectionBackground: '#cfe0f5',
    black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#9a6700',
    blue: '#0550ae', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
    brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#7d4e00',
    brightBlue: '#0969da', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f',
  },
} as const

/** Install the emulator stylesheet once; it lives as long as the page. */
export function ensureStyles(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector('style[data-plugin-css="sidebar-terminal/xterm"]') !== null) return
  const tag = document.createElement('style')
  tag.dataset['pluginCss'] = 'sidebar-terminal/xterm'
  tag.textContent = xtermCss
  document.head.appendChild(tag)
}

/**
 * Render the terminal tab.
 * @param props - the tab, the plugin operations, and copy.
 * @returns the emulator surface with its connecting and failure states.
 */
export function TerminalBody({
  sessionId, useTabInfo, open, stream, write, resize, close, scheme, onScheme, t,
}: TerminalBodyProps): ReactNode {
  const { tab } = useTabInfo()
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const [status, setStatus] = useState<{ kind: 'connecting' } | { kind: 'ready' } | { kind: 'failed'; message: string }>(
    { kind: 'connecting' },
  )
  const [attempt, setAttempt] = useState(0)
  const terminalId = `tab-${tab.id}`
  const visible = tab.visible

  useEffect(() => { ensureStyles() }, [])

  useEffect(() => {
    const element = host.current
    if (element === null) return
    const emulator = new Terminal({
      cursorBlink: true,
      fontFamily: "'Cascadia Mono', 'JetBrains Mono', 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
      fontSize: 13,
      scrollback: 5_000,
      allowTransparency: true,
      theme: PALETTES[scheme()],
    })
    const fitter = new FitAddon()
    emulator.loadAddon(fitter)
    emulator.open(element)
    fitter.fit()
    term.current = emulator
    fit.current = fitter
    const controller = new AbortController()
    setStatus({ kind: 'connecting' })

    const input = emulator.onData((data) => { write(sessionId, terminalId, data) })
    const sizes = emulator.onResize(({ cols, rows }) => { resize(sessionId, terminalId, cols, rows) })
    const unscheme = onScheme((next) => { emulator.options.theme = PALETTES[next] })

    void (async () => {
      const failure = await open(sessionId, terminalId, emulator.cols, emulator.rows)
      if (controller.signal.aborted) return
      if (failure !== undefined) {
        setStatus({ kind: 'failed', message: failure })
        return
      }
      setStatus({ kind: 'ready' })
      try {
        for await (const frame of stream(sessionId, terminalId, controller.signal)) {
          if (frame.type === 'data') emulator.write(frame.text)
          else {
            emulator.write(`\r\n\x1b[2m${frame.exitCode === null
              ? t('terminal.exitedSignal')
              : t('terminal.exited', { code: frame.exitCode })}\x1b[0m\r\n`)
          }
        }
      } catch {
        // The carrier dropped or the tab went away; the Host keeps the shell and a reopen reattaches.
      }
    })()

    // The tab record vanishing means the user closed it: close the shell with it.
    const onTabGone = (): void => { close(sessionId, terminalId) }
    tab.signal.addEventListener('abort', onTabGone, { once: true })

    return () => {
      controller.abort()
      tab.signal.removeEventListener('abort', onTabGone)
      input.dispose()
      sizes.dispose()
      unscheme()
      emulator.dispose()
      term.current = null
      fit.current = null
    }
    // One emulator per attempt, tab, and session; the callbacks are stable per plugin.
  }, [attempt, sessionId, terminalId])

  const refit = useCallback(() => {
    if (!visible) return
    try { fit.current?.fit() } catch { /* The pane has no size yet. */ }
  }, [visible])

  useEffect(() => {
    const element = host.current
    if (element === null) return
    const observer = new ResizeObserver(refit)
    observer.observe(element)
    refit()
    if (visible) term.current?.focus()
    return () => { observer.disconnect() }
  }, [refit, visible])

  return (
    <div className={css.root} data-terminal-state={status.kind}>
      {status.kind === 'ready' && (
        <div className={css.toolbar}>
          <span className={css.statusDot} aria-hidden="true" />
          <button
            type="button"
            className={css.clearBtn}
            onClick={() => { term.current?.clear() }}
          >
            {t('terminal.clear')}
          </button>
        </div>
      )}
      <div ref={host} className={css.host} role="group" aria-label={t('terminal.aria')} />
      {status.kind === 'connecting' && <p className={css.note} role="status">{t('terminal.connecting')}</p>}
      {status.kind === 'failed' && (
        <div className={css.note} role="alert">
          <p>{t('terminal.failed', { message: status.message })}</p>
          <button type="button" className={css.retry} onClick={() => { setAttempt(current => current + 1) }}>
            {t('terminal.retry')}
          </button>
        </div>
      )}
    </div>
  )
}
