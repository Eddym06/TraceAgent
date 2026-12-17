/**
 * How `browser_*` calls and results look in a UI card.
 *
 * Both presenters are pure functions of the logged arguments and result, so live streaming and session replay draw the
 * same card. Text typed into a field is never part of a card: it can be a password and cards are logged and shared.
 * @module @eddym06/traceagent-tool-browser/src/presentation
 */

import type { ContentBlock } from '@eddym06/traceagent-llm'
import type { GenericCallView, GenericResultView, ToolResult } from '@eddym06/traceagent-tools'
import { UNTRUSTED_OPEN } from './session.ts'

const HEADER_LINES = 6
const TITLE_MAX = 90

const str = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
const clip = (value: string, max: number): string => value.length <= max ? value : `${value.slice(0, max - 1)}…`
const asRecord = (args: unknown): Record<string, unknown> => typeof args === 'object' && args !== null ? args as Record<string, unknown> : {}

function element(args: Record<string, unknown>): string {
  return args.id === undefined ? str(args.cell) : `[${str(args.id)}]`
}

/**
 * Present a pending `browser_*` call.
 * @param tool - the wire tool name.
 * @param args - the arguments the model sent; anything malformed degrades to a plain title.
 * @returns a generic card: what the call does and to what.
 */
export function presentBrowserCall(tool: string, args: unknown): GenericCallView {
  const a = asRecord(args)
  const join = (verb: string, subject: string): string => clip(subject === '' ? verb : `${verb} ${subject}`, TITLE_MAX)
  switch (tool) {
    case 'browser_navigate': {
      const history = str(a.action)
      if (history === 'back' || history === 'forward' || history === 'reload') return { card: 'generic', title: `${history[0]?.toUpperCase() ?? ''}${history.slice(1)} page`, kind: 'fetch' }
      return { card: 'generic', title: join('Open', str(a.url)), kind: 'fetch', rawInput: str(a.url) }
    }
    case 'browser_observe': return { card: 'generic', title: join(a.query === undefined ? 'Look at the' : 'Find', a.query === undefined ? (str(a.scope) === 'page' ? 'whole page' : 'visible page') : str(a.query)), kind: 'read' }
    case 'browser_screenshot': return { card: 'generic', title: join('Screenshot', str(a.region)), kind: 'read' }
    case 'browser_click': return { card: 'generic', title: join(a.hover === true ? 'Hover' : 'Click', element(a)), kind: 'other' }
    case 'browser_type': return { card: 'generic', title: join(a.submit === true ? 'Type and submit in' : 'Type into', element(a)), kind: 'other' }
    case 'browser_press': return { card: 'generic', title: join('Press', str(a.key)), kind: 'other' }
    case 'browser_scroll': return { card: 'generic', title: join('Scroll', str(a.direction)), kind: 'other' }
    case 'browser_select': return { card: 'generic', title: join('Select in', element(a)), kind: 'other' }
    case 'browser_fill_form': return { card: 'generic', title: join('Fill', Array.isArray(a.fields) ? `${String(a.fields.length)} field(s)` : 'a form'), kind: 'other' }
    case 'browser_extract': return { card: 'generic', title: join('Read', a.id === undefined ? 'the page text' : `[${str(a.id)}]`), kind: 'read' }
    case 'browser_tabs': return { card: 'generic', title: join('Tabs:', str(a.action)), kind: 'other' }
    case 'browser_wait': return {
      card: 'generic',
      title: join('Wait for', str(a.text) || str(a.gone_text) || str(a.url) || (a.id === undefined ? (a.ms === undefined ? '' : `${str(a.ms)} ms`) : `element [${str(a.id)}] ${str(a.state) || 'visible'}`)),
      kind: 'other',
    }
    case 'browser_upload': return { card: 'generic', title: join('Upload', str(a.path).split(/[\\/]/).at(-1) ?? ''), kind: 'other', rawInput: str(a.path) }
    case 'browser_drag': return { card: 'generic', title: join('Drag', `${str(a.from)} to ${str(a.to)}`), kind: 'other' }
    case 'browser_eval': return { card: 'generic', title: 'Run script in the page', kind: 'execute', rawInput: str(a.expression) }
    case 'browser_dialog': return { card: 'generic', title: join('Resolve dialog', str(a.action)), kind: 'other' }
    case 'browser_console': return { card: 'generic', title: join('Read console', str(a.level)), kind: 'fetch' }
    case 'browser_network': {
      const detail = typeof a.body === 'number'
        ? `body of ${String(a.body)}`
        : typeof a.headers === 'number' ? `headers of ${String(a.headers)}` : str(a.filter)
      return { card: 'generic', title: join('Read network', detail), kind: 'fetch' }
    }
    case 'browser_perf': return { card: 'generic', title: 'Measure page load', kind: 'fetch' }
    case 'browser_cdp': return { card: 'generic', title: join('Run protocol method', str(a.method)), kind: 'execute' }
    case 'browser_close': return { card: 'generic', title: 'Close the browser', kind: 'other' }
    default: return { card: 'generic', title: 'Browser action', kind: 'other' }
  }
}

/**
 * The lines of a result before the untrusted page content: URL, title, tabs, and what changed.
 * @param content - the result's content blocks.
 * @returns one text block, or nothing when the result has no text.
 */
function header(content: readonly ContentBlock[]): ContentBlock[] {
  const text = content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  if (text === '') return []
  const cut = text.indexOf(UNTRUSTED_OPEN)
  const head = (cut < 0 ? text : text.slice(0, cut)).split('\n').filter(line => line.trim() !== '').slice(0, HEADER_LINES)
  return [{ type: 'text', text: head.join('\n') }]
}

/**
 * Present a completed `browser_*` call.
 * @param tool - the wire tool name.
 * @param args - the arguments the model sent.
 * @param result - the completed result.
 * @returns the pending title plus the header lines, or the images and text of a screenshot. A failure keeps its message.
 */
export function presentBrowserResult(tool: string, args: unknown, result: ToolResult): GenericResultView {
  const { title } = presentBrowserCall(tool, args)
  if (result.isError) return { card: 'generic', title: `${title} failed`, content: header(result.content) }
  if (tool === 'browser_screenshot') return { card: 'generic', title, content: [...result.content.filter(block => block.type === 'image'), ...header(result.content)] }
  return { card: 'generic', title, content: header(result.content) }
}
