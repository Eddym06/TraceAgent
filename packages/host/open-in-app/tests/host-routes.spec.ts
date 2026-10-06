/**
 * Host routes over a real WebServer booted through the vendored Loader
 * (the REAL-composition requirement), asserting the HTTP surface: the
 * connection trust fence, the one-pass catalog resolution the routes share,
 * icon serving with caching, the open route's wire validation, and the
 * stale-launcher (ENOENT) refresh. Host commands, launches, and PATH
 * resolution are faked through the package `internals` seam; the connection
 * service is a controllable stub (its real provider is the browser
 * composition); the filesystem is real.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import Loader from '@eddym06/cordis-plugin-loader'
import Include from '@eddym06/cordis-plugin-include'
import WebServer from '@eddym06/traceagent-host-webserver'
import type { NativeCommandRunner } from '@eddym06/traceagent-native-command'
import {
  createLaunchEnvironmentSnapshot, DSH_LAUNCH_ENVIRONMENT_KEY, type LaunchEnvironmentLayerInput,
} from '@eddym06/traceagent-launch-environment'
import * as OpenInApp from '../src/index.ts'
import { internals } from '../src/internals.ts'
import type { OpenInAppLauncher } from '../src/resolver.ts'

let root: string | undefined
let context: Context | undefined
/** Answer the connection stub gives every route until a test changes it. */
const trust: { rejection: 401 | 403 | undefined } = { rejection: undefined }

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  internals.catalog = {}
  delete internals.reveal
  trust.rejection = undefined
  vi.unstubAllEnvs()
})

/** PATH-resolution fake answering from a fixed name-to-path table. */
function pathTable(entries: Record<string, string> = {}): (name: string) => Promise<string | null> {
  return name => Promise.resolve(entries[name] ?? null)
}

/** Boot webserver + open-in-app rows through the real Loader. */
async function boot(layers: readonly LaunchEnvironmentLayerInput[] = []): Promise<string> {
  internals.catalog = { env: {}, ...internals.catalog }
  root = await mkdtemp(join(tmpdir(), 'dsh-open-in-app-loader-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    "- name: '@eddym06/traceagent-host-webserver'",
    '  config:',
    "    host: '127.0.0.1'",
    '    port: 0',
    "- name: '@eddym06/traceagent-host-open-in-app'",
    '  config:',
    '    probeTimeoutMs: 5000',
    '    iconTimeoutMs: 5000',
    '    launchWatchMs: 1000',
    '',
  ].join('\n'))

  context = new Context()
  context.provide(DSH_LAUNCH_ENVIRONMENT_KEY, createLaunchEnvironmentSnapshot(layers))
  context.baseUrl = pathToFileURL(root).href + '/'
  context.provide('connection', { requestRejection: () => trust.rejection } as never)
  // The plugin resolves PATH names through the composition's subprocess
  // capability; the not-found rejection is the provider's real signal.
  context.provide('subprocess', {
    resolveExecutable: () => Promise.reject(new Error('spec host resolves nothing')),
  } as never)
  await context.plugin(Loader)
  context.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@eddym06/traceagent-host-webserver', WebServer],
    ['@eddym06/traceagent-host-open-in-app', OpenInApp],
  ])
  context.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof context.loader.internal>
  await context.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await context.loader.await()
  expect([...context.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  return `http://127.0.0.1:${String(context.webServer.port)}`
}

/**
 * macOS host with a Cursor bundle (carrying an icon) under the temp
 * application root; the injected launcher records every spawn.
 */
function darwinFixture(home: string, launches: string[][]): void {
  const run: NativeCommandRunner = async (command, args) => {
    if (command === 'plutil') return { stdout: JSON.stringify({ CFBundleIconFile: 'AppIcon' }), stderr: '' }
    if (command === 'sips') {
      const out = args[args.length - 1]
      if (typeof out !== 'string') throw new Error('missing sips --out')
      await writeFile(out, 'png-bytes')
      return { stdout: '', stderr: '' }
    }
    throw new Error(`fixture rejects: ${command} ${args.join(' ')}`)
  }
  const launch: OpenInAppLauncher = (command, args) => {
    launches.push([command, ...args])
    return Promise.resolve()
  }
  internals.catalog = {
    platform: 'darwin',
    applicationRoots: [join(home, 'Applications')],
    run,
    launch,
    resolveExecutable: pathTable(),
  }
}

/** Create the Cursor bundle fixture with an icns under the temp home. */
async function cursorBundle(home: string): Promise<void> {
  await mkdir(join(home, 'Applications', 'Cursor.app', 'Contents', 'Resources'), { recursive: true })
  await writeFile(join(home, 'Applications', 'Cursor.app', 'Contents', 'Resources', 'AppIcon.icns'), 'icns')
}

describe('open-in-app host routes (real Loader composition)', () => {
  it.each(['project-env', 'user-env'] as const)('ignores materialized SSH markers from %s', async (source) => {
    vi.stubEnv('SSH_CONNECTION', 'stale-connection')
    vi.stubEnv('SSH_TTY', '/dev/pts/stale')
    internals.catalog = {
      platform: 'darwin', applicationRoots: [], env: process.env,
      run: () => Promise.reject(new Error('fixture rejects')), resolveExecutable: pathTable(),
    }
    const base = await boot([{ source, values: { SSH_CONNECTION: 'stale-connection', SSH_TTY: '/dev/pts/stale' } }])

    expect(await (await fetch(`${base}/open-in-app/apps`)).json()).toEqual({ apps: ['finder', 'terminal'] })
  })

  it.each([
    { SSH_CONNECTION: '10.0.0.2 55000 10.0.0.9 22' },
    { SSH_TTY: '/dev/pts/3' },
  ])('returns an empty catalog and refuses icons and launches over SSH: %j', async (env) => {
    const run = vi.fn<NativeCommandRunner>()
    const launch = vi.fn<OpenInAppLauncher>()
    const resolveExecutable = vi.fn(pathTable())
    internals.catalog = { platform: 'darwin', env, run, launch, resolveExecutable }
    const base = await boot([{ source: 'process', values: env }])

    const apps = await fetch(`${base}/open-in-app/apps`)
    expect(apps.status).toBe(200)
    expect(await apps.json()).toEqual({ apps: [] })
    expect((await fetch(`${base}/open-in-app/icon/finder`)).status).toBe(404)
    const open = await fetch(`${base}/open-in-app/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app: 'finder', path: root }),
    })
    expect(open.status).toBe(400)
    expect(run).not.toHaveBeenCalled()
    expect(resolveExecutable).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })

  it('keeps the function-plugin runtime surface to Loader exports', () => {
    expect(Object.keys(OpenInApp).sort()).toEqual(['Config', 'apply', 'inject', 'name'])
  })

  it('answers the connection rejection on every route, before any resolution runs', async () => {
    const run = vi.fn<NativeCommandRunner>()
    internals.catalog = { platform: 'darwin', run, resolveExecutable: pathTable() }
    const base = await boot()
    trust.rejection = 403
    expect((await fetch(`${base}/open-in-app/apps`)).status).toBe(403)
    expect((await fetch(`${base}/open-in-app/icon/finder`)).status).toBe(403)
    expect((await fetch(`${base}/open-in-app/open`, { method: 'POST' })).status).toBe(403)
    expect((await fetch(`${base}/open-in-app/stat`, { method: 'POST' })).status).toBe(403)
    expect((await fetch(`${base}/open-in-app/reveal`, { method: 'POST' })).status).toBe(403)
    // Rejected requests never reached the lazy catalog resolution.
    expect(run).not.toHaveBeenCalled()
    trust.rejection = 401
    expect((await fetch(`${base}/open-in-app/apps`)).status).toBe(401)
    trust.rejection = undefined
    expect((await fetch(`${base}/open-in-app/apps`)).status).toBe(200)
  })

  it('serves the resolved catalog, one cached icon, and launches from the same resolution', async () => {
    const launches: string[][] = []
    const home = await mkdtemp(join(tmpdir(), 'dsh-open-in-app-home-'))
    const workspace = join(home, 'workspace')
    await cursorBundle(home)
    await mkdir(workspace, { recursive: true })
    darwinFixture(home, launches)
    const base = await boot()
    try {
      const apps = await fetch(`${base}/open-in-app/apps`)
      expect(apps.status).toBe(200)
      expect(apps.headers.get('cache-control')).toBe('no-store')
      expect(await apps.json()).toEqual({ apps: ['finder', 'cursor', 'terminal'] })

      const icon = await fetch(`${base}/open-in-app/icon/cursor`)
      expect(icon.status).toBe(200)
      expect(icon.headers.get('content-type')).toBe('image/png')
      expect(await icon.text()).toBe('png-bytes')
      // Second read serves the per-process cache (same bytes, no re-extraction).
      expect(await (await fetch(`${base}/open-in-app/icon/cursor`)).text()).toBe('png-bytes')

      expect((await fetch(`${base}/open-in-app/icon/nonesuch`)).status).toBe(404)

      const open = await fetch(`${base}/open-in-app/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app: 'cursor', path: workspace }),
      })
      expect(open.status).toBe(200)
      expect(await open.json()).toEqual({ ok: true })
      // The launcher is the resolution's verified bundle, not a re-probe.
      expect(launches).toEqual([['open', '-a', join(home, 'Applications', 'Cursor.app'), workspace]])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('resolves the catalog once: list reads, menu opens, and launches share the pass', async () => {
    const launches: string[][] = []
    const home = await mkdtemp(join(tmpdir(), 'dsh-open-in-app-home-'))
    const workspace = join(home, 'workspace')
    await cursorBundle(home)
    await mkdir(workspace, { recursive: true })
    darwinFixture(home, launches)
    const resolveExecutable = vi.fn(pathTable())
    internals.catalog = { ...internals.catalog, resolveExecutable }
    const base = await boot()
    try {
      // Two list reads and a launch: detection ran once (macOS resolution
      // here is filesystem-only; the PATH resolver seat is the witness that
      // no second pass started).
      await fetch(`${base}/open-in-app/apps`)
      await fetch(`${base}/open-in-app/apps`)
      const open = await fetch(`${base}/open-in-app/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app: 'cursor', path: workspace }),
      })
      expect(open.status).toBe(200)
      expect(launches).toHaveLength(1)
      expect(resolveExecutable).not.toHaveBeenCalled()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('refreshes one entry after a missing launcher and drops it when it no longer resolves', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-open-in-app-home-'))
    const workspace = join(home, 'workspace')
    await cursorBundle(home)
    await mkdir(workspace, { recursive: true })
    const attempts: string[][] = []
    const enoent = (): Promise<void> => Promise.reject(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
    // First launch attempt: the resolved executable is gone; after the
    // refresh, the retried launch succeeds. Outcomes are thunks so no
    // rejection exists before the launcher consumes it.
    let launchOutcomes = [enoent, (): Promise<void> => Promise.resolve()]
    const launch: OpenInAppLauncher = (command, args) => {
      attempts.push([command, ...args])
      const next = launchOutcomes.shift()
      if (next === undefined) throw new Error('unexpected launch attempt')
      return next()
    }
    internals.catalog = {
      platform: 'darwin',
      applicationRoots: [join(home, 'Applications')],
      run: () => Promise.reject(new Error('fixture rejects')),
      launch,
      resolveExecutable: pathTable(),
    }
    const base = await boot()
    const openCursor = (): Promise<Response> => fetch(`${base}/open-in-app/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app: 'cursor', path: workspace }),
    })
    try {
      expect((await openCursor()).status).toBe(200)
      // Two attempts: the stale launcher, then the freshly resolved one.
      expect(attempts).toHaveLength(2)

      // Remove the bundle: the next missing launch cannot re-resolve, the
      // route reports the failure, and the entry leaves the served list.
      await rm(join(home, 'Applications', 'Cursor.app'), { recursive: true, force: true })
      launchOutcomes = [enoent]
      expect((await openCursor()).status).toBe(502)
      expect(await (await fetch(`${base}/open-in-app/apps`)).json())
        .toEqual({ apps: ['finder', 'terminal'] })
      // The unresolved entry also stops serving an icon.
      expect((await fetch(`${base}/open-in-app/icon/cursor`)).status).toBe(404)
      expect((await openCursor()).status).toBe(400)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('rejects wrong methods, non-JSON content, malformed bodies, unknown apps, and bad paths', async () => {
    const launches: string[][] = []
    const home = await mkdtemp(join(tmpdir(), 'dsh-open-in-app-home-'))
    await cursorBundle(home)
    darwinFixture(home, launches)
    const base = await boot()
    try {
      const wrongMethodApps = await fetch(`${base}/open-in-app/apps`, { method: 'POST' })
      expect(wrongMethodApps.status).toBe(405)
      expect(wrongMethodApps.headers.get('allow')).toBe('GET')
      expect((await fetch(`${base}/open-in-app/icon/cursor`, { method: 'POST' })).status).toBe(405)
      const wrongMethodOpen = await fetch(`${base}/open-in-app/open`)
      expect(wrongMethodOpen.status).toBe(405)
      expect(wrongMethodOpen.headers.get('allow')).toBe('POST')

      // Body-format validation: only an application/json ESSENCE is accepted;
      // a parameter smuggling the token elsewhere does not count.
      const form = await fetch(`${base}/open-in-app/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'app=cursor',
      })
      expect(form.status).toBe(415)
      const smuggled = await fetch(`${base}/open-in-app/open`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain;x=application/json' },
        body: JSON.stringify({ app: 'cursor', path: home }),
      })
      expect(smuggled.status).toBe(415)

      const post = (body: string): Promise<Response> => fetch(`${base}/open-in-app/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body,
      })
      expect((await post('not json')).status).toBe(400)
      expect((await post('7')).status).toBe(400)
      expect((await post('null')).status).toBe(400)
      expect((await post(JSON.stringify(['array'])) ).status).toBe(400)
      expect((await post(JSON.stringify({ app: 7, path: '/tmp' }))).status).toBe(400)
      expect((await post(JSON.stringify({ app: 'vscode', path: home }))).status).toBe(400)
      expect((await post(JSON.stringify({ app: 'nonesuch', path: home }))).status).toBe(400)
      expect((await post(JSON.stringify({ app: 'cursor', path: 'relative/dir' }))).status).toBe(400)
      expect((await post(JSON.stringify({ app: 'cursor', path: '' }))).status).toBe(400)
      expect((await post(JSON.stringify({ app: 'cursor', path: join(home, 'missing') }))).status).toBe(404)
      const oversize = await post(JSON.stringify({ app: 'cursor', path: '/'.padEnd(70_000, 'x') }))
      expect(oversize.status).toBe(413)
      expect(launches).toEqual([])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('reports a failed launcher as 502 and an empty catalog on a platform without entries', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-open-in-app-home-'))
    const workspace = join(home, 'workspace')
    await mkdir(workspace, { recursive: true })
    internals.catalog = {
      platform: 'darwin',
      applicationRoots: [join(home, 'Applications')],
      run: () => Promise.reject(new Error('down')),
      launch: () => Promise.reject(new Error('down')),
      resolveExecutable: pathTable(),
    }
    const base = await boot()
    try {
      // finder/terminal resolve (fixed entries) but their launch fails.
      const open = await fetch(`${base}/open-in-app/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app: 'finder', path: workspace }),
      })
      expect(open.status).toBe(502)
      // An unresolved entry stays rejected as unavailable.
      expect((await fetch(`${base}/open-in-app/icon/cursor`)).status).toBe(404)
    } finally {
      await rm(home, { recursive: true, force: true })
    }

    await context?.fiber.dispose()
    context = undefined
    internals.catalog = { platform: 'aix', resolveExecutable: pathTable() }
    const emptyBase = await boot()
    expect(await (await fetch(`${emptyBase}/open-in-app/apps`)).json()).toEqual({ apps: [] })
  })

  it('serves a Linux catalog resolved in-process and its desktop-entry SVG icon', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-open-in-app-home-'))
    const workspace = join(home, 'workspace')
    await mkdir(workspace, { recursive: true })
    const applications = join(home, '.local', 'share', 'applications')
    await mkdir(applications, { recursive: true })
    const svg = join(home, 'code.svg')
    await writeFile(svg, '<svg/>')
    await writeFile(join(applications, 'code.desktop'), `[Desktop Entry]\nExec=code\nIcon=${svg}\n`)
    const launches: string[][] = []
    const launch: OpenInAppLauncher = (command, args) => {
      launches.push([command, ...args])
      return Promise.resolve()
    }
    internals.catalog = {
      platform: 'linux',
      home,
      env: { XDG_DATA_DIRS: join(home, 'xdg-empty'), DISPLAY: ':0' },
      run: () => Promise.reject(new Error('fixture rejects')),
      launch,
      resolveExecutable: pathTable({ 'xdg-open': '/usr/bin/xdg-open', code: '/usr/bin/code' }),
    }
    const base = await boot()
    try {
      expect(await (await fetch(`${base}/open-in-app/apps`)).json())
        .toEqual({ apps: ['filemanager', 'vscode'] })
      // The icon follows the desktop entry; xdg-open declares none.
      const icon = await fetch(`${base}/open-in-app/icon/vscode`)
      expect(icon.status).toBe(200)
      expect(icon.headers.get('content-type')).toBe('image/svg+xml')
      expect(await icon.text()).toBe('<svg/>')
      expect((await fetch(`${base}/open-in-app/icon/filemanager`)).status).toBe(404)

      const open = await fetch(`${base}/open-in-app/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app: 'vscode', path: workspace }),
      })
      expect(open.status).toBe(200)
      expect(launches).toEqual([['/usr/bin/code', workspace]])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('answers 400 when the connection dies mid-body', async () => {
    internals.catalog = { platform: 'aix', resolveExecutable: pathTable() }
    const base = await boot()
    const port = Number(new URL(base).port)
    // A declared body the client never finishes: destroying the socket makes
    // the request stream error inside readBoundedBody.
    const status = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write([
          'POST /open-in-app/open HTTP/1.1',
          'host: 127.0.0.1',
          'content-type: application/json',
          'content-length: 100',
          '',
          '{"app":',
        ].join('\r\n'))
        setTimeout(() => { socket.destroy() }, 50)
      })
      let answer = ''
      socket.on('data', (chunk) => { answer += String(chunk) })
      socket.on('close', () => { resolve(answer) })
      socket.on('error', reject)
    })
    // The server sent its refusal before our destroy landed, or the exchange
    // simply died first — either way the handler must not crash the process.
    expect(status === '' || status.startsWith('HTTP/1.1 400')).toBe(true)
    expect((await fetch(`${base}/open-in-app/apps`)).status).toBe(200)
  })

  it('resolves PATH names through the composition subprocess capability when the seam does not override it', async () => {
    internals.catalog = {
      platform: 'linux',
      env: { XDG_DATA_DIRS: '/nonexistent-xdg' },
      home: '/nonexistent-home',
      run: () => Promise.reject(new Error('fixture rejects')),
    }
    const base = await boot()
    // The spec host's subprocess stub rejects every lookup, which the plugin
    // reads as not-on-PATH: the catalog resolves empty instead of failing.
    expect(await (await fetch(`${base}/open-in-app/apps`)).json()).toEqual({ apps: [] })
  })

  it('removes all its routes when the plugin row is disposed (HMR safety)', async () => {
    internals.catalog = { platform: 'aix', resolveExecutable: pathTable() }
    const base = await boot()
    expect((await fetch(`${base}/open-in-app/apps`)).status).toBe(200)
    const entry = [...(context as Context).loader.entries()]
      .find(candidate => candidate.options.name === '@eddym06/traceagent-host-open-in-app')
    await entry?.fiber?.dispose()
    // The webserver survives; the routes are gone (its 404 fallback answers).
    expect((await fetch(`${base}/open-in-app/apps`)).status).toBe(404)
    expect((await fetch(`${base}/open-in-app/icon/cursor`)).status).toBe(404)
    expect((await fetch(`${base}/open-in-app/open`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(`${base}/open-in-app/stat`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(`${base}/open-in-app/reveal`, { method: 'POST' })).status).toBe(404)
  })

  it('tells files, folders and missing paths apart, and refuses anything that is not an absolute path list', async () => {
    internals.catalog = { platform: 'aix', resolveExecutable: pathTable() }
    const base = await boot()
    const folder = join(root as string, 'docs')
    await mkdir(folder)
    const file = join(folder, 'cv.pdf')
    await writeFile(file, 'pdf')
    const post = async (body: unknown, type = 'application/json') => await fetch(`${base}/open-in-app/stat`, {
      method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body),
    })

    const answered = await post({ paths: [folder, file, join(folder, 'nope.txt')] })
    expect(answered.status).toBe(200)
    expect(await answered.json()).toEqual({ kinds: { [folder]: 'directory', [file]: 'file', [join(folder, 'nope.txt')]: null } })

    expect((await fetch(`${base}/open-in-app/stat`)).status).toBe(405)
    expect((await post({ paths: [] }, 'text/plain')).status).toBe(415)
    expect((await post('not json')).status).toBe(400)
    expect((await post([file])).status).toBe(400)
    expect((await post({ paths: ['relative/file.txt'] })).status).toBe(400)
    expect((await post({ paths: [file, 7] })).status).toBe(400)
    expect((await post({ paths: Array.from({ length: 65 }, () => file) })).status).toBe(400)
  })

  it('shows a file or folder in the file manager, and says why when it cannot', async () => {
    const shown: { path: string; kind: string; platform: string }[] = []
    internals.reveal = (target, platform) => {
      shown.push({ ...target, platform })
      return Promise.resolve()
    }
    internals.catalog = { platform: 'win32', resolveExecutable: pathTable() }
    const base = await boot()
    const folder = join(root as string, 'docs')
    await mkdir(folder)
    const file = join(folder, 'cv.pdf')
    await writeFile(file, 'pdf')
    const reveal = async (body: unknown) => await fetch(`${base}/open-in-app/reveal`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })

    expect((await reveal({ path: file })).status).toBe(200)
    expect((await reveal({ path: folder })).status).toBe(200)
    expect(shown).toEqual([
      { path: file, kind: 'file', platform: 'win32' },
      { path: folder, kind: 'directory', platform: 'win32' },
    ])
    expect((await reveal({ path: join(folder, 'gone.txt') })).status).toBe(404)
    expect((await reveal({ path: 'relative.txt' })).status).toBe(400)
    expect((await reveal({})).status).toBe(400)
    expect(shown).toHaveLength(2)

    internals.reveal = () => Promise.reject(new Error('no file manager'))
    expect((await reveal({ path: file })).status).toBe(502)
  })

  it('does not open a file manager on a host reached over ssh', async () => {
    internals.reveal = vi.fn(() => Promise.resolve())
    internals.catalog = { platform: 'linux', resolveExecutable: pathTable() }
    const base = await boot([{ source: 'process', values: { SSH_CONNECTION: '10.0.0.2 55000 10.0.0.9 22' } }])
    const response = await fetch(`${base}/open-in-app/reveal`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: root }),
    })
    expect(response.status).toBe(409)
    expect(internals.reveal).not.toHaveBeenCalled()
  })
})
