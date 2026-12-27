/**
 * Whom a subagent asks, in the assembled product with a scripted model: in Manual mode its question shows in the
 * conversation that started it and in its own; in Agent mode with Full access nobody is asked, and the lead agent
 * widens the access of a child it started with less.
 */
import { mkdir, readFile } from 'node:fs/promises'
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

const PROVIDER = 'subagent-approval-web-test'
/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_SUBAGENT_PICTURES
const COMMAND = 'echo hecho > prueba.txt'
const CHILD_LABEL = 'Crear la prueba'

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

/** A lead agent that delegates one command, and the child that runs it. */
class DelegatingModel extends LlmAdapter {
  override async * stream({ messages, tools }: GenerateOptions): AsyncIterable<StreamChunk> {
    const words = messages.map(({ content }) => content.flatMap(block =>
      block.type === 'text' ? [block.text] : block.type === 'tool-result' ? [JSON.stringify(block.content)] : []).join('\n'))
    // The product adds messages of its own, so each decision looks at which of these came last.
    const result = messages.findLastIndex(({ content }) => content.some(block => block.type === 'tool-result'))
    const newest = (pattern: RegExp): number => words.findLastIndex(value => pattern.test(value))
    const shell = tools?.map(tool => tool.name).find(name => ['bash', 'pwsh', 'powershell'].includes(name))
    const notice = newest(/Background subagent \S+/)
    if (shell === undefined) {
      yield * text('Prueba con un subagente')
    } else if (newest(/You are a delegated subagent/) >= 0) {
      const told = newest(/Crea prueba\.txt|repite el comando/)
      yield * result > told ? text('Informe del hijo.') : call(shell, { command: COMMAND, description: 'Crear prueba.txt' })
    } else if (notice > result) {
      const childId = /Background subagent (\S+)/.exec(words[notice] ?? '')?.[1]
      yield * newest(/solo lectura/) >= 0 && newest(/now has danger-full-access/) < 0
        ? call('agent_access', { agent_id: childId, access: 'danger-full-access', message: 'Ahora puedes, repite el comando.' })
        : text('Comprobado y listo.')
    } else if (result >= 0) {
      yield * text('El subagente está en ello.')
    } else {
      yield * call('subagent', {
        description: CHILD_LABEL, prompt: 'Crea prueba.txt con un comando.', ...newest(/solo lectura/) >= 0 ? { access: 'read-only' } : {},
      })
    }
  }
}

describe.skipIf(webSnapshotMode() === 'record')('web e2e: whom a subagent asks', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let project: string
  let tripwire: ReturnType<typeof watchConsole>
  const events: { session: string; child: boolean; event: SessionEvent }[] = []

  const picture = async (name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    await page.screenshot({ path: join(PICTURES, `${name}.png`) })
  }

  /** Start a conversation with Full access in one mode and open it. */
  const openConversation = async (id: string, preset: 'agent' | 'manual'): Promise<AgentHandle> => {
    const handle = await scaffold.ctx.agents.create({
      sessionId: SessionId(id),
      meta: { cwd: project, agentPreset: preset },
      agentOptions: { provider: PROVIDER, model: 'scripted' },
      setup: async (agentCtx) => { await scaffold.ctx.agentPresets.mount(agentCtx, preset) },
    })
    const { session } = handle.agent
    session.append('permission/preset', { preset: 'full-access' })
    session.append('sandbox/mode', { mode: 'danger-full-access' })
    session.append('approval/policy', { policy: 'ask' })
    session.append('session/title', { title: id, messageSeqs: [], source: { kind: 'user' } })
    const workspace = await scaffold.ctx.workspaceRegistry.resolveByPath(project)
    if (workspace === undefined) throw new Error('the project was not connected')
    await workspace.attachSession(handle.agent.id)
    await page.goto(`${scaffold.authenticatedUrl}#/s/${id}`, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    return handle
  }

  const say = (handle: AgentHandle, words: string): void => {
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: words }], source: { kind: 'user' } }))
  }
  const asked = (): string[] => events.filter(({ event }) => event.type === 'approval/asked').map(({ session }) => session)

  const children = (): string[] => [...new Set(events.filter(({ child }) => child).map(({ session }) => session))]

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], new DelegatingModel()), 'subagent approval scripted model')
    scaffold.ctx.on('session/event', (session, event) => { events.push({ session: String(session.id), child: session.header.origin === 'subagent', event }) }, { global: true })
    browser = await chromium.launch()
    const setup = await newEnglishPage(browser)
    await setup.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await setup.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(setup, scaffold.workspaceCwd)
    await setup.close()
    project = join(scaffold.workspaceCwd, 'workspace')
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

  it('shows the child\'s command and name in the conversation that started it, in Manual mode', async () => {
    onTestFailed(() => saveFailureShot(page, 'subagent-approval-manual'))
    const handle = await openConversation('manual-lead', 'manual')
    say(handle, 'Haz una prueba con un subagente')
    const panel = page.locator('[data-approval-key]')
    // Manual mode may first ask about the delegation itself.
    const own = panel.filter({ hasNotText: COMMAND }).getByRole('button', { name: 'Permitir' })
    const child = panel.filter({ hasText: COMMAND })
    await own.or(child).first().waitFor({ timeout: 30_000 })
    if (await child.count() === 0) await own.first().click()
    await child.waitFor({ timeout: 30_000 })
    expect(await child.getByText(/^Desde /).count()).toBe(1)
    await picture('1-chat-principal')
    const childId = asked().at(-1)
    expect(children()).toEqual([childId])
    expect(childId).not.toBe('manual-lead')

    // The child's own conversation shows the same question.
    await page.getByRole('button', { name: /1 subagente/ }).click()
    await page.getByText(CHILD_LABEL, { exact: true }).last().click()
    await expect.poll(
      async () => await child.count() === 1 && await child.getByText(/^Desde /).count() === 0,
      { timeout: 30_000 },
    ).toBe(true)
    expect(await page.getByText('No se pudo cargar el historial').count()).toBe(0)
    await picture('2-chat-del-subagente')
    await page.getByRole('treeitem', { name: /manual-lead/ }).click()
    await child.getByText(/^Desde /).waitFor({ timeout: 30_000 })
    await child.getByRole('button', { name: 'Permitir' }).click()
    await page.getByText('Comprobado y listo.').waitFor({ timeout: 30_000 })
    // PowerShell writes redirected text as UTF-16.
    expect((await readFile(join(project, 'prueba.txt'), 'utf8')).replaceAll('\0', '')).toContain('hecho')
    expect(await panel.count()).toBe(0)
    await picture('3-terminado')
  }, 180_000)

  it('asks nobody in Agent mode with Full access, and the lead widens what it had narrowed', async () => {
    onTestFailed(() => saveFailureShot(page, 'subagent-approval-agent'))
    const before = asked().length
    const handle = await openConversation('agent-lead', 'agent')
    say(handle, 'Prueba primero con solo lectura')
    await page.getByText('Comprobado y listo.').waitFor({ timeout: 60_000 })
    expect(asked()).toHaveLength(before)
    const childId = children().at(-1)
    if (childId === undefined) throw new Error('no subagent was started')
    const log = await readPersistedEvents(scaffold, SessionId(childId))
    expect(log.flatMap(event => event.type === 'sandbox/mode' ? [event.data.mode] : [])).toEqual(['read-only', 'danger-full-access'])
    await picture('4-modo-agente')
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
