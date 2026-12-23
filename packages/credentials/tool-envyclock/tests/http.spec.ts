import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { planRequest, sendRequest } from '../src/http.ts'
import type { HttpTemplate } from '../src/http.ts'
import { mountHarness, typing } from './harness.ts'

const SECRET = 'fake "value"&more'
const closers: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

async function serve(respond: (request: IncomingMessage, response: ServerResponse, body: string) => void): Promise<string> {
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => { respond(request, response, Buffer.concat(chunks).toString('utf8')) })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  closers.push(() => new Promise((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }))
  return `127.0.0.1:${String((server.address() as AddressInfo).port)}`
}

function template(overrides: Partial<HttpTemplate>): HttpTemplate {
  return { method: 'GET', url: 'https://api.example.com/<<KEY>>', headers: [], ...overrides }
}

const LIMITS = { maxBytes: 1000, signal: new AbortController().signal }
const VALUES = new Map([['KEY', SECRET]])

describe('planRequest', () => {
  it('settles the host and collects every name once', () => {
    const plan = planRequest(template({
      url: 'https://API.example.com:8443/v1?a=<< KEY >>', headers: [{ name: 'X-Key', value: '<<KEY>>:<<TWO>>' }],
      body: '<<THREE>>', basicAuth: { username: '<<USER>>', password: '<<PASS>>' },
    }))
    expect(plan.host).toBe('api.example.com:8443')
    expect(plan.names).toEqual(['KEY', 'TWO', 'THREE', 'USER', 'PASS'])
  })

  it.each([
    ['a value in the host', 'https://<<KEY>>.example.com/', /not in its host/],
    ['a relative address', '/v1/<<KEY>>', /full https address/],
    ['an address the platform cannot parse', 'https://[bad/<<KEY>>', /full https address/],
    ['another scheme', 'file:///etc/<<KEY>>', /full https address/],
    ['a login in the address', 'https://me:pw@api.example.com/<<KEY>>', /basic_auth/],
    ['plain http to another machine', 'http://api.example.com/<<KEY>>', /must use https/],
    ['no value at all', 'https://api.example.com/', /uses no stored value/],
  ])('refuses %s', (_label, url, message) => {
    expect(() => planRequest(template({ url }))).toThrow(message)
  })

  it.each(['http://localhost:3000/<<KEY>>', 'http://127.0.0.1/<<KEY>>', 'http://[::1]:80/<<KEY>>'])('allows plain http to this machine: %s', (url) => {
    expect(planRequest(template({ url })).names).toEqual(['KEY'])
  })

  it('settles the host the platform will connect to, whatever follows a backslash or a fragment', () => {
    for (const url of ['https://good.example.com\\@evil.example.com/<<KEY>>', 'https://good.example.com#@evil.example.com/<<KEY>>']) {
      expect(planRequest(template({ url })).host).toBe('good.example.com')
      expect(new URL(url).host).toBe('good.example.com')
    }
  })

  it('refuses a header name that is not one', () => {
    expect(() => planRequest(template({ headers: [{ name: 'X Key\r\n', value: 'a' }] }))).toThrow(/is not a header name/)
  })
})

describe('sendRequest', () => {
  it('writes the value the way each body format needs it', async () => {
    const bodies: string[] = []
    const host = await serve((_request, response, body) => { bodies.push(body); response.end('ok') })
    const send = (type: string | undefined, body: string): Promise<unknown> => sendRequest(planRequest({
      method: 'POST', url: `http://${host}/`, headers: type === undefined ? [] : [{ name: 'content-type', value: type }], body,
    }), VALUES, LIMITS)
    await send('application/json', '{"key":"<<KEY>>"}')
    await send('application/x-www-form-urlencoded', 'key=<<KEY>>')
    await send(undefined, 'key <<KEY>>')
    expect(JSON.parse(bodies[0] ?? '')).toEqual({ key: SECRET })
    expect(new URLSearchParams(bodies[1]).get('key')).toBe(SECRET)
    expect(bodies[2]).toBe(`key ${SECRET}`)
  })

  it('fills a login whose name is a stored value too', async () => {
    let login = ''
    const host = await serve((request, response) => { login = request.headers.authorization ?? ''; response.end() })
    await sendRequest(planRequest(template({ url: `http://${host}/`, basicAuth: { username: '<<KEY>>', password: '' } })), VALUES, LIMITS)
    expect(login).toBe(`Basic ${Buffer.from(`${SECRET}:`).toString('base64')}`)
  })

  it('returns a redirect instead of following it, without cookies', async () => {
    let elsewhere = 0
    const other = await serve((_request, response) => { elsewhere += 1; response.end() })
    const host = await serve((_request, response) => {
      response.writeHead(302, { 'location': `http://${other}/`, 'set-cookie': 'session=fake' })
      response.end()
    })
    const answer = await sendRequest(planRequest(template({ url: `http://${host}/<<KEY>>` })), VALUES, LIMITS)
    expect(answer.status).toBe(302)
    expect(answer.headers.map(header => header.name)).toContain('location')
    expect(answer.headers.map(header => header.name)).not.toContain('set-cookie')
    expect(elsewhere).toBe(0)
  })

  it('cuts a long body and leaves out one that is not text', async () => {
    const host = await serve((request, response) => {
      if (request.url === '/binary') response.setHeader('content-type', 'image/png')
      response.end('x'.repeat(5000))
    })
    const get = (path: string): ReturnType<typeof sendRequest> =>
      sendRequest(planRequest(template({ url: `http://${host}${path}`, headers: [{ name: 'x-key', value: '<<KEY>>' }] })), VALUES, LIMITS)
    const long = await get('/')
    expect(long).toMatchObject({ truncated: true })
    expect(long.body).toHaveLength(1000)
    expect(await get('/binary')).toMatchObject({ body: '(image/png content is not shown)', truncated: false })
  })

  it('accepts an answer without a body', async () => {
    const host = await serve((_request, response) => { response.writeHead(204); response.end() })
    expect(await sendRequest(planRequest(template({ url: `http://${host}/<<KEY>>` })), VALUES, LIMITS)).toMatchObject({ status: 204, body: '' })
  })

  it('refuses a value with line breaks in a header without quoting it', async () => {
    const plan = planRequest(template({ headers: [{ name: 'x-key', value: '<<KEY>>' }] }))
    const failure = await sendRequest(plan, new Map([['KEY', 'fake\nvalue']]), LIMITS).catch((error: unknown) => error)
    expect((failure as Error).message).toBe('a stored value with line breaks cannot be sent in a header')
  })
})

describe('envyclock_http', () => {
  async function call(
    args: Record<string, unknown>, options: { hosts?: string[]; reject?: boolean; timeout?: number } = {},
  ): Promise<{ text: string; approvals: string[] }> {
    const harness = await mountHarness([
      toolCallResponse('c1', 'envyclock_request', {
        reason: 'I need it to test.', values: [{ name: 'KEY', label: 'Key', purpose: 'Opens it.', hosts: options.hosts ?? [] }],
      }),
      toolCallResponse('c2', 'envyclock_http', args), textResponse('done'),
    ], options.timeout === undefined ? {} : { requestTimeoutMs: options.timeout })
    closers.push(() => harness.dispose())
    harness.user.form = typing({ KEY: 'fake-plain-value' })
    if (options.reject === true) harness.user.approve = () => 'rejected'
    await harness.say('go')
    return { text: harness.result('envyclock_http'), approvals: harness.user.approvals.map(request => request.reason ?? '') }
  }

  it('asks before a host the user has not approved, and sends nothing after a no', async () => {
    let requests = 0
    const host = await serve((_request, response) => { requests += 1; response.end('hello') })
    const args = { method: 'GET', url: `http://${host}/<<KEY>>` }
    const allowed = await call(args)
    expect(allowed.approvals).toEqual([`EnvyClock: send KEY to ${host}`])
    expect(allowed.text).toContain('hello')
    const rejected = await call(args, { reject: true })
    expect(rejected.text).toContain('did not allow this use')
    expect(requests).toBe(1)
  })

  it('says when the body was cut', async () => {
    const host = await serve((_request, response) => { response.end('x'.repeat(40_000)) })
    expect((await call({ method: 'GET', url: `http://${host}/<<KEY>>` }, { hosts: [host] })).text).toContain('[the rest of the body was cut]')
  })

  it('reports a host that does not answer and one it cannot reach, without the address it filled in', async () => {
    const silent = await serve(() => {})
    expect((await call({ method: 'GET', url: `http://${silent}/<<KEY>>` }, { hosts: [silent], timeout: 100 })).text).toContain('did not answer in time')
    const refused = await call({ method: 'GET', url: 'http://127.0.0.1:1/<<KEY>>' }, { hosts: ['127.0.0.1:1'] })
    expect(refused.text).toContain('the request to 127.0.0.1:1 failed')
    expect(refused.text).not.toContain('fake-plain-value')
    // This one fails before the platform has a cause to report.
    const breaks = await call({ method: 'GET', url: 'http://127.0.0.1:1/', headers: [{ name: 'x-key', value: '<<KEY>>\n' }] }, { hosts: ['127.0.0.1:1'] })
    expect(breaks.text).toContain('failed: ')
  })
})
