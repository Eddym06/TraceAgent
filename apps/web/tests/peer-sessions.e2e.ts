/**
 * Finding and reading other sessions in the assembled product with a scripted model: a conversation of the same
 * project is read at once, one of another project after the user allows it, and tool outputs never travel.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { AgentHandle } from '@eddym06/traceagent-agent'
import { createUserMessage, LlmAdapter, ToolCallId } from '@eddym06/traceagent-llm'
import type { GenerateOptions, StreamChunk } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import type { SessionEvent } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-user-approval'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, ES_BROWSER_LOCALE, newEnglishPage, saveFailureShot } from './support.ts'

const PROVIDER = 'peer-sessions-web-test'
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

/** Plays every agent from the script of its session. */
class ScriptedModel extends LlmAdapter {
  readonly scripts: Record<string, StreamChunk[][]> = {}
  readonly prompts: string[] = []
  override async * stream({ messages, tools }: GenerateOptions): AsyncIterable<StreamChunk> {
    if (tools === undefined || tools.length === 0) {
      yield * text('Otras sesiones')
      return
    }
    const words = JSON.stringify(messages)
    this.prompts.push(words)
    // The reader's messages quote the other sessions, so the newest script that matches is its own.
    const script = Object.keys(this.scripts).findLast(key => words.includes(key))
    yield * (script === undefined ? undefined : this.scripts[script]?.shift()) ?? text('Sin guion.')
  }
}

describe.skipIf(webSnapshotMode() === 'record')('web e2e: other sessions', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let project: string
  let elsewhere: string
  let tripwire: ReturnType<typeof watchConsole>
  const model = new ScriptedModel()
  const events: { session: string; event: SessionEvent }[] = []

  const picture = async (name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    await page.screenshot({ path: join(PICTURES, `${name}.png`) })
  }

  const create = async (id: string, cwd: string): Promise<AgentHandle> => {
    const handle = await scaffold.ctx.agents.create({
      sessionId: SessionId(id),
      meta: { cwd, agentPreset: 'agent' },
      agentOptions: { provider: PROVIDER, model: 'scripted' },
      setup: async (agentCtx) => { await scaffold.ctx.agentPresets.mount(agentCtx, 'agent') },
    })
    handle.agent.session.append('session/title', { title: id, messageSeqs: [], source: { kind: 'user' } })
    return handle
  }
  const say = async (handle: AgentHandle, words: string): Promise<void> => {
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: words }], source: { kind: 'user' } }))
    await handle.agent.whenIdle()
  }
  const results = (session: string): string[] => events.flatMap(({ session: id, event }) => id === session && event.type === 'tool/result'
    ? [JSON.stringify(event.data.message.content)]
    : [])

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], model), 'peer sessions scripted model')
    scaffold.ctx.on('session/event', (session, event) => { events.push({ session: String(session.id), event }) }, { global: true })
    browser = await chromium.launch()
    const setup = await newEnglishPage(browser)
    await setup.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await setup.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(setup, scaffold.workspaceCwd)
    await setup.close()
    project = join(scaffold.workspaceCwd, 'workspace')
    elsewhere = join(scaffold.workspaceCwd, 'otro-proyecto')
    await mkdir(elsewhere, { recursive: true })
    await writeFile(join(project, 'puerto.txt'), 'CONTENIDO DEL ARCHIVO\n')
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

  it('reads this project at once, and another one after the user allows it', async () => {
    onTestFailed(async () => {
      console.log(JSON.stringify(events.map(({ session, event }) => [session, event.type === 'tool/result' ? event.data.message.content : event.type])).slice(-6000))
      await saveFailureShot(page, 'peer-sessions')
    })
    model.scripts['Mira el puerto'] = [call('read', { file_path: join(project, 'puerto.txt') }), text('El puerto acordado es 4310.')]
    model.scripts['Guarda la clave'] = [text('Quedamos en usar la rama azul.')]
    model.scripts['Qué hice antes'] = [
      call('enable_tools', { names: ['find_sessions', 'read_session'] }),
      call('find_sessions', { query: '4310' }),
      call('read_session', { session_id: 'servidor' }),
      call('find_sessions', { all_projects: true }),
      call('read_session', { session_id: 'colores' }),
      text('Era el puerto 4310 y la rama azul.'),
    ]
    await say(await create('servidor', project), 'Mira el puerto')
    await say(await create('colores', elsewhere), 'Guarda la clave')
    const asker = await create('pregunta', project)
    // Without Full access: with it, an agent in Agent mode decides by itself.
    asker.agent.session.append('sandbox/mode', { mode: 'workspace-write' })
    asker.agent.session.append('approval/policy', { policy: 'ask' })
    const workspace = await scaffold.ctx.workspaceRegistry.resolveByPath(project)
    if (workspace === undefined) throw new Error('the project was not connected')
    await workspace.attachSession(asker.agent.id)
    await page.goto(`${scaffold.authenticatedUrl}#/s/pregunta`, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    const done = say(asker, 'Qué hice antes')

    const panel = page.locator('[data-approval-key]')
    await panel.waitFor({ timeout: 30_000 })
    expect(await panel.textContent()).toContain('¿Leer tus conversaciones de otro proyecto (')
    expect(results('pregunta')).toHaveLength(4)
    await picture('10-permiso-otro-proyecto')
    await panel.getByRole('button', { name: 'Permitir' }).click()
    await done
    await page.getByText('Era el puerto 4310 y la rama azul.').waitFor({ timeout: 30_000 })
    await picture('11-otras-sesiones-leidas')

    const [, found, read, all, other] = results('pregunta')
    expect(found).toContain('session_id: servidor')
    expect(read).toContain('User: Mira el puerto')
    expect(read).toMatch(/- ran read [^]*puerto\.txt[^]*Agent: El puerto acordado es 4310\./)
    expect(read).not.toContain('CONTENIDO DEL ARCHIVO')
    expect(all).toContain('session_id: colores')
    expect(other).toContain('Quedamos en usar la rama azul.')
    expect(events.filter(({ event }) => event.type === 'approval/asked')).toHaveLength(1)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('sends a message to another session after the user agrees, and gets the answer back', async () => {
    onTestFailed(async () => {
      console.log(JSON.stringify(events.map(({ session, event }) => [session, event.type === 'tool/result' ? event.data.message.content : event.type])).slice(-6000))
      await saveFailureShot(page, 'peer-sessions-message')
    })
    model.scripts['Pregúntale al otro'] = [
      call('enable_tools', { names: ['message_session'] }),
      call('message_session', { session_id: 'almacen', message: 'Necesito saber qué base de datos usas. Contéstame.' }),
      text('Le he preguntado; te aviso cuando conteste.'),
      text('El otro agente dice que usa SQLite.'),
    ]
    // Only the letter that the other session receives names its sender this way.
    model.scripts['session_id: tienda, project'] = [
      call('enable_tools', { names: ['message_session'] }),
      call('message_session', { session_id: 'tienda', message: 'Uso SQLite.' }),
      text('Contestado.'),
    ]
    const store = await create('almacen', project)
    const asker = await create('tienda', project)
    for (const { agent } of [store, asker]) {
      agent.session.append('sandbox/mode', { mode: 'workspace-write' })
      agent.session.append('approval/policy', { policy: 'ask' })
      await (await scaffold.ctx.workspaceRegistry.resolveByPath(project))?.attachSession(agent.id)
    }
    await page.goto(`${scaffold.authenticatedUrl}#/s/tienda`, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    const done = say(asker, 'Pregúntale al otro')
    const panel = page.locator('[data-approval-key]')
    await panel.waitFor({ timeout: 30_000 })
    expect(await panel.textContent()).toContain('¿Enviar este mensaje al agente de tu sesión «almacen»?')
    // The user reads the message itself before deciding.
    expect(await panel.textContent()).toContain('Necesito saber qué base de datos usas. Contéstame.')
    await picture('12-permiso-mensaje')
    await panel.getByRole('button', { name: 'Permitir' }).click()
    await done

    // The other agent needs the user's permission to answer, in its own session.
    await page.goto(`${scaffold.authenticatedUrl}#/s/almacen`, { waitUntil: 'load' })
    await panel.waitFor({ timeout: 30_000 })
    expect(await panel.textContent()).toContain('«tienda»')
    const received = page.getByRole('region', { name: 'Mensaje del agente de «tienda»' })
    expect(await received.innerText()).toContain('Necesito saber qué base de datos usas. Contéstame.')
    await picture('13-mensaje-recibido')
    await panel.getByRole('button', { name: 'Permitir' }).click()
    await store.agent.whenIdle()

    // The card leads back to the conversation that wrote.
    await received.getByRole('link', { name: 'Abrir sesión' }).click()
    await page.getByText('El otro agente dice que usa SQLite.').waitFor({ timeout: 30_000 })
    await picture('14-respuesta-de-la-otra-sesion')
    const letters = (session: string) => events.flatMap(({ session: id, event }) => id === session && event.type === 'user/message' && event.data.source.kind === 'agent-message' ? [event.data] : [])
    expect(letters('almacen')).toMatchObject([{ source: { form: 'relay', senderSessionId: 'tienda' } }])
    expect(letters('tienda')).toMatchObject([{ source: { form: 'relay', senderSessionId: 'almacen' } }])
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
