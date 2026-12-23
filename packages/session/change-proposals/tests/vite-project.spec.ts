/**
 * The question the whole view rests on, asked of a real development server on the system the specs run on: two copies
 * of one Vite project that share their installed packages run at the same time, each shows its own version, and the
 * project they came from is untouched.
 */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@eddym06/traceagent-agent-loop-testkit'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import { SessionId } from '@eddym06/traceagent-session'
import type { CaptureRequest, PageCapture } from '@eddym06/traceagent-tool-browser/service'
import ChangeProposalService from '../src/index.ts'
import { mountShell } from './helpers/shell.ts'

const cleanups: (() => Promise<unknown>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const FILES: Record<string, string> = {
  'package.json': '{"name":"shop","private":true,"type":"module"}\n',
  'index.html': '<!doctype html><title>Shop</title><body><div id="app"></div><script type="module" src="/main.js"></script></body>\n',
  'main.js': 'import paint from \'paint\'\nimport \'./style.css\'\npaint(document.querySelector(\'#app\'), \'Buy now\')\n',
  'style.css': '#app { color: brown; }\n',
  // A CommonJS package, so Vite prepares its own copy of it under node_modules/.vite.
  'node_modules/paint/package.json': '{"name":"paint","version":"1.0.0","main":"index.js"}\n',
  'node_modules/paint/index.js': 'module.exports = (element, words) => { element.textContent = words }\n',
}

/** Every file below a folder with its text and time of change; links are named, not followed. */
async function contents(root: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    const name = relative(root, path).replaceAll('\\', '/')
    if (entry.isSymbolicLink()) found[name] = 'link'
    else if (entry.isFile()) found[name] = `${String((await stat(path)).mtimeMs)} ${await readFile(path, 'utf8')}`
  }
  return found
}

it('runs a Vite project twice at once from copies that share its packages', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-change-proposals-vite-')))
  cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  const [home, project] = [join(root, 'home'), join(root, 'project')]
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(project, path)), { recursive: true })
    await writeFile(join(project, path), text)
  }
  const vite = dirname(createRequire(createRequire(import.meta.url).resolve('vitest/package.json')).resolve('vite/package.json'))
  await symlink(vite, join(project, 'node_modules', 'vite'), process.platform === 'win32' ? 'junction' : 'dir')
  const untouched = await contents(project)

  const pages: Record<string, { style: string; packageCode: string }> = {}
  const browser = {
    // What a browser would load from the page, read as text.
    async capture(request: CaptureRequest): Promise<PageCapture> {
      const read = async (path: string): Promise<string> =>
        await (await fetch(new URL(path, request.url), { signal: request.signal, headers: { accept: '*/*' } })).text()
      const main = await read('/main.js')
      const prepared = /"(\/node_modules\/\.vite\/deps\/paint\.js[^"]*)"/.exec(main)?.[1]
      expect(prepared).toBeDefined()
      const [markup, style, packageCode] = await Promise.all([read('/'), read('/style.css?direct'), read(prepared as string)])
      pages[new URL(request.url).origin] = { style, packageCode }
      return {
        image: Buffer.from(style), mediaType: 'image/png', width: request.screen.width, height: 1_000,
        title: /<title>(.*)<\/title>/.exec(markup)?.[1] ?? '', url: request.url, text: markup, status: 200, errors: [],
      }
    },
    compare: (before: PageCapture, after: PageCapture) =>
      Promise.resolve(Buffer.from(before.image).equals(after.image) ? { changed: 0 } : { changed: 0.25, from: 0 }),
  }

  const ctx = new Context()
  cleanups.push(() => Promise.resolve(ctx.fiber.dispose()))
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem)
  await mountShell(ctx)
  ctx.provide('browser', { manager: browser } as never)
  await ctx.plugin(ChangeProposalService, { root: home, startTimeoutMs: 60_000 })
  const agent = await (await mountAgentLoopTestHarness(ctx)).create(SessionId('s1'), {}, { cwd: project })

  const outcome = await ctx.changeProposals.propose({
    agent, title: 'Green', summary: 'The words turn green.', realData: false, signal: new AbortController().signal,
    edits: [{ path: 'style.css', oldText: 'brown', newText: 'green' }],
    app: { directory: '.', page: '/', command: 'node node_modules/vite/bin/vite.js --port {port} --strictPort' },
  })

  expect(outcome.proposal.state).toBe('ready')
  expect(Object.values(pages).map(({ style }) => /brown|green/.exec(style)?.[0]).sort()).toEqual(['brown', 'green'])
  for (const { packageCode } of Object.values(pages)) expect(packageCode).toContain('textContent = words')
  expect(await contents(project)).toEqual(untouched)
  await expect(fetch(Object.keys(pages)[0] as string)).rejects.toThrow()

  expect(await ctx.changeProposals.apply(agent, 'p1')).toMatchObject({ state: 'applied' })
  expect(await readFile(join(project, 'style.css'), 'utf8')).toBe('#app { color: green; }\n')
}, 120_000)
