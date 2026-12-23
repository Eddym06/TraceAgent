import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { agentEvents } from '@eddym06/traceagent-agent'
import type { Agent } from '@eddym06/traceagent-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@eddym06/traceagent-agent-loop-testkit'
import { brandString } from '@eddym06/traceagent-brand'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { SessionId } from '@eddym06/traceagent-session'
import type { CaptureRequest, PageCapture } from '@eddym06/traceagent-tool-browser/service'
import ChangeProposalService from '../src/index.ts'
import type { Config, ProposalId, ProposalInfo, ProposalList, ProposalOutcome, ProposalRequest } from '../src/index.ts'
import { mountShell } from './helpers/shell.ts'

const cleanups: (() => Promise<unknown>)[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Answers with the folder it runs in, which its own copy changes and the project must not notice. */
const APP = `import { createServer } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
const port = Number(process.argv[2])
writeFileSync('written-by-the-app.txt', String(port))
createServer((_request, response) => response.end('<title>App</title>' + readFileSync('src/page.txt', 'utf8')))
  .listen(port, () => console.log('http://localhost:' + port))
`

/** A browser that reads pages without drawing them: the picture of a page is its markup. */
class FakeBrowser {
  readonly requests: CaptureRequest[] = []
  before: (request: CaptureRequest) => Promise<void> = () => Promise.resolve()
  status: number | undefined = undefined

  async capture(request: CaptureRequest): Promise<PageCapture> {
    this.requests.push(request)
    await this.before(request)
    request.signal.throwIfAborted()
    const response = await fetch(request.url, { signal: request.signal })
    const markup = await response.text()
    const status = this.status ?? response.status
    return {
      image: Buffer.from(markup),
      mediaType: 'image/png',
      width: request.screen.width,
      height: 1_000 + markup.length,
      title: /<title>(.*)<\/title>/.exec(markup)?.[1] ?? '',
      ...status === 0 ? {} : { status },
      url: request.url,
      text: markup.replaceAll(/<[^>]*>/g, ''),
      errors: ['same in both', ...markup.includes('broken') ? ['only after'] : []],
    }
  }

  compare(before: PageCapture, after: PageCapture): Promise<{ changed: number; from?: number }> {
    return Promise.resolve(Buffer.from(before.image).equals(after.image) ? { changed: 0 } : { changed: 0.25, from: 0.5 })
  }
}

interface Mounted {
  readonly ctx: Context
  readonly service: ChangeProposalService
  readonly browser: FakeBrowser
  /** Harness folder of the service. */
  readonly home: string
  /** Project folder. */
  readonly project: string
  readonly agent: Agent
  /** Unload the service and wait until it is gone. */
  unload(): Promise<unknown>
  list(): ProposalList
  /** States the session recorded for a proposal, in order. */
  states(id?: string): string[]
  propose(request?: Partial<ProposalRequest>): Promise<ProposalOutcome>
  read(path: string): Promise<string | undefined>
  /** Notices the agent finds in its next step. */
  notices(): string[]
}

interface MountOptions {
  readonly files?: Record<string, string>
  readonly config?: Config
  readonly policy?: string
  readonly prepare?: (home: string, project: string) => Promise<void>
}

const PAGE = { 'index.html': '<title>Shop</title>blue', 'src/page.txt': 'blue' }
const GREEN = [{ path: 'index.html', oldText: 'blue', newText: 'green' }]
const only = (page = '/') => ({ directory: '.', page })

async function mount({ files = PAGE, config = {}, policy, prepare }: MountOptions = {}): Promise<Mounted> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-change-proposals-')))
  cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  const [home, project] = [join(root, 'home'), join(root, 'project')]
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(project, path, '..'), { recursive: true })
    await writeFile(join(project, path), text)
  }
  await prepare?.(home, project)
  const ctx = new Context()
  cleanups.push(() => Promise.resolve(ctx.fiber.dispose()))
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem)
  await mountShell(ctx)
  const browser = new FakeBrowser()
  ctx.provide('browser', { manager: browser } as never)
  if (policy !== undefined) ctx.provide('sandboxPolicy', { resolve: () => ({ mode: policy, workspaceRoot: project }) } as never)
  const plugin = ctx.plugin(ChangeProposalService, { root: home, startTimeoutMs: 25_000, ...config })
  await plugin
  const loop = await mountAgentLoopTestHarness(ctx)
  const agent = await loop.create(SessionId('s1'), {}, { cwd: project })
  const service = ctx.changeProposals
  return {
    ctx, service, browser, home, project, agent,
    unload: () => Promise.resolve(plugin.dispose()),
    list: () => ctx.sessionProjections.stateOf(agent.session, 'changeProposals') as ProposalList,
    states: (id = 'p1') => agent.session.snapshotEvents().flatMap(event =>
      event.type === 'proposal/state' && event.data.proposal.id === id
        ? [`${event.data.proposal.state}${event.data.proposal.stage === undefined ? '' : `:${event.data.proposal.stage}`}`] : []),
    propose: request => service.propose({
      agent, title: ' Green ', summary: ' The page turns green. ', edits: GREEN, app: only(), realData: false,
      signal: new AbortController().signal, ...request,
    }),
    read: path => readFile(join(project, path), 'utf8').catch(() => undefined),
    notices: () => loop.claim(agent, 'next-step', 1).map(message =>
      message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('')),
  }
}

async function workFolders(m: Mounted): Promise<string[]> {
  return await readdir(join(m.home, 'work')).catch(() => [])
}

describe('proposing', () => {
  it('shows both versions of a page made of files, and leaves the project as it is', async () => {
    const m = await mount()
    const { proposal, page } = await m.propose({ app: only('/?tab=1#top') })
    expect(proposal).toEqual({
      id: 'p1', title: 'Green', summary: 'The page turns green.', state: 'ready', page: '/?tab=1#top', realData: false,
      files: [{ path: 'index.html', kind: 'modified' }],
      views: [
        { name: 'desktop', width: 1280, heights: { before: 1023, after: 1024 }, changed: 0.25, changedFrom: 512 },
        { name: 'mobile', width: 390, heights: { before: 1023, after: 1024 }, changed: 0.25, changedFrom: 512 },
      ],
    })
    expect(page).toEqual({ title: 'Shop', url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/\?tab=1#top$/) as string, text: 'Shopgreen', newErrors: [] })
    expect(m.ctx.sessionProjections.snapshot(m.agent.session, ['changeProposals']).values).toEqual({ changeProposals: [proposal] })
    expect(m.states()).toEqual(['preparing:copying', 'building:starting', 'building:capturing', 'ready'])
    expect(await m.read('index.html')).toBe(PAGE['index.html'])
    expect(await workFolders(m)).toEqual([])
    const [before, after] = await Promise.all((['before', 'after'] as const).map(side => m.service.capture(m.agent, 'p1', side, 'mobile')))
    expect([before, after].map(picture => Buffer.from(picture?.data ?? '', 'base64').toString())).toEqual(['<title>Shop</title>blue', '<title>Shop</title>green'])
    expect(await m.service.files(m.agent, 'p1')).toEqual([
      { path: 'index.html', kind: 'modified', before: '<title>Shop</title>blue', after: '<title>Shop</title>green' },
    ])
  })

  it('runs both versions of an app at the same time, each in its own folder', async () => {
    const m = await mount({ files: { ...PAGE, 'app.mjs': APP, '.env': 'KEY=1', '.next/cache': 'x', 'web/.env.local': 'KEY=2' } })
    const running = new Map<string, string>()
    m.browser.before = async ({ url }) => {
      running.set(new URL(url).port, url)
      await vi.waitFor(() => { expect(running.size).toBe(2) }, 10_000)
      for (const folder of await workFolders(m)) {
        const copies = await Promise.all(['before', 'after'].map(side => readdir(join(m.home, 'work', folder, side))))
        expect(copies.map(names => names.sort())).toEqual([
          ['app.mjs', 'index.html', 'src', 'web', 'written-by-the-app.txt'], ['app.mjs', 'src', 'web', 'written-by-the-app.txt'],
        ])
      }
    }
    const { page } = await m.propose({
      edits: [{ path: 'src/page.txt', content: 'broken green' }, { path: 'src/new/a.txt', content: 'new' }, { path: 'index.html', delete: true }],
      app: { command: 'node app.mjs {port}', directory: '.', page: '/' },
    })
    expect(page).toMatchObject({ text: 'Appbroken green', newErrors: ['only after'] })
    expect((await readdir(m.project)).sort()).toEqual(['.env', '.next', 'app.mjs', 'index.html', 'src', 'web'])
    for (const url of running.values()) await expect(fetch(url)).rejects.toThrow()
    expect(await workFolders(m)).toEqual([])
  })

  it('takes turns when the app insists on one port', async () => {
    const m = await mount({ files: { ...PAGE, 'app.mjs': APP } })
    const { freePort } = await import('../src/servers.ts')
    const { proposal } = await m.propose({
      edits: [{ path: 'src/page.txt', content: 'green' }],
      app: { command: `node app.mjs ${String(await freePort())}`, directory: '.', page: '/' },
    })
    expect(proposal.views.map(view => view.changed)).toEqual([0.25, 0.25])
    expect(new Set(m.browser.requests.map(({ url }) => url)).size).toBe(1)
  })

  it('copies the private settings only when they were allowed', async () => {
    const files = { ...PAGE, 'app.mjs': APP, '.env': 'KEY=1' }
    const m = await mount({ files, policy: 'read-only' })
    m.browser.before = async () => {
      const [folder] = await workFolders(m)
      expect(await readFile(join(m.home, 'work', folder as string, 'after', '.env'), 'utf8')).toBe('KEY=1')
    }
    const start = vi.spyOn(m.ctx.shell, 'start')
    const { proposal } = await m.propose({ realData: true, edits: [{ path: 'src/page.txt', content: 'green' }], app: { command: 'node app.mjs {port}', directory: '.', page: '/' } })
    expect(proposal.realData).toBe(true)
    // A read-only agent's app may still write, and only into its copy.
    expect(start.mock.calls.map(([request]) => request.sandboxPolicy)).toEqual(['before', 'after'].map(side => ({
      mode: 'workspace-write', workspaceRoot: expect.stringMatching(new RegExp(`${side}$`)) as string,
    })))
  })

  it('keeps the confinement of the agent for the app', async () => {
    const m = await mount({ files: { ...PAGE, 'app.mjs': APP }, policy: 'danger-full-access' })
    const start = vi.spyOn(m.ctx.shell, 'start')
    await m.propose({ edits: [{ path: 'src/page.txt', content: 'green' }], app: { command: 'node app.mjs {port}', directory: '.', page: '/' } })
    expect(start.mock.calls.map(([request]) => request.sandboxPolicy?.mode)).toEqual(['danger-full-access', 'danger-full-access'])
  })

  it('adjusts a proposal without losing the first version', async () => {
    const m = await mount()
    await m.propose()
    const { proposal } = await m.propose({ basedOn: 'p1', title: 'Red', edits: [{ path: 'index.html', oldText: 'green', newText: 'red' }] })
    expect(proposal).toMatchObject({ id: 'p2', basedOn: 'p1', state: 'ready' })
    expect(m.list().map(({ id, state }) => [id, state])).toEqual([['p1', 'ready'], ['p2', 'ready']])
    expect((await m.service.files(m.agent, 'p2'))[0]).toMatchObject({ before: '<title>Shop</title>blue', after: '<title>Shop</title>red' })
  })

  it('says when nothing can be seen to change', async () => {
    const m = await mount()
    const { proposal } = await m.propose({ edits: [{ path: 'src/page.txt', content: 'green' }] })
    expect(proposal.views[0]).toEqual({ name: 'desktop', width: 1280, heights: { before: 1023, after: 1023 }, changed: 0 })
  })

  it.each<[string, Partial<ProposalRequest>, string]>([
    ['a page of another site', { app: only('https://example.com/') }, 'is not a page of the app'],
    ['a page of another host', { app: only('//example.com/') }, 'is not a page of the app'],
    ['an address that is none', { app: only('//[') }, 'is not a page of the app'],
    ['a folder outside the project', { app: { directory: '..', page: '/' } }, 'outside the project'],
    ['an unknown starting point', { basedOn: 'p9' }, 'p9 is not an open proposal'],
    ['no title', { title: ' ' }, 'needs a title and a summary'],
    ['no summary', { summary: '' }, 'needs a title and a summary'],
  ])('refuses %s without recording anything', async (_case, request, message) => {
    const m = await mount()
    await expect(m.propose(request)).rejects.toThrow(message)
    expect(m.list()).toEqual([])
    await expect(m.propose({ app: only(' ') })).resolves.toMatchObject({ proposal: { page: '/' } })
  })

  it('refuses files it cannot show honestly', async () => {
    const m = await mount({
      prepare: async (_home, project) => {
        await writeFile(join(project, 'logo.png'), Buffer.from([0x89, 0xff, 0xfe]))
        await mkdir(join(project, '..', 'shared'))
        await writeFile(join(project, '..', 'shared', 'a.txt'), 'shared')
        await symlink(join(project, '..', 'shared'), join(project, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
      },
    })
    await expect(m.propose({ edits: [{ path: 'logo.png', content: 'x' }] })).rejects.toThrow('logo.png is not a text file')
    await expect(m.propose({ edits: [{ path: 'linked/a.txt', content: 'x' }] })).rejects.toThrow('goes through a link')
  })

  it('starts an adjustment only from what the project still is', async () => {
    const m = await mount()
    await m.propose()
    await writeFile(join(m.project, 'index.html'), 'rewritten')
    await expect(m.propose({ basedOn: 'p1' })).rejects.toThrow('index.html changed since p1 was made')
    await m.service.discard(m.agent, 'p1')
    await expect(m.propose({ basedOn: 'p1' })).rejects.toThrow('p1 is not an open proposal')
  })

  it('does not copy a project that holds its own copies', async () => {
    const m = await mount({ config: { root: undefined as never } })
    vi.stubEnv('TA_HOME', m.project)
    const inner = await mountInside(m.project)
    await expect(inner.propose()).rejects.toThrow('holds TraceAgent\'s own data')
  })

  it('shows one proposal at a time, and only for the lead agent', async () => {
    const m = await mount()
    const first = m.propose()
    await expect(m.propose()).rejects.toThrow('still being prepared')
    await first
    vi.spyOn(m.ctx.agents, 'roots').mockReturnValue([])
    await expect(m.propose()).rejects.toThrow('only the lead agent')
  })
})

/** A service whose own folder lies in the project it is asked to copy. */
async function mountInside(project: string): Promise<Pick<Mounted, 'propose'>> {
  const m = await mount({ config: { root: join(project, 'data') } })
  const agent = await m.ctx.agentLoop.create(SessionId('inside'), {}, { cwd: project })
  return { propose: () => m.propose({ agent }) }
}

describe('a comparison that fails', () => {
  it('says which version did not start, without stored values, and changes nothing', async () => {
    const m = await mount({ files: { ...PAGE, 'app.mjs': APP } })
    vi.spyOn(m.ctx.sessions, 'filteredText').mockImplementation(text => text.replaceAll('hunter2', '[hidden]'))
    const work = m.propose({
      edits: [{ path: 'app.mjs', content: 'throw new Error("hunter2")' }],
      app: { command: 'node app.mjs {port}', directory: '.', page: '/' },
    })
    await expect(work).rejects.toThrow(
      /^The app with your edits did not start in its copy: `node app\.mjs \d+` ended with code 1:[^]*\[hidden\]/,
    )
    expect(m.list()[0]).toMatchObject({ state: 'failed', failure: { code: 'start', side: 'after', detail: expect.stringContaining('[hidden]') as string } })
    expect(m.list()[0]).not.toHaveProperty('stage')
    expect(await m.read('app.mjs')).toBe(APP)
    expect(await workFolders(m)).toEqual([])
    expect((await m.service.files(m.agent, 'p1'))[0]).toMatchObject({ path: 'app.mjs', before: APP })
    await expect(m.service.apply(m.agent, 'p1')).rejects.toMatchObject({ code: 'change-proposal/wrong-state' })
    await expect(m.service.capture(m.agent, 'p1', 'after', 'desktop')).rejects.toMatchObject({ code: 'change-proposal/not-found' })
  })

  it('says when the project as it is does not start', async () => {
    const m = await mount()
    await expect(m.propose({ app: { command: 'node missing.mjs', directory: '.', page: '/' } }))
      .rejects.toThrow('The app of the project as it is did not start')
  })

  it('names the failure of the second version when they take turns', async () => {
    const m = await mount({ files: { ...PAGE, 'app.mjs': APP } })
    const { freePort } = await import('../src/servers.ts')
    const port = String(await freePort())
    m.browser.before = async () => {
      // Another program takes the port as soon as the first version leaves it.
      const [folder] = await workFolders(m)
      await rm(join(m.home, 'work', folder as string, 'after', 'app.mjs'))
    }
    await expect(m.propose({ edits: [{ path: 'src/page.txt', content: 'green' }], app: { command: `node app.mjs ${port}`, directory: '.', page: '/' } }))
      .rejects.toThrow('The app with your edits did not start')
  })

  it('reports a page that answers with an error', async () => {
    const m = await mount({ files: { ...PAGE, 'app.mjs': APP } })
    m.browser.status = 500
    await expect(m.propose({ edits: [{ path: 'src/page.txt', content: 'green' }], app: { command: 'node app.mjs {port}', directory: '.', page: '/pricing' } }))
      .rejects.toThrow(/could not be shown: \/pricing answered with error 500\nhttp:\/\/localhost:\d+$/)
    expect(m.list()[0]?.failure?.code).toBe('capture')
  })

  it('reports a page that cannot be captured, and accepts a page without a status', async () => {
    const m = await mount()
    m.browser.before = () => Promise.reject(new Error('the page crashed'))
    await expect(m.propose()).rejects.toThrow('/ could not be captured: the page crashed')
    m.browser.before = () => Promise.resolve()
    m.browser.status = 0
    await expect(m.propose()).resolves.toMatchObject({ proposal: { id: 'p2', state: 'ready' } })
  })

  it('reports a project that cannot be copied', async () => {
    const m = await mount({ config: { maxCopyBytes: 25 } })
    await expect(m.propose()).rejects.toThrow('The project could not be copied')
    expect(m.list()[0]?.failure).toMatchObject({ code: 'copy' })
  })

  it('reports whatever else goes wrong', async () => {
    const m = await mount()
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a page script can throw anything
    vi.spyOn(m.browser, 'compare').mockImplementation(() => Promise.reject('no canvas'))
    await expect(m.propose()).rejects.toThrow('The project could not be copied: no canvas')
  })

  it('stops with the turn of the agent', async () => {
    const m = await mount()
    const turn = new AbortController()
    m.browser.before = () => { turn.abort(new Error('turn over')); return Promise.resolve() }
    await expect(m.propose({ signal: turn.signal })).rejects.toThrow('turn over')
    expect(m.list()[0]).toMatchObject({ state: 'failed', failure: { code: 'interrupted' } })
    expect(await workFolders(m)).toEqual([])
  })

  it('stops with the session, and with the plugin', async () => {
    const m = await mount()
    m.browser.before = () => { agentEvents(m.ctx, m.agent).emit('agent/disposed', { agent: m.agent }); return Promise.resolve() }
    await expect(m.propose()).rejects.toThrow('was interrupted')
    m.browser.before = () => { void m.unload(); return Promise.resolve() }
    await expect(m.propose()).rejects.toThrow('was interrupted')
    await vi.waitFor(async () => { expect(await workFolders(m)).toEqual([]) })
  })

  it('stops when the user calls it off, and the agent learns why', async () => {
    const m = await mount()
    m.browser.before = async () => { expect(await m.service.discard(m.agent, 'p1')).toMatchObject({ state: 'discarded' }) }
    await expect(m.propose()).rejects.toThrow('the user called this proposal off')
    expect(m.states().at(-1)).toBe('discarded')
    expect(m.notices()).toEqual([])
  })
})

describe('deciding', () => {
  it('writes exactly what was compared once the user applies it, and takes it back', async () => {
    const m = await mount({ files: { ...PAGE, 'old.txt': 'old' } })
    await m.propose({ edits: [...GREEN, { path: 'src/new.txt', content: 'new' }, { path: 'old.txt', delete: true }] })
    expect(await m.service.apply(m.agent, 'p1')).toMatchObject({ state: 'applied' })
    expect(await Promise.all(['index.html', 'src/new.txt', 'old.txt'].map(path => m.read(path)))).toEqual(['<title>Shop</title>green', 'new', undefined])
    expect(m.states().slice(-2)).toEqual(['applying', 'applied'])
    const notice = /^The user applied proposal p1 \("Green"\)\..*index\.html, old\.txt, src\/new\.txt\. Do not make them again\.$/
    expect(m.notices()).toEqual([expect.stringMatching(notice)])
    await expect(m.service.apply(m.agent, 'p1')).rejects.toMatchObject({ code: 'change-proposal/wrong-state', details: { id: 'p1', state: 'applied' } })

    expect(await m.service.undo(m.agent, 'p1')).toMatchObject({ state: 'undone' })
    expect(await Promise.all(['index.html', 'src/new.txt', 'old.txt'].map(path => m.read(path)))).toEqual(['<title>Shop</title>blue', undefined, 'old'])
    expect(m.notices()).toEqual([expect.stringContaining('The user took proposal p1')])
    expect(await m.service.apply(m.agent, 'p1')).toMatchObject({ state: 'applied' })
  })

  it('does not write over a file that changed since, not even away from the edit', async () => {
    const m = await mount({ files: { ...PAGE, 'index.html': 'blue\n\n\n\nfooter' } })
    await m.propose()
    await writeFile(join(m.project, 'index.html'), 'blue\n\n\n\nnew footer')
    expect(await m.service.apply(m.agent, 'p1')).toMatchObject({ state: 'stale', changedFiles: ['index.html'] })
    expect(await m.read('index.html')).toBe('blue\n\n\n\nnew footer')
    expect(m.notices()).toEqual([expect.stringContaining('could not be applied because the project changed after the comparison: index.html.')])
    expect(await m.service.discard(m.agent, 'p1')).toMatchObject({ state: 'discarded' })
    expect(m.notices()).toEqual([])
  })

  it('keeps an applied proposal when somebody worked on its files', async () => {
    const m = await mount()
    await m.propose()
    await m.service.apply(m.agent, 'p1')
    m.notices()
    await writeFile(join(m.project, 'index.html'), 'worked on')
    expect(await m.service.undo(m.agent, 'p1')).toMatchObject({ state: 'applied', changedFiles: ['index.html'] })
    expect(await m.read('index.html')).toBe('worked on')
    expect(m.notices()).toEqual([])
  })

  it('writes a proposal once however often the button is pressed', async () => {
    const m = await mount()
    await m.propose()
    const results = await Promise.allSettled([m.service.apply(m.agent, 'p1'), m.service.apply(m.agent, 'p1')])
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(m.states().filter(state => state === 'applying')).toHaveLength(1)
  })

  it('puts everything back when a file cannot be written', async () => {
    const m = await mount()
    await m.propose({ edits: [...GREEN, { path: 'src/new.txt', content: 'new' }, { path: 'src/page.txt', content: 'green' }] })
    const write = m.ctx.fs.writeBytes.bind(m.ctx.fs)
    const failing = vi.spyOn(m.ctx.fs, 'writeBytes').mockImplementation(async (target, ...rest) => {
      if (target.displayPath.endsWith('page.txt')) throw new Error('disk full')
      return await write(target, ...rest)
    })
    expect(await m.service.apply(m.agent, 'p1')).toMatchObject({ state: 'conflict', failure: { code: 'write', detail: 'disk full' } })
    expect(await Promise.all(['index.html', 'src/page.txt', 'src/new.txt'].map(path => m.read(path)))).toEqual([...Object.values(PAGE), undefined])

    // The way back can fail as well, and then the user must know which files to look at.
    let writes = 0
    failing.mockImplementation(async (target, ...rest) => {
      writes += 1
      if (writes > 1) throw new Error('disk full')
      return await write(target, ...rest)
    })
    expect((await m.service.apply(m.agent, 'p1')).failure?.detail).toBe('disk full\nThese files could not be put back: index.html')

    failing.mockRestore()
    const applied = await m.service.apply(m.agent, 'p1')
    expect(applied).toMatchObject({ state: 'applied' })
    expect(applied).not.toHaveProperty('failure')
    vi.spyOn(m.ctx.fs, 'writeBytes').mockRejectedValue(new Error('disk full'))
    expect(await m.service.undo(m.agent, 'p1')).toMatchObject({ state: 'applied', failure: { code: 'write' } })
  })

  it('turns down the other versions of a change that was applied, and nothing else', async () => {
    const m = await mount()
    await m.propose()
    await m.propose({ basedOn: 'p1', title: 'Red', edits: [{ path: 'index.html', oldText: 'green', newText: 'red' }] })
    await m.propose({ title: 'Other', edits: [{ path: 'src/page.txt', content: 'other' }] })
    await m.service.apply(m.agent, 'p2')
    expect(m.list().map(({ id, state }) => [id, state])).toEqual([['p1', 'discarded'], ['p2', 'applied'], ['p3', 'ready']])
    await expect(m.service.capture(m.agent, 'p1', 'before', 'desktop')).rejects.toMatchObject({ code: 'change-proposal/not-found' })
  })

  it('forgets a proposal the user turns down', async () => {
    const m = await mount()
    await m.propose({ title: 'Many', edits: Array.from({ length: 10 }, (_, index) => ({ path: `f${String(index)}`, content: 'x' })) })
    expect(await m.service.discard(m.agent, 'p1')).toMatchObject({ state: 'discarded' })
    expect(m.notices()).toEqual([expect.stringContaining('The user turned down proposal p1 ("Many").')])
    await expect(m.service.apply(m.agent, 'p1')).rejects.toMatchObject({ code: 'change-proposal/wrong-state' })
    await expect(m.service.discard(m.agent, 'p7')).rejects.toMatchObject({ code: 'change-proposal/not-found' })
    await m.propose({ title: 'Many', edits: Array.from({ length: 10 }, (_, index) => ({ path: `f${String(index)}`, content: 'x' })) })
    await m.service.apply(m.agent, 'p2')
    expect(m.notices()[0]).toContain('f0, f1, f2, f3, f4, f5, f6, f7 and 2 more')
  })

  it('writes for the user in a session whose agent may only read', async () => {
    const m = await mount({ policy: 'read-only' })
    await m.propose()
    const write = vi.spyOn(m.ctx.fs, 'writeBytes')
    await m.service.apply(m.agent, 'p1')
    expect(write.mock.calls[0]?.[4]).toMatchObject({ mode: 'workspace-write', workspaceRoot: m.project })
  })
})

describe('what outlives a session', () => {
  it('ends what a closed app left unfinished', async () => {
    const m = await mount()
    const { proposal } = await m.propose()
    const put = (id: string, state: ProposalInfo['state']): void => {
      m.agent.session.append('proposal/state', { proposal: { ...proposal, id: brandString<ProposalId>(id), state, stage: 'starting' } }, { ignorable: true })
    }
    for (const [index, state] of (['preparing', 'building', 'applying', 'ready', 'undone', 'applied'] as const).entries()) put(`p${String(index + 2)}`, state)
    agentEvents(m.ctx, m.agent).emit('agent/created', { agent: m.agent })
    await vi.waitFor(() => { expect(m.list()[5]?.state).toBe('failed') })
    expect(m.list().map(({ state, failure }) => [state, failure?.code])).toEqual([
      ['ready', undefined], ['failed', 'interrupted'], ['failed', 'interrupted'], ['conflict', 'interrupted'],
      // These two are in the log and not on this disk, as in a copied session.
      ['failed', 'interrupted'], ['failed', 'interrupted'], ['applied', undefined],
    ])
  })

  it('removes the copies of processes that are gone, and only those', async () => {
    const kill = process.kill.bind(process)
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      // Somebody else's process: it is there, and this user may not signal it.
      if (pid === 1) throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
      return kill(pid, signal)
    })
    const m = await mount({
      prepare: async (home) => {
        for (const name of ['999999999-a', `${String(process.pid)}-b`, '1-c', 'unknown']) await mkdir(join(home, 'work', name), { recursive: true })
      },
    })
    await vi.waitFor(async () => { expect((await workFolders(m)).sort()).toEqual(['1-c', `${String(process.pid)}-b`].sort()) })
  })

  it('starts with a folder it cannot tidy up', async () => {
    const m = await mount({
      prepare: async (home) => {
        await mkdir(join(home, 'sessions'), { recursive: true })
        await writeFile(join(home, 'sessions', 'stray-file'), '')
      },
    })
    await expect(m.propose()).resolves.toMatchObject({ proposal: { state: 'ready' } })
  })

  it('keeps a bounded number of decided proposals', async () => {
    const m = await mount({ config: { keepDecided: 1 } })
    for (const color of ['green', 'red', 'white']) {
      await m.propose({ edits: [{ path: 'src/page.txt', content: color }] })
      await m.service.apply(m.agent, m.list().at(-1)?.id as string)
    }
    await m.propose()
    await expect(m.service.files(m.agent, 'p2')).rejects.toMatchObject({ code: 'change-proposal/not-found' })
    await expect(m.service.files(m.agent, 'p3')).resolves.toHaveLength(1)
    await expect(m.service.undo(m.agent, 'p1')).rejects.toMatchObject({ code: 'change-proposal/not-found' })
  })

  it('uses the harness home unless told otherwise', async () => {
    const m = await mount()
    vi.stubEnv('TA_HOME', join(m.home, 'harness'))
    const other = new Context()
    cleanups.push(() => Promise.resolve(other.fiber.dispose()))
    await mountAgentLoopTestDependencies(other)
    await other.plugin(LocalFileSystem)
    await mountShell(other)
    other.provide('browser', { manager: m.browser } as never)
    await other.plugin(ChangeProposalService)
    const agent = await (await mountAgentLoopTestHarness(other)).create(SessionId('s2'), {}, { cwd: m.project })
    await other.changeProposals.propose({ agent, title: 'a', summary: 'b', edits: GREEN, app: only(), realData: false, signal: new AbortController().signal })
    expect(await readdir(join(m.home, 'harness', 'proposals'))).toContain('sessions')
  })
})
