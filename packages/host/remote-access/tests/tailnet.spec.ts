import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SubprocessRuntime } from '@eddym06/traceagent-subprocess'
import { Tailnet, type PublishedPort } from '../src/tailnet.ts'
import {
  isDaemonDown, lastLine, parseJson, readAccounts, readServe, readStatus, resolveTailscaleSpec, tailscaleCandidates,
  type TailscaleConfig,
} from '../src/tailscale.ts'
import { DNS, DOWN, HTTPS_PAGE, LOGIN_PAGE, fakeTailscale, status, type FakeMachine } from './fake-tailscale.ts'

const open: Tailnet[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map(tailnet => tailnet.dispose()))
})

const MINE = 'http://127.0.0.1:3080'

function bench(
  machine: Partial<FakeMachine> = {},
  options: { config?: TailscaleConfig; published?: PublishedPort; runtime?: boolean } = {},
) {
  const fake = fakeTailscale(machine)
  let published = options.published
  const grants = new Set<string>()
  const trust = vi.fn((name: string) => {
    grants.add(name)
    return () => { grants.delete(name) }
  })
  const tailnet = new Tailnet({
    runtime: () => (options.runtime === false ? undefined : fake.runtime as unknown as SubprocessRuntime),
    port: () => 3080,
    trust,
    published: () => published,
    remember: (next) => {
      published = next
      return Promise.resolve()
    },
  }, resolveTailscaleSpec({ urlTimeoutMs: 30, ...options.config }), 'linux', {})
  open.push(tailnet)
  return { tailnet, ...fake, grants, trust, published: () => published }
}

/** Answer a waiting command with the sign-in page, as `login` does on stderr. */
const signInPage: FakeMachine['onWaiting'] = (child) => {
  child.stderr.write(`\nTo authenticate, visit:\n\n\t${LOGIN_PAGE}\n\n`)
}

/** Answer `serve` as a tailnet without HTTPS does. */
const httpsPage: FakeMachine['onWaiting'] = (child) => {
  child.stdout.write(`Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         ${HTTPS_PAGE}\n\n`)
}

describe('tailscale settings', () => {
  it('applies defaults and refuses a pattern that does not compile', () => {
    expect(resolveTailscaleSpec({})).toMatchObject({ httpsPort: 443, command: undefined })
    expect(() => resolveTailscaleSpec({ authUrlPattern: '(' })).toThrow('authUrlPattern')
  })

  it('looks on PATH and then where each installer puts the CLI', () => {
    expect(tailscaleCandidates('/opt/ts', 'win32', {})).toEqual(['/opt/ts'])
    expect(tailscaleCandidates(undefined, 'win32', { ProgramFiles: 'D:\\Apps' }))
      .toEqual(['tailscale', join('D:\\Apps', 'Tailscale', 'tailscale.exe')])
    expect(tailscaleCandidates(undefined, 'win32', {})[1]).toContain('Program Files')
    expect(tailscaleCandidates(undefined, 'darwin', {})).toContain('/Applications/Tailscale.app/Contents/MacOS/Tailscale')
    expect(tailscaleCandidates(undefined, 'linux', {})).toContain('/usr/bin/tailscale')
  })
})

describe('CLI output', () => {
  it('reads each backend state', () => {
    const phase = (state: string): string | undefined =>
      readStatus(JSON.parse(status(fakeTailscale({ state }).machine)))?.phase
    expect(['NeedsLogin', 'NeedsMachineAuth', 'Stopped', 'NoState', 'Starting', 'Running'].map(phase))
      .toEqual(['needs-login', 'needs-approval', 'stopped', 'not-running', 'starting', 'ready'])
    expect(phase('SomethingNew')).toBeUndefined()
    expect(readStatus('text')).toBeUndefined()
  })

  it('names the account, this machine, and the phones', () => {
    const { machine } = fakeTailscale({
      peers: [
        { HostName: 'pixel', OS: 'android', Online: true },
        { HostName: 'localhost', DNSName: 'iphone-de-ana.tail0000.ts.net.', OS: 'iOS', Online: false },
        { HostName: 'localhost', OS: 'iOS' },
        { HostName: 'nas', OS: 'linux', Online: true },
      ],
    })
    expect(readStatus(JSON.parse(status(machine)))).toEqual({
      phase: 'ready',
      dnsName: DNS,
      login: 'ana@example.com',
      tailnet: 'ana@example.com',
      httpsReady: true,
      authUrl: '',
      phones: [
        { name: 'pixel', os: 'android', online: true },
        { name: 'iphone-de-ana', os: 'ios', online: false },
        { name: '', os: 'ios', online: false },
      ],
    })
    expect(readStatus({ BackendState: 'Running' })).toMatchObject({ phase: 'dns-off', dnsName: '', phones: [] })
  })

  it('reads the signed-in accounts', () => {
    expect(readAccounts([
      { id: 'a', account: 'ana@github', tailnet: 'ana.github', selected: true },
      { id: 'b', account: '', nickname: 'work', tailnet: 'work' },
      { account: 'no id' },
    ])).toEqual([
      { id: 'a', account: 'ana@github', tailnet: 'ana.github', current: true },
      { id: 'b', account: 'work', tailnet: 'work', current: false },
    ])
    expect(readAccounts({})).toEqual([])
  })

  it('judges what the HTTPS port serves', () => {
    const web = (handlers: unknown) => ({ TCP: { 443: { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: handlers } } })
    const read = (value: unknown) => readServe(value, DNS, 443)
    expect(read({})).toEqual({ kind: 'free' })
    expect(read(web({ '/': { Proxy: MINE } }))).toEqual({ kind: 'loopback', port: 3080 })
    expect(read(web({ '/': { Proxy: 'localhost:9' } }))).toEqual({ kind: 'loopback', port: 9 })
    for (const other of [
      { TCP: { 443: { TCPForward: '127.0.0.1:22' } } },
      web({ '/': { Proxy: MINE }, '/files': { Path: '/tmp' } }),
      web({ '/': { Path: '/tmp' } }),
      web({ '/': { Proxy: 'http://10.0.0.2:80' } }),
      web({ '/': { Proxy: 'http://127.0.0.1' } }),
      web({ '/': { Proxy: 'http://[' } }),
      { ...web({ '/': { Proxy: MINE } }), AllowFunnel: { [`${DNS}:443`]: true } },
    ]) expect(read(other)).toEqual({ kind: 'other' })
  })

  it('tells a stopped service from other failures', () => {
    expect(isDaemonDown(DOWN)).toBe(true)
    expect(isDaemonDown('access denied')).toBe(false)
    expect(parseJson('warning: x')).toBeUndefined()
    expect(lastLine('a\n b \n\n')).toBe('b')
    expect(lastLine('')).toBe('')
  })
})

describe('Tailnet state', () => {
  it('reports each point before this machine is connected', async () => {
    expect((await bench({}, { runtime: false }).tailnet.state()).phase).toBe('unavailable')
    expect((await bench({ installed: false }).tailnet.state()).phase).toBe('not-installed')
    expect((await bench({ daemon: false }).tailnet.state()).phase).toBe('not-running')
    for (const [state, phase] of [['NeedsLogin', 'needs-login'], ['Stopped', 'stopped']] as const) {
      expect(await bench({ state }).tailnet.state()).toMatchObject({ phase })
    }
    expect(await bench({ magicDns: false }).tailnet.state()).toMatchObject({ phase: 'dns-off' })
  })

  it('omits the account while signed out', async () => {
    const fake = bench()
    fake.machine.replies.set('status --json', { code: 0, stdout: JSON.stringify({ BackendState: 'NeedsLogin' }) })
    expect(await fake.tailnet.state()).toEqual({
      phase: 'needs-login',
      accounts: [{ id: 'fd0a', account: 'ana@example.com', tailnet: 'ana@example.com', current: true }],
      phones: [],
      httpsReady: false,
    })
  })

  it('reports a CLI that fails in some other way', async () => {
    const odd = bench()
    odd.machine.replies.set('status --json', { code: 1, stderr: 'access denied\n' })
    expect(await odd.tailnet.state()).toMatchObject({ phase: 'error', error: 'access denied' })
    const thrown = bench()
    thrown.machine.replies.set('status --json', new Error('spawn EPERM'))
    expect(await thrown.tailnet.state()).toMatchObject({ phase: 'error', error: 'spawn EPERM' })
    const other = bench()
    other.runtime.spawn.mockImplementationOnce(() => { throw 'no handle' })
    expect(await other.tailnet.state()).toMatchObject({ phase: 'error', error: 'no handle' })
  })

  it('shares one reading between callers that ask together', async () => {
    const fake = bench()
    await Promise.all([fake.tailnet.state(), fake.tailnet.state()])
    expect(fake.calls.filter(call => call === 'status --json')).toHaveLength(1)
  })

  it('accepts the tailnet name on /api only while it points here', async () => {
    const fake = bench({ served: MINE })
    expect(await fake.tailnet.state()).toMatchObject({ phase: 'published', url: `https://${DNS}`, device: DNS })
    await fake.tailnet.state()
    expect(fake.trust).toHaveBeenCalledTimes(1)
    expect(fake.grants).toEqual(new Set([DNS]))
    fake.machine.served = undefined
    expect(await fake.tailnet.state()).toMatchObject({ phase: 'ready' })
    expect(fake.grants.size).toBe(0)
  })

  it('names a non-standard HTTPS port in the address', async () => {
    const fake = bench({}, { config: { httpsPort: 8443 } })
    fake.machine.replies.set('serve status --json', {
      code: 0,
      stdout: JSON.stringify({ TCP: { 8443: { HTTPS: true } }, Web: { [`${DNS}:8443`]: { Handlers: { '/': { Proxy: MINE } } } } }),
    })
    expect(await fake.tailnet.address()).toBe(`https://${DNS}:8443`)
  })

  it('moves its own publication to the port this run listens on', async () => {
    const fake = bench({ served: 'http://127.0.0.1:50111' }, { published: { port: 50111 } })
    expect(await fake.tailnet.state()).toMatchObject({ phase: 'published' })
    expect(fake.calls).toContain('serve --bg --https=443 http://127.0.0.1:3080')
    expect(fake.published()).toEqual({ port: 3080 })
  })

  it('leaves a port another program holds', async () => {
    const fake = bench({ served: 'http://127.0.0.1:9999' })
    expect(await fake.tailnet.state()).toMatchObject({ phase: 'port-taken' })
    expect(fake.machine.served).toBe('http://127.0.0.1:9999')
    expect(await fake.tailnet.publish()).toEqual({ ok: false, code: 'port-taken' })
    expect(await fake.tailnet.publish(true)).toEqual({ ok: true })
    expect(fake.machine.served).toBe(MINE)
  })
})

describe('publishing', () => {
  it('points serve at this server and records the port', async () => {
    const fake = bench()
    expect(await fake.tailnet.publish()).toEqual({ ok: true })
    expect(fake.published()).toEqual({ port: 3080 })
    expect(fake.grants).toEqual(new Set([DNS]))
    // Asked again, nothing is spawned to change anything.
    fake.calls.length = 0
    expect(await fake.tailnet.publish()).toEqual({ ok: true })
    expect(fake.calls.some(call => call.startsWith('serve --bg'))).toBe(false)
  })

  it('refuses while Tailscale cannot publish', async () => {
    expect(await bench({ installed: false }).tailnet.publish()).toEqual({ ok: false, code: 'not-ready' })
    expect(await bench({ state: 'Stopped' }).tailnet.publish()).toEqual({ ok: false, code: 'not-ready' })
  })

  it('waits for the person to allow HTTPS, then is published', async () => {
    const fake = bench({ certs: false, onWaiting: httpsPage })
    expect(await fake.tailnet.publish()).toEqual({ ok: false, code: 'pending' })
    expect(await fake.tailnet.state()).toMatchObject({
      phase: 'ready', httpsReady: false, pending: { action: 'enable-https', url: HTTPS_PAGE },
    })
    fake.machine.served = MINE
    fake.machine.certs = true
    fake.waiting[0]!.finish(0)
    await vi.waitFor(async () => {
      const state = await fake.tailnet.state()
      expect(state.pending).toBeUndefined()
      expect(state.phase).toBe('published')
    })
  })

  it('reports the refusal of serve in the CLI\'s words', async () => {
    const fake = bench({
      certs: false,
      onWaiting: (child) => {
        child.stderr.write('error: access denied\n')
        child.finish(1)
      },
    })
    expect(await fake.tailnet.publish()).toEqual({ ok: false, code: 'failed', detail: 'error: access denied' })
    expect(await fake.tailnet.state()).toMatchObject({ error: 'error: access denied' })
    expect(fake.published()).toBeUndefined()
  })

  it('reports a serve that ends without publishing', async () => {
    const fake = bench({ certs: false, onWaiting: (child) => { child.finish(0) } })
    expect(await fake.tailnet.publish())
      .toEqual({ ok: false, code: 'failed', detail: 'serve did not publish this server' })
  })

  it('removes only its own publication', async () => {
    const fake = bench({ served: MINE }, { published: { port: 3080 } })
    await fake.tailnet.state()
    await fake.tailnet.unpublish()
    expect(fake.machine.served).toBeUndefined()
    expect(fake.published()).toBeUndefined()
    expect(fake.grants.size).toBe(0)

    const other = bench({ served: 'http://127.0.0.1:9999' })
    await other.tailnet.unpublish()
    expect(other.machine.served).toBe('http://127.0.0.1:9999')
  })
})

describe('accounts', () => {
  const two = [
    { id: 'fd0a', account: 'ana@example.com', tailnet: 'ana@example.com', selected: true },
    { id: 'cd71', account: 'ana@github', tailnet: 'ana.github', selected: false },
  ]

  it('keeps the CLI\'s reason on screen when Tailscale then goes away', async () => {
    const fake = bench({ accounts: [], onWaiting: (child) => { child.finish(1) } })
    await fake.tailnet.signIn()
    fake.machine.installed = false
    expect(await fake.tailnet.state()).toMatchObject({ phase: 'not-installed', error: 'the Tailscale command stopped before finishing' })
  })

  it('shows the sign-in page and finishes when the person does', async () => {
    const fake = bench({ state: 'NeedsLogin', accounts: [], onWaiting: signInPage })
    expect(await fake.tailnet.signIn()).toEqual({ ok: true })
    expect(await fake.tailnet.state()).toMatchObject({ pending: { action: 'sign-in', url: LOGIN_PAGE } })
    fake.machine.state = 'Running'
    fake.waiting[0]!.finish(0)
    await vi.waitFor(async () => { expect((await fake.tailnet.state()).pending).toBeUndefined() })
    expect((await fake.tailnet.state()).error).toBeUndefined()
    expect(fake.calls).not.toContain('switch fd0a')
  })

  it('takes the page from the daemon while the command has printed none', async () => {
    const fake = bench({ state: 'NeedsLogin', authUrl: LOGIN_PAGE })
    expect(await fake.tailnet.signIn()).toEqual({ ok: true })
    expect(await fake.tailnet.state()).toMatchObject({ pending: { url: LOGIN_PAGE } })
    fake.machine.authUrl = ''
    expect((await fake.tailnet.state()).pending).toEqual({ action: 'sign-in' })
  })

  it('keeps the pending sign-in while the daemon stops answering', async () => {
    const fake = bench({ onWaiting: signInPage })
    await fake.tailnet.signIn()
    fake.machine.daemon = false
    expect(await fake.tailnet.state()).toMatchObject({ phase: 'not-running', pending: { action: 'sign-in' } })
  })

  it('returns to the previous account when a sign-in is abandoned', async () => {
    const fake = bench({ accounts: two, onWaiting: signInPage })
    await fake.tailnet.signIn()
    await fake.tailnet.cancel()
    expect(fake.waiting[0]!.terminated()).toBe(true)
    expect(fake.calls).toContain('switch fd0a')
    expect((await fake.tailnet.state()).error).toBeUndefined()
    await fake.tailnet.cancel()
  })

  it('gives up on a sign-in left open too long', async () => {
    const fake = bench({ onWaiting: signInPage }, { config: { pendingTimeoutMs: 5, urlTimeoutMs: 30 } })
    await fake.tailnet.signIn()
    await vi.waitFor(() => { expect(fake.calls).toContain('switch fd0a') })
    expect((await fake.tailnet.state()).error).toContain(LOGIN_PAGE)
  })

  it('reports a command that dies with and without a message', async () => {
    const silent = bench({ accounts: [], onWaiting: (child) => { child.finish(1) } })
    expect(await silent.tailnet.signIn())
      .toEqual({ ok: false, code: 'failed', detail: 'the Tailscale command stopped before finishing' })
    const broken = bench({ accounts: [], onWaiting: (child) => { child.fail(new Error('pipe lost')) } })
    expect(await broken.tailnet.signIn()).toEqual({ ok: false, code: 'failed', detail: 'Error: pipe lost' })
  })

  it('cannot sign in without the CLI', async () => {
    expect(await bench({ installed: false }).tailnet.signIn()).toEqual({ ok: false, code: 'not-ready' })
  })

  it('reconnects with `up`', async () => {
    const fake = bench({ state: 'Stopped', onWaiting: (child) => { child.finish(0) } })
    expect(await fake.tailnet.connect()).toEqual({ ok: true })
    expect(fake.calls).toContain('up')
  })

  it('switches only to an account the CLI listed', async () => {
    const fake = bench({ accounts: two })
    expect(await fake.tailnet.switchAccount('zz; rm')).toEqual({ ok: false, code: 'not-ready' })
    expect(await fake.tailnet.switchAccount('cd71')).toEqual({ ok: true })
    expect(fake.calls).toContain('switch cd71')
    expect(await bench({ installed: false }).tailnet.switchAccount('cd71')).toEqual({ ok: false, code: 'not-ready' })
  })

  it('signs out and reports a refusal', async () => {
    const fake = bench()
    expect(await fake.tailnet.signOut()).toEqual({ ok: true })
    expect((await fake.tailnet.state()).phase).toBe('needs-login')
    const failing = bench()
    failing.machine.replies.set('logout', { code: 1, stderr: 'not logged in\n' })
    expect(await failing.tailnet.signOut()).toEqual({ ok: false, code: 'failed', detail: 'not logged in' })
    expect(await bench({ installed: false }).tailnet.signOut()).toEqual({ ok: false, code: 'not-ready' })
  })
})
