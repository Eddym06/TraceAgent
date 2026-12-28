/**
 * Finishing work in the assembled product with a scripted model: a failed test does not count as done, a change of
 * several files is offered to a reviewer, the reviewer can only read until the lead agent lets it fix, and the lead
 * checks again after the reviewer's fix.
 */
import { access, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { AgentHandle } from '@eddym06/traceagent-agent'
import { createUserMessage, LlmAdapter, ToolCallId } from '@eddym06/traceagent-llm'
import type { GenerateOptions, StreamChunk } from '@eddym06/traceagent-llm'
import type {} from '@eddym06/traceagent-permission-presets'
import { SessionId } from '@eddym06/traceagent-session'
import type { SessionEvent } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-user-approval'
import { launchWebScaffold, readPersistedEvents, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, ES_BROWSER_LOCALE, newEnglishPage, saveFailureShot } from './support.ts'

const PROVIDER = 'subagent-review-web-test'
/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_SUBAGENT_PICTURES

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

type Step = (context: { shell: string; words: string }) => StreamChunk[]

const write = (file: string): Step => () => call('write', { file_path: file, content: 'module.exports = 1\n' })
const runTests: Step = ({ shell }) => call(shell, { command: 'npm test', description: 'Pasar las pruebas' })
const say = (value: string): Step => () => text(value)

/** Plays the lead agent and its reviewer, one step per request. */
class ReviewedModel extends LlmAdapter {
  /** Resolves when the lead agent waits, so the reviewer's reports always start a new lead turn. */
  leadIdle: () => Promise<void> = () => Promise.resolve()
  /** The lead's steps: its first test run fails until arreglo-1.js exists. */
  readonly lead: Step[] = [
    write('a.js'), write('b.js'), write('c.js'), runTests, say('Terminado, o eso creo.'),
    // The gate answers that a failed check is not done.
    write('arreglo-1.js'), runTests, say('Ahora sí pasa.'),
    // The gate offers a review.
    () => call('subagent_review', { description: 'Revisar el trabajo', prompt: 'Revisa a.js, b.js y c.js.' }), say('Lo están revisando.'),
    // The reviewer reported a defect; the lead lets it fix it.
    ({ words }) => call('agent_access', {
      agent_id: /Background subagent (\S+)/.exec(words)?.[1], access: 'danger-full-access', message: 'Es cierto, arréglalo.',
    }),
    say('Lo está arreglando.'), say('Lo arregló.'),
    // The gate asks the lead for its own check of the reviewer's change.
    runTests, say('Comprobado y listo.'),
  ]

  /** The reviewer's steps: its first write is refused. */
  readonly reviewer: Step[] = [write('arreglo-2.js'), say('Defecto: falta arreglo-2.js.'), write('arreglo-2.js'), say('Arreglado.')]

  override async * stream({ messages, tools }: GenerateOptions): AsyncIterable<StreamChunk> {
    const words = messages.flatMap(({ content }) => content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
    const shell = tools?.map(tool => tool.name).find(name => ['bash', 'pwsh'].includes(name))
    if (shell === undefined) {
      yield * text('Trabajo revisado')
      return
    }
    const child = words.includes('You are a delegated subagent')
    if (child) await this.leadIdle()
    const step = (child ? this.reviewer : this.lead).shift()
    yield * step === undefined ? text('Sin guion.') : step({ shell, words })
  }
}

describe.skipIf(webSnapshotMode() === 'record')('web e2e: finishing and reviewing work', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let project: string
  let tripwire: ReturnType<typeof watchConsole>
  const model = new ReviewedModel()
  const events: { session: string; child: boolean; event: SessionEvent }[] = []

  const picture = async (name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    await page.screenshot({ path: join(PICTURES, `${name}.png`) })
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], model), 'subagent review scripted model')
    scaffold.ctx.on('session/event', (session, event) => { events.push({ session: String(session.id), child: session.header.origin === 'subagent', event }) }, { global: true })
    browser = await chromium.launch()
    const setup = await newEnglishPage(browser)
    await setup.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await setup.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(setup, scaffold.workspaceCwd)
    await setup.close()
    project = join(scaffold.workspaceCwd, 'workspace')
    await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'prueba', scripts: { test: 'node check.js' } }))
    await writeFile(join(project, 'check.js'), 'process.exit(require("node:fs").existsSync("arreglo-1.js") ? 0 : 1)\n')
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ES_BROWSER_LOCALE })
    tripwire = watchConsole(page)
  }, 120_000)

  afterAll(async () => {
    try {
      await browser?.close()
    } finally {
      await scaffold?.close()
    }
  })

  it('sends failed and unreviewed work back, and lets the reviewer fix only with permission', async () => {
    onTestFailed(() => saveFailureShot(page, 'subagent-review'))
    const handle: AgentHandle = await scaffold.ctx.agents.create({
      sessionId: SessionId('review-lead'),
      meta: { cwd: project, agentPreset: 'agent' },
      agentOptions: { provider: PROVIDER, model: 'scripted' },
      setup: async (agentCtx) => { await scaffold.ctx.agentPresets.mount(agentCtx, 'agent') },
    })
    const { agent } = handle
    model.leadIdle = async () => { await expect.poll(() => agent.status, { timeout: 30_000 }).toBe('idle') }
    agent.session.append('permission/preset', { preset: 'full-access' })
    agent.session.append('sandbox/mode', { mode: 'danger-full-access' })
    agent.session.append('approval/policy', { policy: 'ask' })
    agent.session.append('session/title', { title: 'review-lead', messageSeqs: [], source: { kind: 'user' } })
    const workspace = await scaffold.ctx.workspaceRegistry.resolveByPath(project)
    if (workspace === undefined) throw new Error('the project was not connected')
    await workspace.attachSession(agent.id)
    await page.goto(`${scaffold.authenticatedUrl}#/s/review-lead`, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Haz el trabajo' }], source: { kind: 'user' } }))
    await page.getByText('Comprobado y listo.').waitFor({ timeout: 90_000 })
    await picture('5-trabajo-revisado')

    const gate = agent.session.snapshotEvents().flatMap(event =>
      event.type === 'user/message' && event.data.source.kind === 'plugin' && event.data.source.plugin === 'verify-before-finish'
        ? [(event.data.source as { summary?: string }).summary]
        : [])
    expect(gate).toEqual(['1 failed check', '4 unreviewed changes', '1 unverified change'])
    expect(model.lead).toHaveLength(0)
    expect(model.reviewer).toHaveLength(0)

    const children = [...new Set(events.filter(({ child }) => child).map(({ session }) => session))]
    expect(children).toHaveLength(1)
    const log = await readPersistedEvents(scaffold, SessionId(children[0] as string))
    expect(log.flatMap(event => event.type === 'sandbox/mode' ? [event.data.mode] : [])).toEqual(['read-only', 'danger-full-access'])
    expect(log.flatMap(event => event.type === 'tool/result' ? event.data.message.content.map(block => block.type === 'tool-result' && block.isError === true) : [])).toEqual([true, false])
    await access(join(project, 'arreglo-2.js'))
    expect(events.filter(({ event }) => event.type === 'approval/asked')).toEqual([])
    expect(tripwire.pageErrors).toEqual([])
  }, 180_000)
})
