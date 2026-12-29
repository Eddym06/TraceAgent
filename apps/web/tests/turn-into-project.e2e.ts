/** A quick idea that grows: the conversation and its file move from Quick start to a project of their own. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { createUserMessage, LlmAdapter, ToolCallId } from '@eddym06/traceagent-llm'
import type { GenerateOptions, StreamChunk } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-user-approval'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { ES_BROWSER_LOCALE, saveFailureShot } from './support.ts'

const PROVIDER = 'turn-into-project-web-test'
const ASK = 'Hazme una calculadora'
const NEXT = 'Ahora ponle modo oscuro'
/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_PROJECT_PICTURES

let calls = 0
function call(name: string, input: object): StreamChunk[] {
  calls += 1
  const id = ToolCallId(`call-${name}-${String(calls)}`)
  const args = JSON.stringify(input)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

/** A model that writes one file when asked for a calculator and records what it reads afterwards. */
class CalculatorModel extends LlmAdapter {
  /** Complete text of the last request that offered tools. */
  lastRequest = ''
  /** Calls to make before anything else, in order. */
  calls: StreamChunk[][] = []

  override async * stream({ messages, tools }: GenerateOptions): AsyncIterable<StreamChunk> {
    let answer = 'Calculadora'
    if (tools?.some(tool => tool.name === 'write') === true) {
      this.lastRequest = JSON.stringify(messages)
      const next = this.calls.shift()
      if (next !== undefined) {
        yield * next
        return
      }
      if (!messages.some(message => message.content.some(block => block.type === 'tool-result'))) {
        yield * call('write', { file_path: 'app/calculadora.html', content: '<h1>Calculadora</h1>\n' })
        return
      }
      answer = 'Lista. Ábrela en el navegador.'
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

describe.skipIf(webSnapshotMode() === 'record')('web e2e: turn a quick-start conversation into a project', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ta-into-project-')))
  const parent = join(root, 'TraceAgent')
  const quickStart = join(parent, 'quick-start')
  const model = new CalculatorModel()
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  const picture = async (name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(PICTURES, `${name}.png`) })
  }
  const send = async (text: string): Promise<string> => {
    const composer = page.locator('[data-composer-input][contenteditable="true"]').first()
    await composer.waitFor({ timeout: 30_000 })
    const settled = scaffold.whenTurnSettled()
    await composer.fill(text)
    await composer.press('Enter')
    return await settled
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold({ quickStartDirectory: quickStart })
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], model), 'project scripted model')
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: 'scripted' })
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ES_BROWSER_LOCALE })
    tripwire = watchConsole(page)
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('moves the file, continues in the new folder, and leaves the rest of Quick start alone', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-turn-into-project'))
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    const card = page.locator('[data-project-card]')
    await page.locator('[data-composer-input][contenteditable="true"]').first().waitFor({ timeout: 30_000 })
    expect(await card.count()).toBe(0)
    const sourceId = await send(ASK)
    await writeFile(join(quickStart, 'otra-idea.txt'), 'no tocar')

    await card.waitFor({ timeout: 15_000 })
    await picture('1-card')
    await card.getByRole('button', { name: 'Convertir en proyecto' }).click()
    const dialog = page.getByRole('dialog', { name: 'Convertir en proyecto' })
    await dialog.getByText('app/calculadora.html').waitFor({ timeout: 15_000 })
    const name = dialog.getByRole('textbox', { name: 'Nombre del proyecto' })
    await name.fill('quick-start')
    await dialog.getByRole('button', { name: 'Crear proyecto' }).click()
    await dialog.getByRole('alert').getByText('Ya existe una carpeta con ese nombre').waitFor({ timeout: 15_000 })
    await name.fill('Calculadora')
    await picture('2-dialog')
    await dialog.getByRole('button', { name: 'Crear proyecto' }).click()
    await dialog.waitFor({ state: 'detached', timeout: 30_000 })

    const project = join(parent, 'Calculadora')
    expect(await readFile(join(project, 'app', 'calculadora.html'), 'utf8')).toBe('<h1>Calculadora</h1>\n')
    expect(await readdir(quickStart)).toEqual(['otra-idea.txt'])
    await page.getByText(ASK).first().waitFor({ timeout: 15_000 })
    await expect.poll(() => scaffold.ctx.workspaceRegistry.archivedSessionIds).toEqual([sourceId])
    expect(await card.count()).toBe(0)
    // The files it brought are where the project starts, so nothing offers to undo them.
    await page.getByText('Lista. Ábrela en el navegador.').first().waitFor({ timeout: 15_000 })
    const edited = page.locator('[data-edited-files]')
    expect(await edited.count()).toBe(0)
    expect(await page.locator('[data-workspace-mode]').count()).toBe(0)

    model.calls = [call('write', { file_path: 'app/oscuro.css', content: 'body { background: black }\n' })]
    const projectSession = await send(NEXT)
    expect(projectSession).not.toBe(sourceId)
    expect(scaffold.ctx.agents.get(projectSession as never)?.session.header.cwd).toBe(project)
    // The model keeps the conversation and learns where it works now.
    expect(model.lastRequest).toContain(ASK)
    expect(model.lastRequest).toContain('This conversation became a project')
    expect(model.lastRequest).toContain(`Your working directory is ${JSON.stringify(project).slice(1, -1)}`)
    expect(scaffold.ctx.workspaceRegistry.list().map(({ path, title }) => ({ path, title }))).toEqual([
      { path: project, title: 'Calculadora' }, { path: quickStart, title: 'Inicio rápido' },
    ])
    // Its parent works in another folder, so there is no branch to merge.
    expect(await page.getByRole('button', { name: 'Fusionar rama' }).count()).toBe(0)
    await picture('3-project')
    // Work done in the project can be undone, and that leaves the rest of it alone.
    expect(await readdir(join(project, 'app'))).toEqual(['calculadora.html', 'oscuro.css'])
    await edited.getByRole('button', { name: 'Deshacer', exact: true }).click()
    await page.getByRole('dialog', { name: 'Deshacer cambios' }).getByRole('button', { name: 'Deshacer', exact: true }).click()
    await expect.poll(() => readdir(join(project, 'app')), { timeout: 15_000 }).toEqual(['calculadora.html'])
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('lets the agent choose the name, asks the user, and goes on by itself in the project', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-agent-into-project'))
    const { agent } = await scaffold.ctx.agents.create({
      sessionId: SessionId('reloj'),
      meta: { cwd: quickStart, agentPreset: 'agent' },
      agentOptions: { provider: PROVIDER, model: 'scripted' },
      setup: async (agentCtx) => { await scaffold.ctx.agentPresets.mount(agentCtx, 'agent') },
    })
    // Without Full access: with it, an agent in Agent mode decides by itself.
    agent.session.append('sandbox/mode', { mode: 'workspace-write' })
    agent.session.append('approval/policy', { policy: 'ask' })
    await (await scaffold.ctx.workspaceRegistry.resolveByPath(quickStart))?.attachSession(agent.id)
    await page.goto(`${scaffold.authenticatedUrl}#/s/reloj`, { waitUntil: 'load' })
    await page.locator('[data-composer-input][contenteditable="true"]').first().waitFor({ timeout: 30_000 })
    model.calls = [
      call('write', { file_path: 'reloj.html', content: '<h1>Reloj</h1>\n' }),
      call('enable_tools', { names: ['turn_into_project'] }),
      call('turn_into_project', { name: 'Reloj mundial', next: 'Instala las dependencias' }),
    ]
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Hazme un reloj' }], source: { kind: 'user' } }))
    const panel = page.locator('[data-approval-key]')
    await panel.getByText('¿Convertir esta conversación en el proyecto «Reloj mundial»?').waitFor({ timeout: 30_000 })
    await picture('4-agent-asks')
    await panel.getByRole('button', { name: 'Permitir' }).click()

    const project = join(parent, 'Reloj mundial')
    await expect.poll(() => scaffold.ctx.workspaceRegistry.archivedSessionIds, { timeout: 30_000 }).toContain('reloj')
    expect(await readFile(join(project, 'reloj.html'), 'utf8')).toBe('<h1>Reloj</h1>\n')
    expect(await readdir(quickStart)).toEqual(['otra-idea.txt'])
    const moved = scaffold.ctx.workspaceRegistry.list().find(({ path }) => path === project)?.sessionIds[0]
    if (moved === undefined) throw new Error('the project has no session')
    // The browser follows, and the agent starts on what it left for the new folder.
    await expect.poll(() => page.url(), { timeout: 15_000 }).toContain(moved)
    await expect.poll(() => model.lastRequest, { timeout: 30_000 }).toContain('Go on with what you left for this moment: Instala las dependencias')
    expect(model.lastRequest).toContain('never in the old one')
    await scaffold.ctx.agents.get(moved)?.whenIdle()
    await picture('5-agent-project')
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
