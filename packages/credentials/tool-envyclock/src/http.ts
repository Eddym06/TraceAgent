/**
 * The web request behind `envyclock_http`. The harness sends it itself, so a
 * stored value goes from the vault to the approved host without entering a
 * process, a file, or the conversation.
 * @module @eddym06/traceagent-tool-envyclock/http
 */

/** One request header. */
export interface HttpHeader {
  readonly name: string
  readonly value: string
}

/** A request whose URL, headers, body, and login may hold `<<NAME>>` placeholders. */
export interface HttpTemplate {
  readonly method: string
  readonly url: string
  readonly headers: readonly HttpHeader[]
  readonly body?: string
  readonly basicAuth?: { readonly username: string; readonly password: string }
}

/** A template whose destination is settled and whose placeholders are known. */
export interface HttpPlan {
  readonly template: HttpTemplate
  /** Value names the placeholders use, each once. */
  readonly names: readonly string[]
  /** Destination host, with its port when it is not the scheme's own. */
  readonly host: string
}

/** What came back. */
export interface HttpAnswer {
  readonly status: number
  readonly headers: readonly HttpHeader[]
  readonly body: string
  /** Whether the body was cut at the byte limit. */
  readonly truncated: boolean
}

/** Not `{{NAME}}`: the system prompt reads that as one of its own variables, and PTC mode puts tool descriptions there. */
const PLACEHOLDER = /<<\s*([A-Z][A-Z0-9_]*)\s*>>/g
/** Scheme and authority exactly as the URL parser splits them, so nothing after the match can change the host. */
const ORIGIN = /^https?:\/\/[^/?#\\]+/i
const LOOPBACK = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i
/** Media types whose body is text a model can read. */
const TEXT_TYPE = /^(?:text\/|application\/(?:[\w.-]+\+)?(?:json|xml|x-www-form-urlencoded|javascript|yaml|x-ndjson))/i

function namesIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map(match => match[1] as string)
}

function fill(text: string, values: ReadonlyMap<string, string>, encode: (value: string) => string): string {
  return text.replace(PLACEHOLDER, (_match, name: string) => encode(values.get(name) as string))
}

/**
 * Check a template and settle where it goes, before any value is read.
 * @param template - the request the model wrote.
 * @returns the plan with the destination host and the value names.
 * @throws when the destination is not a plain https address, or no value is used.
 */
export function planRequest(template: HttpTemplate): HttpPlan {
  const origin = ORIGIN.exec(template.url)?.[0]
  if (origin?.includes('<<') === true) throw new Error('a value may go in the path or the query of the url, not in its host')
  if (origin === undefined || !URL.canParse(origin)) throw new Error('url must be a full https address')
  const url = new URL(origin)
  if (url.username !== '' || url.password !== '') throw new Error('put the login in basic_auth instead of the url')
  if (url.protocol !== 'https:' && !LOOPBACK.test(url.hostname)) {
    throw new Error('url must use https, so nobody on the way can read the value')
  }
  const badHeader = template.headers.find(header => !HEADER_NAME.test(header.name))
  if (badHeader !== undefined) throw new Error(`"${badHeader.name}" is not a header name`)
  const names = [...new Set([
    template.url,
    ...template.headers.map(header => header.value),
    template.body ?? '',
    template.basicAuth?.username ?? '',
    template.basicAuth?.password ?? '',
  ].flatMap(namesIn))]
  if (names.length === 0) {
    throw new Error('the request uses no stored value; write <<NAME>> where the value goes, or use web_fetch for a request without one')
  }
  return { template, names, host: url.host }
}

/** How a value is written inside the body, so it cannot break out of the format around it. */
function bodyEncoder(headers: readonly HttpHeader[]): (value: string) => string {
  const type = headers.find(header => header.name.toLowerCase() === 'content-type')?.value ?? ''
  if (/json/i.test(type)) return value => JSON.stringify(value).slice(1, -1)
  if (/x-www-form-urlencoded/i.test(type)) return encodeURIComponent
  return value => value
}

function headerValue(value: string): string {
  // The platform's own error for this quotes the value.
  if (/[\r\n\0]/.test(value)) throw new Error('a stored value with line breaks cannot be sent in a header')
  return value
}

async function readBody(response: Response, maxBytes: number): Promise<{ body: string; truncated: boolean }> {
  const type = response.headers.get('content-type') ?? ''
  if (response.body === null) return { body: '', truncated: false }
  if (type !== '' && !TEXT_TYPE.test(type)) {
    await response.body.cancel()
    return { body: `(${type} content is not shown)`, truncated: false }
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk.subarray(0, maxBytes - size))
    size += chunk.length
    // Leaving the loop cancels the rest of the download.
    if (size > maxBytes) break
  }
  return { body: Buffer.concat(chunks).toString('utf8'), truncated: size > maxBytes }
}

/**
 * Send one planned request. Redirects are returned, not followed, because the
 * next address is one the user did not approve.
 * @param plan - the settled request.
 * @param values - plain value of every name in the plan.
 * @param limits - body size limit and the signal that ends the request.
 * @param limits.maxBytes - bytes of the response body to keep.
 * @param limits.signal - aborts the request.
 * @returns the answer, not yet masked.
 */
export async function sendRequest(
  plan: HttpPlan,
  values: ReadonlyMap<string, string>,
  limits: { readonly maxBytes: number; readonly signal: AbortSignal },
): Promise<HttpAnswer> {
  const { template } = plan
  const headers = new Headers()
  for (const header of template.headers) {
    headers.append(header.name, headerValue(fill(header.value, values, value => value)))
  }
  if (template.basicAuth !== undefined) {
    const login = `${fill(template.basicAuth.username, values, value => value)}:${fill(template.basicAuth.password, values, value => value)}`
    headers.set('authorization', `Basic ${Buffer.from(login, 'utf8').toString('base64')}`)
  }
  const response = await fetch(fill(template.url, values, encodeURIComponent), {
    method: template.method,
    headers,
    redirect: 'manual',
    signal: limits.signal,
    ...template.body === undefined ? {} : { body: fill(template.body, values, bodyEncoder(template.headers)) },
  })
  const { body, truncated } = await readBody(response, limits.maxBytes)
  return {
    status: response.status,
    // A session cookie is a credential the user never agreed to show the model.
    headers: [...response.headers].filter(([name]) => name !== 'set-cookie').map(([name, value]) => ({ name, value })),
    body,
    truncated,
  }
}
