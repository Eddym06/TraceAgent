/**
 * Browsing through a subagent in the assembled product with a scripted model: the child drives its own browser while
 * the lead has another one, the lead's chat says so and enters the child's, each chat shows its own browser, and a
 * read-only child may send a form of the project's page but not change its files.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { createUserMessage, LlmAdapter, ToolCallId } from '@eddym06/traceagent-llm'
import type { GenerateOptions, StreamChunk } from '@eddym06/traceagent-llm'
import type {} from '@eddym06/traceagent-permission-presets'
import { SessionId } from '@eddym06/traceagent-session'
import type { SessionEvent } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-tool-browser/service'
import type {} from '@eddym06/traceagent-user-approval'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, ES_BROWSER_LOCALE, newEnglishPage, saveFailureShot } from './support.ts'

const PROVIDER = 'subagent-browser-web-test'
/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_SUBAGENT_PICTURES

const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><link rel="icon" href="data:,"><h1>${title}</h1>${body}`

function call(name: string, args: object): StreamChunk[] {
  const id = ToolCallId(`${name}-${String(Math.random()).slice(2)}`)
  const json = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: json },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: json } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

function text(value: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: value } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

type Step = (words: string) => StreamChunk[] | Promise<StreamChunk[]>

/** Plays the lead agent and its browser subagent, one step per request. */
class BrowsingModel extends LlmAdapter {
  site = ''
  /** Lets the child's last step go, so the test can look at both chats while it works. */
  finishChild: () => void = () => {}
  private readonly watched = new Promise<void>((resolve) => { this.finishChild = resolve })
  readonly lead: Step[] = [
    () => call('browser_navigate', { url: `${this.site}/lead` }),
    () => call('subagent_browser', { description: 'Probar el formulario', prompt: `Abre ${this.site}/child y envía el formulario.` }),
    () => text('Lo está probando.'),
    () => text('El formulario funciona.'),
  ]

  readonly child: Step[] = [
    () => call('browser_navigate', { url: `${this.site}/child` }),
    words => call('browser_click', { id: Number(/\[(\d+)\] button "Enviar"/.exec(words)?.[1]) }),
    () => call('write', { file_path: 'arreglo.txt', content: 'x' }),
    async () => { await this.watched; return text('Funciona: responde Recibido.') },
  ]

  override async * stream({ messages, tools }: GenerateOptions): AsyncIterable<StreamChunk> {
    const words = JSON.stringify(messages).replaceAll('\\"', '"')
    if (tools === undefined || tools.length === 0) {
      yield * text('Prueba en el navegador')
      return
    }
    const step = (words.includes('You are a delegated subagent') ? this.child : this.lead).shift()
    yield * step === undefined ? text('Sin guion.') : await step(words)
  }
}

describe.skipIf(webSnapshotMode() === 'record')('web e2e: browsing through a subagent', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let app: Page
  let project: string
  let site: Server
  let tripwire: ReturnType<typeof watchConsole>
  const model = new BrowsingModel()
  const events: { session: string; child: boolean; event: SessionEvent }[] = []

  const picture = async (name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    await app.screenshot({ path: join(PICTURES, `${name}.png`) })
  }

  /** The heading the open Browser panel mirrors, or undefined while there is none. */
  const shown = async (): Promise<string | undefined> => {
    for (const frame of app.frames()) {
      if (!frame.url().includes('/_ta/browser/s/')) continue
      const heading = await frame.evaluate(() => document.querySelector<HTMLIFrameElement>('.replayer-wrapper iframe')
        ?.contentDocument?.querySelector('h1')?.textContent).catch(() => undefined)
      if (heading != null) return heading
    }
    return undefined
  }

  beforeAll(async () => {
    site = createServer((req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      const path = req.url?.split('?')[0]
      res.end(path === '/lead' ? page('Página del principal', '')
        : path === '/sent' ? page('Recibido', '')
          : page('Página del hijo', '<form action="/sent"><button>Enviar</button></form>'))
    })
    await new Promise<void>((resolve) => { site.listen(0, '127.0.0.1', resolve) })
    model.site = `http://127.0.0.1:${String((site.address() as AddressInfo).port)}`
    scaffold = await launchWebScaffold()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], model), 'subagent browser scripted model')
    scaffold.ctx.on('session/event', (session, event) => { events.push({ session: String(session.id), child: session.header.origin === 'subagent', event }) }, { global: true })
    browser = await chromium.launch()
    const setup = await newEnglishPage(browser)
    await setup.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await setup.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(setup, scaffold.workspaceCwd)
    await setup.close()
    project = join(scaffold.workspaceCwd, 'workspace')
    await writeFile(join(project, 'README.md'), 'prueba\n')
    app = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ES_BROWSER_LOCALE })
    tripwire = watchConsole(app)
  }, 120_000)

  afterAll(async () => {
    // A failed test leaves the child waiting, and the app cannot close around it.
    model.finishChild()
    try {
      await browser?.close()
    } finally {
      await scaffold?.close()
      site?.closeAllConnections()
      site?.close()
    }
  })

  it('shows each chat its own browser, and lets a read-only child browse but not write', async () => {
    onTestFailed(async () => {
      console.log(JSON.stringify(events.map(({ child, event }) => event.type === 'tool/result' || event.type === 'user/message' ? [child, event] : [child, event.type])).slice(-6000))
      await saveFailureShot(app, 'subagent-browser')
    })
    const { agent } = await scaffold.ctx.agents.create({
      sessionId: SessionId('browser-lead'),
      meta: { cwd: project, agentPreset: 'agent' },
      agentOptions: { provider: PROVIDER, model: 'scripted' },
      setup: async (agentCtx) => { await scaffold.ctx.agentPresets.mount(agentCtx, 'agent') },
    })
    agent.session.append('permission/preset', { preset: 'full-access' })
    agent.session.append('sandbox/mode', { mode: 'danger-full-access' })
    agent.session.append('approval/policy', { policy: 'ask' })
    agent.session.append('session/title', { title: 'browser-lead', messageSeqs: [], source: { kind: 'user' } })
    const workspace = await scaffold.ctx.workspaceRegistry.resolveByPath(project)
    if (workspace === undefined) throw new Error('the project was not connected')
    await workspace.attachSession(agent.id)
    await app.goto(`${scaffold.authenticatedUrl}#/s/browser-lead`, { waitUntil: 'load' })
    await app.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Prueba el formulario' }], source: { kind: 'user' } }))

    const notice = app.locator('[data-subagent-browser]')
    await notice.waitFor({ timeout: 60_000 })
    expect(await notice.textContent()).toBe('Subagente navegando')
    await expect.poll(() => model.child.length, { timeout: 30_000 }).toBe(0)
    await expect.poll(shown, { timeout: 30_000 }).toBe('Página del principal')
    await picture('6-principal-con-aviso')

    await notice.click()
    await expect.poll(shown, { timeout: 30_000 }).toBe('Recibido')
    expect(await notice.count()).toBe(0)
    await picture('7-chat-del-subagente-con-su-navegador')

    // Opening the panel folded the list of chats, so the way back is the title above the subagent's.
    await app.getByRole('button', { name: 'browser-lead', exact: true }).click()
    await expect.poll(shown, { timeout: 30_000 }).toBe('Página del principal')
    await picture('8-de-vuelta-en-el-principal')

    model.finishChild()
    await app.getByText('El formulario funciona.').waitFor({ timeout: 60_000 })
    await expect.poll(() => notice.count()).toBe(0)

    const results = events.flatMap(({ child, event }) => child && event.type === 'tool/result'
      ? event.data.message.content.flatMap(block => block.type === 'tool-result' ? [block.isError === true] : [])
      : [])
    expect(results).toEqual([false, false, true])
    expect(events.filter(({ event }) => event.type === 'approval/asked')).toEqual([])
    // The child's browser waits a moment for a follow-up from the lead.
    expect([...scaffold.ctx.browser.manager.sessions.keys()]).toHaveLength(2)
    expect(tripwire.pageErrors).toEqual([])
  }, 180_000)
})
