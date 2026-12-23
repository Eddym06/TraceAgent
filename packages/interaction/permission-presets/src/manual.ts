/**
 * The questions Manual mode asks: the first time a conversation uses a tool
 * that can change something or reach outside, and the first time it opens a
 * site. Both are remembered for the rest of the conversation, derived from the
 * logged approval events so a resumed session asks nothing twice.
 * @module
 */

/** Tools that only read or talk to the user; Manual mode never asks before them. */
export const DEFAULT_MANUAL_FREE_TOOLS: readonly string[] = [
  'read', 'read_image', 'read_document', 'file_info', 'grep', 'glob', 'ast_search', 'lsp', 'impact',
  'ask_user_question', 'todo_write', 'show_widget', 'propose_next_actions', 'skill', 'api_lookup',
  'profile_update', 'agent_memory', 'memory_list', 'memory_remember',
  'session_search', 'session_event_read', 'session_event_search', 'session_event_trace', 'session_trace',
  'job_list', 'job_output', 'terminal_list', 'terminal_read', 'mcp_list', 'get_goal',
  'list_agents', 'agent_status', 'wait_agent', 'present',
  // Asking for a value is itself a question, and the list and the check show names only.
  'envyclock_request', 'envyclock_list', 'envyclock_env_check',
  // Looking at or closing a page whose visit was already allowed.
  'browser_observe', 'browser_screenshot', 'browser_scroll', 'browser_wait', 'browser_close',
]

/** What one call would be doing for the first time, keyed `tool:<name>` or `site:<host>`. */
export interface ManualAsk {
  readonly reason: string
  readonly reasonCode: 'manual.firstUse' | 'manual.newSite' | 'manual.firstUseAndSite'
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\])$/i

/**
 * The host a call's `url` argument opens, or undefined when it opens none or
 * opens the user's own machine.
 * @param args - the tool call arguments.
 * @returns the lower-case host name.
 */
export function openedHost(args: unknown): string | undefined {
  const url = (args as { url?: unknown } | null | undefined)?.url
  if (typeof url !== 'string' || url.trim() === '') return undefined
  const text = url.trim()
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
  if (!URL.canParse(absolute)) return undefined
  const parsed = new URL(absolute)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  return LOOPBACK.test(parsed.hostname) ? undefined : parsed.hostname.toLowerCase()
}

/**
 * The question Manual mode asks before one call, or undefined when nothing in
 * it is new.
 * @param toolName - the tool about to run.
 * @param args - the call arguments.
 * @param granted - keys the user already allowed in this conversation.
 * @param freeTools - tools that never ask.
 * @returns the reason and its code.
 */
export function manualAsk(
  toolName: string,
  args: unknown,
  granted: readonly string[],
  freeTools: ReadonlySet<string>,
): ManualAsk | undefined {
  const tool = !freeTools.has(toolName) && !granted.includes(`tool:${toolName}`)
  const host = openedHost(args)
  const site = host === undefined || granted.includes(`site:${host}`) ? undefined : host
  if (tool && site !== undefined) {
    return { reason: `Manual mode: first use of ${toolName} and first visit to ${site}`, reasonCode: 'manual.firstUseAndSite' }
  }
  if (tool) return { reason: `Manual mode: first use of ${toolName}`, reasonCode: 'manual.firstUse' }
  return site === undefined ? undefined : { reason: `Manual mode: first visit to ${site}`, reasonCode: 'manual.newSite' }
}

/**
 * The keys one Manual question covers, read back from its logged reason.
 * @param reason - an `approval/asked` reason.
 * @returns the keys to remember when it is allowed; empty for other questions.
 */
export function manualKeys(reason: string | undefined): string[] {
  if (reason === undefined || !reason.startsWith('Manual mode: ')) return []
  const tool = /first use of ([\w.-]+)/.exec(reason)?.[1]
  const site = /first visit to (\S+)/.exec(reason)?.[1]
  return [...tool === undefined ? [] : [`tool:${tool}`], ...site === undefined ? [] : [`site:${site}`]]
}
