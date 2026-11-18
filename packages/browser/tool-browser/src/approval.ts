/**
 * Which `browser_*` calls need the user's approval.
 *
 * Reading a page never asks. Opening a host the session has not loaded yet, sending a form, and running script in
 * the page ask, and the answer comes from the session's approval policy: `ask` prompts the user, `never` rejects.
 * Local development servers never ask, because testing the user's own app is the main use.
 * @module @eddym06/traceagent-tool-browser/src/approval
 */

import type { Elem } from './observe.ts'
import { normalizeUrl } from './policy.ts'

/** The verdict for one call: run it, or ask first. */
export type BrowserDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'ask'; readonly reason: string }

/** What the review reads about the session. */
export interface ApprovalEnv {
  /** Hosts the session's tabs have already loaded. */
  readonly visitedHosts: ReadonlySet<string>
  /** The element carrying a listing number in the active tab. */
  readonly elem: (id: number) => Elem | undefined
  /** The host the active tab shows, when it shows a page. */
  readonly currentHost: () => string | undefined
}

const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|::1|.*\.localhost)$/
const SENSITIVE_NAME = new RegExp(
  '\\b(?:submit|sign ?in|log ?in|sign ?up|register|send|pay|buy|purchase|order|checkout|confirm|delete|remove|transfer|subscribe)\\b',
  'i',
)
const ENTER_KEYS = new Set(['Enter', 'NumpadEnter'])

/**
 * Whether a host is this machine.
 * @param host - a hostname without brackets.
 * @returns true for localhost, loopback addresses and `*.localhost`.
 */
export function isLocalHost(host: string): boolean {
  return LOCAL_HOST.test(host.toLowerCase())
}

const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined

function hostAsk(rawUrl: string | undefined, env: ApprovalEnv): BrowserDecision {
  if (rawUrl === undefined) return { kind: 'allow' }
  let host: string
  try { host = new URL(normalizeUrl(rawUrl)).hostname.replace(/^\[|\]$/g, '').toLowerCase() } catch { return { kind: 'allow' } }
  // An unparsable or empty host is refused by the URL policy when the tool runs; there is nothing to approve.
  if (host === '' || isLocalHost(host) || env.visitedHosts.has(host)) return { kind: 'allow' }
  return { kind: 'ask', reason: `Open ${host} in the agent browser` }
}

function describe(env: ApprovalEnv, id: number): string {
  const elem = env.elem(id)
  return elem === undefined ? `[${String(id)}]` : `[${String(id)}] ${elem.role}${elem.name === '' ? '' : ` "${elem.name.slice(0, 40)}"`}`
}

function isSubmitControl(elem: Elem): boolean {
  return elem.type === 'submit' || elem.type === 'image' || (elem.role === 'button' && SENSITIVE_NAME.test(elem.name))
}

/**
 * Review one browser call.
 * @param tool - the wire tool name.
 * @param args - the validated arguments.
 * @param env - what the session has loaded and listed.
 * @returns `allow`, or `ask` with the reason the user will read. Text typed into a field is never part of the reason.
 */
export function reviewBrowserCall(tool: string, args: Readonly<Record<string, unknown>>, env: ApprovalEnv): BrowserDecision {
  const id = typeof args.id === 'number' ? args.id : undefined
  switch (tool) {
    case 'browser_navigate': return hostAsk(text(args.url), env)
    case 'browser_tabs': return args.action === 'new' ? hostAsk(text(args.url), env) : { kind: 'allow' }
    case 'browser_upload': {
      const file = typeof args.path === 'string' ? args.path.split(/[\\/]/).at(-1) ?? '' : ''
      return { kind: 'ask', reason: `Upload "${file}" to ${env.currentHost() ?? 'the current page'}` }
    }
    case 'browser_eval': return { kind: 'ask', reason: 'Run script inside the page of the agent browser' }
    case 'browser_cdp': return { kind: 'ask', reason: 'Run a DevTools protocol command inside the agent browser' }
    case 'browser_type':
      return args.submit === true && id !== undefined
        ? { kind: 'ask', reason: `Submit the form from field ${describe(env, id)}` }
        : { kind: 'allow' }
    case 'browser_press': {
      const elem = id === undefined ? undefined : env.elem(id)
      return typeof args.key === 'string' && ENTER_KEYS.has(args.key) && elem?.type === 'password' && id !== undefined
        ? { kind: 'ask', reason: `Submit the form from field ${describe(env, id)}` }
        : { kind: 'allow' }
    }
    case 'browser_click': {
      const elem = id === undefined ? undefined : env.elem(id)
      return elem !== undefined && id !== undefined && args.hover !== true && isSubmitControl(elem)
        ? { kind: 'ask', reason: `Click ${describe(env, id)}, which sends a form` }
        : { kind: 'allow' }
    }
    default: return { kind: 'allow' }
  }
}
