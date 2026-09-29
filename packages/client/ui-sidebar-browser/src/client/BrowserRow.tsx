/**
 * The keyed `tool.call.toolview` row shared by every `browser_*` tool: one line naming the action and its target,
 * and a button that opens the Browser tab. A live call also opens that tab once per session.
 */
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { IconGlobeOutline14, StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type { ToolCallViewProps } from '@eddym06/traceagent-client-ui-tool/client'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import type { SidebarBrowserKey } from './locales.ts'
import css from './BrowserRow.module.css'

/** The `browser_*` wire names this package renders. */
export const BROWSER_TOOLS = [
  'browser_navigate', 'browser_observe', 'browser_screenshot', 'browser_click', 'browser_type', 'browser_press',
  'browser_scroll', 'browser_select', 'browser_extract', 'browser_tabs', 'browser_wait', 'browser_close',
] as const

type BrowserRowProps = ToolCallViewProps & PropsLocale<'sidebarBrowser'>

/** A tool call reduced to a locale key and the target the row shows next to it. */
export interface CallDescription {
  /** Locale key of the action verb. */
  readonly action: SidebarBrowserKey
  /** Address, element number, cell, key, or empty. Never the text typed into a field. */
  readonly target: string
}

/**
 * Describe a `browser_*` call from its logged arguments.
 *
 * Text typed into fields is never included: it can be a password, and the row is visible in the transcript.
 * @param toolName - the wire tool name.
 * @param argsRaw - the raw JSON arguments; may be a truncated prefix while streaming.
 * @returns the action key and its target.
 */
export function describeCall(toolName: string, argsRaw: string): CallDescription {
  let args: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(argsRaw) as unknown
    if (typeof parsed === 'object' && parsed !== null) args = parsed as Record<string, unknown>
  } catch {
    // Streaming exposes a truncated JSON prefix; the row shows the action without a target until it completes.
  }
  const text = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  const element = (): string => args.id === undefined ? text(args.cell) : `[${text(args.id)}]`
  switch (toolName) {
    case 'browser_navigate': {
      const history = text(args.action)
      if (history === 'back' || history === 'forward' || history === 'reload') return { action: `action.${history}`, target: '' }
      return { action: 'action.navigate', target: text(args.url) }
    }
    case 'browser_observe': return { action: 'action.observe', target: text(args.scope) }
    case 'browser_screenshot': return { action: 'action.screenshot', target: text(args.region) }
    case 'browser_click': return { action: args.hover === true ? 'action.hover' : 'action.click', target: element() }
    case 'browser_type': return { action: 'action.type', target: element() }
    case 'browser_press': return { action: 'action.press', target: text(args.key) }
    case 'browser_scroll': return { action: 'action.scroll', target: text(args.direction) }
    case 'browser_select': return { action: 'action.select', target: element() }
    case 'browser_extract': return { action: 'action.extract', target: args.id === undefined ? '' : `[${text(args.id)}]` }
    case 'browser_tabs': return { action: 'action.tabs', target: text(args.action) }
    case 'browser_wait': return { action: 'action.wait', target: text(args.text) || (args.ms === undefined ? '' : `${text(args.ms)} ms`) }
    case 'browser_close': return { action: 'action.close', target: '' }
    default: return { action: 'action.other', target: '' }
  }
}

/**
 * Bind the row to the tab opener.
 * @param openOnce - opens the Browser tab for a session; a no-op after the first call for that session.
 * @returns the row component for one `browser_*` call.
 */
export function createBrowserRow(openOnce: (sessionId: string) => void): (props: BrowserRowProps) => ReactNode {
  return function BrowserRow({ toolName, block, sessionId, inspect, t }: BrowserRowProps): ReactNode {
    const settled = 'kind' in block
    const argsRaw = (settled ? block.call?.argsRaw : block.argsRaw) ?? ''
    const { action, target } = describeCall(toolName, argsRaw)
    const state = !settled ? 'running' : block.error?.code === 'interrupted' ? 'stopped' : block.isError ? 'error' : 'ok'
    useEffect(() => {
      if (state === 'running') openOnce(sessionId)
    }, [state, sessionId])
    return (
      <div className={css.card} data-tool={toolName} data-state={state}>
        <span className={css.leading}>
          {state === 'error' ? <StateDot state="error" /> : state === 'stopped' ? <StateDot state="warning" /> : <IconGlobeOutline14 size={14} />}
        </span>
        <span className={css.title}>{t('row.title')}</span>
        <span className={css.action}>{t(action)}</span>
        {target === '' ? null : <span className={css.target}>{target}</span>}
        <span className={css.spacer} />
        <button type="button" className={css.open} onClick={() => { openOnce(sessionId) }}>{t('row.open')}</button>
        {inspect === undefined ? null : <button type="button" className={css.open} onClick={inspect}>…</button>}
      </div>
    )
  }
}
