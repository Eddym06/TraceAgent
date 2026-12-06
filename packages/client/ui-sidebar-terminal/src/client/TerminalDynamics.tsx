/**
 * `terminal-dynamics`: a compact, animated terminal window below the Overview
 * island that opens when the user clicks Run on a terminal command in chat.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal, type IDisposable, type ILink } from '@xterm/xterm'
import { IconCloseOutline16, IconTerminalOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import { ensureStyles, PALETTES, type TerminalBodyInjected } from './TerminalBody.tsx'
import css from './TerminalDynamics.module.css'

/** Stable per-session terminal id used by terminal-dynamics so the agent can read it. */
export const TERMINAL_DYNAMICS_ID = 'terminal-dynamics'

/** Event dispatched by chat code blocks when the user clicks Run. */
export const TERMINAL_DYNAMICS_RUN_EVENT = 'traceagent:terminal-dynamics:run'

const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g

/** Register clickable HTTP(S) link detection on an xterm instance. */
function registerTerminalLinks(emulator: Terminal): IDisposable {
  return emulator.registerLinkProvider({
    provideLinks(bufferLineNumber, callback) {
      const line = emulator.buffer.active.getLine(bufferLineNumber - 1)
      if (line === undefined) {
        callback(undefined)
        return
      }
      const text = line.translateToString(true)
      const links: ILink[] = []
      URL_PATTERN.lastIndex = 0
      for (let match = URL_PATTERN.exec(text); match !== null; match = URL_PATTERN.exec(text)) {
        const cleaned = match[0].replace(/[.,;:!?]+$/, '')
        if (cleaned === '') continue
        links.push({
          text: cleaned,
          range: {
            start: { x: match.index + 1, y: bufferLineNumber },
            end: { x: match.index + cleaned.length, y: bufferLineNumber },
          },
          decorations: { pointerCursor: true, underline: true },
          activate: (_event, uri) => {
            window.open(uri, '_blank', 'noopener,noreferrer')
          },
        })
      }
      callback(links.length > 0 ? links : undefined)
    },
  })
}

/** Payload of {@link TERMINAL_DYNAMICS_RUN_EVENT}. */
export interface TerminalDynamicsRunDetail {
  readonly sessionId: string
  readonly command: string
}

/** Props for {@link TerminalDynamics}. */
export type TerminalDynamicsProps =
  & PropsRuntime<'sidebar.right.overview.below'>
  & TerminalBodyInjected
  & PropsLocale<'sidebarTerminal'>

interface ActiveRun {
  readonly runId: number
  readonly command: string
}

/**
 * Compact dynamic terminal window below Overview.
 * @param props - slot runtime, terminal Host operations, and copy.
 * @returns the window when active, or `null` when closed/backgrounded.
 */
export function TerminalDynamics({
  sessionId, open, stream, write, resize, close, scheme, onScheme, t,
}: TerminalDynamicsProps): ReactNode {
  const [active, setActive] = useState<ActiveRun | null>(null)
  const [backgrounded, setBackgrounded] = useState(false)
  const [status, setStatus] = useState<'connecting' | 'ready' | 'failed'>('connecting')
  const [errorMessage, setErrorMessage] = useState('')
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const runCounter = useRef(0)

  useEffect(() => { ensureStyles() }, [])

  useEffect(() => {
    setActive(null)
    setBackgrounded(false)
  }, [sessionId])

  useEffect(() => {
    const onRun = (event: Event): void => {
      const detail = (event as CustomEvent<TerminalDynamicsRunDetail | undefined>).detail
      if (detail?.sessionId !== sessionId || detail.command.trim() === '') return
      runCounter.current += 1
      setBackgrounded(false)
      setActive({ runId: runCounter.current, command: detail.command })
    }
    window.addEventListener(TERMINAL_DYNAMICS_RUN_EVENT, onRun)
    return () => { window.removeEventListener(TERMINAL_DYNAMICS_RUN_EVENT, onRun) }
  }, [sessionId])

  useEffect(() => {
    if (active === null) return
    const element = hostRef.current
    if (element === null) return

    const emulator = new Terminal({
      cursorBlink: true,
      fontFamily: "'Cascadia Mono', 'JetBrains Mono', 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
      fontSize: 12,
      scrollback: 5_000,
      allowTransparency: true,
      theme: PALETTES[scheme()],
    })
    const fitter = new FitAddon()
    emulator.loadAddon(fitter)
    emulator.open(element)
    try { fitter.fit() } catch { /* Container may still be settling. */ }
    termRef.current = emulator
    fitRef.current = fitter

    const controller = new AbortController()
    setStatus('connecting')
    setErrorMessage('')

    const input = emulator.onData((data) => { write(sessionId, TERMINAL_DYNAMICS_ID, data) })
    const sizes = emulator.onResize(({ cols, rows }) => { resize(sessionId, TERMINAL_DYNAMICS_ID, cols, rows) })
    const unscheme = onScheme((next) => { emulator.options.theme = PALETTES[next] })
    const links = registerTerminalLinks(emulator)
    emulator.attachCustomKeyEventHandler((event) => {
      if (event.type === 'keydown' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && emulator.hasSelection()) {
        const clipboard = navigator.clipboard as Clipboard | undefined
        void clipboard?.writeText(emulator.getSelection())
        return false
      }
      return true
    })
    emulator.focus()

    const commandState = { sent: false }
    let fallbackTimer: number | undefined
    const sendCommand = (): void => {
      if (commandState.sent || controller.signal.aborted) return
      commandState.sent = true
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer)
      const normalized = active.command.replace(/\r?\n/g, '\r')
      write(sessionId, TERMINAL_DYNAMICS_ID, `${normalized}\r`)
    }

    void (async () => {
      const failure = await open(sessionId, TERMINAL_DYNAMICS_ID, emulator.cols || 40, emulator.rows || 12)
      if (controller.signal.aborted) return
      if (failure !== undefined) {
        setStatus('failed')
        setErrorMessage(failure)
        return
      }
      setStatus('ready')
      fallbackTimer = window.setTimeout(sendCommand, 350)
      try {
        for await (const frame of stream(sessionId, TERMINAL_DYNAMICS_ID, controller.signal)) {
          if (frame.type === 'data') {
            emulator.write(frame.text)
            if (!commandState.sent) window.setTimeout(sendCommand, 80)
          } else {
            emulator.write(`\r\n\x1b[2m${frame.exitCode === null
              ? t('terminal.exitedSignal')
              : t('terminal.exited', { code: frame.exitCode })}\x1b[0m\r\n`)
          }
        }
      } catch {
        // Stream ended or aborted.
      }
    })()

    return () => {
      controller.abort()
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer)
      input.dispose()
      sizes.dispose()
      unscheme()
      links.dispose()
      emulator.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [active, onScheme, open, resize, scheme, sessionId, stream, t, write])

  const refit = useCallback(() => {
    try { fitRef.current?.fit() } catch { /* Ignore transient zero-size layout. */ }
  }, [])

  useEffect(() => {
    if (active === null) return
    const element = hostRef.current
    if (element === null) return
    const observer = new ResizeObserver(refit)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [active, refit])

  if (active === null) return null

  return (
    <section
      className={css.window}
      aria-label={t('dynamics.title')}
      data-terminal-dynamics=""
      data-backgrounded={backgrounded || undefined}
    >
      <header className={css.header}>
        <div className={css.titleGroup}>
          <IconTerminalOutline16 />
          <span className={css.dot} data-state={status} aria-hidden="true" />
          <span className={css.title}>{t('dynamics.title')}</span>
          {backgrounded && <span className={css.bgBadge}>{t('dynamics.backgrounded')}</span>}
        </div>
        <div className={css.controls}>
          {backgrounded ? (
            <button
              type="button"
              className={css.btn}
              data-terminal-dynamics-restore
              onClick={() => {
                setBackgrounded(false)
                window.requestAnimationFrame(() => {
                  refit()
                  termRef.current?.focus()
                })
              }}
            >
              {t('dynamics.restore')}
            </button>
          ) : (
            <button
              type="button"
              className={css.btn}
              data-terminal-dynamics-background
              onClick={() => { setBackgrounded(true) }}
            >
              {t('dynamics.background')}
            </button>
          )}
          <button
            type="button"
            className={css.btn}
            data-terminal-dynamics-stop
            onClick={() => { write(sessionId, TERMINAL_DYNAMICS_ID, '\x03') }}
          >
            {t('dynamics.stop')}
          </button>
          <button
            type="button"
            className={css.closeBtn}
            data-terminal-dynamics-close
            aria-label={t('dynamics.close')}
            title={t('dynamics.close')}
            onClick={() => {
              close(sessionId, TERMINAL_DYNAMICS_ID)
              setBackgrounded(false)
              setActive(null)
            }}
          >
            <IconCloseOutline16 size={14} />
          </button>
        </div>
      </header>
      <div className={css.body} onClick={() => { termRef.current?.focus() }}>
        <div ref={hostRef} className={css.host} role="group" aria-label={t('terminal.aria')} />
        {status === 'connecting' && <p className={css.note} role="status">{t('terminal.connecting')}</p>}
        {status === 'failed' && <p className={css.note} role="alert">{t('terminal.failed', { message: errorMessage })}</p>}
      </div>
    </section>
  )
}
