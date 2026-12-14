/** One drawing in the chat: a titled frame that follows the theme and sizes itself. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { useIsDarkTheme } from '@eddym06/traceagent-client-ui-primitives'
import { WIDGET_MESSAGE, widgetDocument, type WidgetTheme } from './widget-document.ts'
import css from './WidgetCard.module.css'

/** Complete keyed Chat renderer props. */
export type WidgetCardProps = PropsRuntime<'conversation.chat.node', 'widget'> & PropsLocale<'widget'>

/** Tallest frame, in pixels; a taller drawing is cut there. */
const MAX_HEIGHT = 1200
/** Longest text a drawing may put in the message box. */
const MAX_PROMPT = 2000

/** The app's current colours and font, read from the theme tokens. */
function themeOf(dark: boolean): WidgetTheme {
  const style = getComputedStyle(document.body)
  const token = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback
  return {
    text: token('--ta-ink', dark ? '#eef0f4' : '#16181d'),
    muted: token('--ta-ink-3', '#81858c'),
    border: token('--ta-line-2', dark ? '#ffffff1f' : '#0000001f'),
    surface: token('--ta-surface-2', dark ? '#1c1f26' : '#f3f4f7'),
    accent: token('--ta-link', dark ? '#8ab4ff' : '#2563eb'),
    scheme: dark ? 'dark' : 'light',
    font: style.fontFamily || 'system-ui, sans-serif',
  }
}

/**
 * Render one recorded drawing.
 * @param props - the recorded node, the composer draft and its actions, and copy.
 * @returns the titled frame.
 */
export function WidgetCard({ node, useInput, inputActions, t }: WidgetCardProps) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(80)
  const draft = useInput(input => input.draft)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const dark = useIsDarkTheme()
  const { title, code } = node.data
  const source = useMemo(() => widgetDocument(code, themeOf(dark)), [code, dark])

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const element = frame.current
      if (element === null || event.source !== element.contentWindow) return
      const message = event.data as { source?: unknown; type?: unknown; height?: unknown; text?: unknown } | null
      if (message?.source !== WIDGET_MESSAGE) return
      if (message.type === 'size' && typeof message.height === 'number') {
        setHeight(Math.min(MAX_HEIGHT, Math.max(24, message.height)))
        return
      }
      // Only while the person is working in this drawing: a script alone cannot write in the message box.
      if (message.type !== 'prompt' || typeof message.text !== 'string' || document.activeElement !== element) return
      const text = message.text.slice(0, MAX_PROMPT).trim()
      if (text === '') return
      inputActions.setDraft(draftRef.current === '' ? text : `${draftRef.current}\n${text}`)
    }
    window.addEventListener('message', onMessage)
    return () => { window.removeEventListener('message', onMessage) }
  }, [inputActions])

  const label = title.replace(/_/g, ' ')
  return (
    <figure className={css.card} data-widget="">
      <figcaption className={css.title}>{label}</figcaption>
      <iframe
        ref={frame}
        className={css.frame}
        style={{ height }}
        title={t('frame.title', { title: label })}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={source}
      />
    </figure>
  )
}
