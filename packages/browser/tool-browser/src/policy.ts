/**
 * Which addresses the browser may reach. Local development servers are always
 * allowed (testing the user's own app is the main use); cloud metadata
 * endpoints and browser-internal schemes never are.
 * @module @eddym06/traceagent-tool-browser/src/policy
 */

/** Deployment-tunable reach of the browser. */
export interface BrowserPolicy {
  /** When non-empty, only these hosts (and their subdomains) may be visited. */
  readonly allowedHosts?: readonly string[]
  /** Hosts refused in addition to the built-in list. */
  readonly blockedHosts?: readonly string[]
  /** Allow `file:` URLs. Off by default: a page must not read the user's disk. */
  readonly allowFileUrls?: boolean
}

const ALWAYS_BLOCKED_HOSTS = ['169.254.169.254', 'metadata.google.internal', 'metadata.goog', '100.100.100.200']
const BLOCKED_SCHEMES = new Set(['chrome:', 'chrome-extension:', 'devtools:', 'view-source:', 'edge:'])

function hostMatches(host: string, pattern: string): boolean {
  const p = pattern.toLowerCase().replace(/^\*\./, '')
  return host === p || host.endsWith(`.${p}`)
}

/**
 * Decide whether a URL may be loaded.
 * @param raw - the URL a navigation or subresource asks for.
 * @param policy - the deployment policy.
 * @param options - `subresource` relaxes the rule for `data:`/`blob:` payloads a page makes for itself.
 * @returns a refusal reason, or undefined when the URL is allowed.
 */
export function checkUrl(raw: string, policy: BrowserPolicy, options: { subresource?: boolean } = {}): string | undefined {
  let url: URL
  try { url = new URL(raw) } catch { return `"${raw}" is not a valid absolute URL` }
  if (BLOCKED_SCHEMES.has(url.protocol)) return `${url.protocol} pages are not reachable from the agent browser`
  if (url.protocol === 'file:') return policy.allowFileUrls === true ? undefined : 'file: URLs are disabled; serve the file over http://localhost instead'
  if (url.protocol === 'about:' || url.protocol === 'data:' || url.protocol === 'blob:') {
    if (options.subresource === true || raw === 'about:blank') return undefined
    return `${url.protocol} URLs cannot be opened directly`
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return `${url.protocol} URLs are not supported`
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  for (const blocked of [...ALWAYS_BLOCKED_HOSTS, ...(policy.blockedHosts ?? [])]) {
    if (hostMatches(host, blocked)) return `${host} is blocked by policy`
  }
  const allowed = policy.allowedHosts ?? []
  if (allowed.length > 0 && options.subresource !== true && !allowed.some(pattern => hostMatches(host, pattern))) {
    return `${host} is not in the allowed hosts list (${allowed.join(', ')})`
  }
  return undefined
}

/**
 * Turn what a model typed into an absolute URL: bare `localhost:5173` gets `http://`, other bare hosts get `https://`.
 * @param input - the address as given.
 * @returns the address with a scheme.
 */
export function normalizeUrl(input: string): string {
  const url = input.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(localhost|127\.0\.0\.1|\[::1\]):\d*/i.test(url)) return url
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url)) return `http://${url}`
  return `https://${url}`
}
