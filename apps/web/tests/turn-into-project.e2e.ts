/** A quick idea that grows: the conversation and its file move from Quick start to a project of their own. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { LlmAdapter, ToolCallId } from '@eddym06/traceagent-llm'
import type { GenerateOptions, StreamChunk } from '@eddym06/traceagent-llm'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { ES_BROWSER_LOCALE, saveFailureShot } from './support.ts'

const PROVIDER = 'turn-into-project-web-test'
const ASK = 'Hazme una calculadora'
const NEXT = 'Ahora ponle modo oscuro'
/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_PROJECT_PICTURES

/** A model that writes one file when asked for a calculator and records what it reads afterwards. */
class CalculatorModel extends LlmAdapter {
  /** Complete text of the last request that offered tools. */
  lastRequest = ''

  override async * stream({ messages, tools }: GenerateOptions): AsyncIterable<StreamChunk> {
    let answer = 'Calculadora'
    if (tools?.some(tool => tool.name === 'write') === true) {
      this.lastRequest = JSON.stringify(messages)
      if (!messages.some(message => message.content.some(block => block.type === 'tool-result'))) {
        const id = ToolCallId('write-calculator')
        const args = JSON.stringify({ file_path: 'app/calculadora.html', content: '<h1>Calculadora</h1>\n' })
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id, name: 'write', argumentsDelta: args }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'write', arguments: args } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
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

    const projectSession = await send(NEXT)
    expect(projectSession).not.toBe(sourceId)
    expect(scaffold.ctx.agents.get(projectSession as never)?.session.header.cwd).toBe(project)
    // The model keeps the conversation and learns where it works now.
    expect(model.lastRequest).toContain(ASK)
    expect(model.lastRequest).toContain('The user turned this conversation into a project')
    expect(model.lastRequest).toContain(`Your working directory is ${JSON.stringify(project).slice(1, -1)}`)
    expect(scaffold.ctx.workspaceRegistry.list().map(({ path, title }) => ({ path, title }))).toEqual([
      { path: project, title: 'Calculadora' }, { path: quickStart, title: 'Inicio rápido' },
    ])
    // Its parent works in another folder, so there is no branch to merge.
    expect(await page.getByRole('button', { name: 'Fusionar rama' }).count()).toBe(0)
    await picture('3-project')
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
