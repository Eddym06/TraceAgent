/**
 * A visual change seen before it is made, in the assembled product: a scripted model proposes, a real Vite project
 * runs twice in copies, the real agent browser takes the pictures, and the user compares, adjusts, applies, and
 * undoes in the Web client, on a computer and on a phone.
 */
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { AgentHandle } from '@eddym06/traceagent-agent'
import { createUserMessage, LlmAdapter, ToolCallId } from '@eddym06/traceagent-llm'
import type { GenerateOptions, StreamChunk } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, ES_BROWSER_LOCALE, newEnglishPage, saveFailureShot } from './support.ts'

const PROVIDER = 'change-proposal-web-test'
const TITLE = 'Tienda de café'
/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_PROPOSAL_PICTURES

const HTML = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Café Monte</title><script type="module" src="/main.js"></script></head>
<body>
<header><strong>Café Monte</strong><nav><a href="#cafes">Cafés</a> <a href="#envios">Envíos</a></nav></header>
<main><section class="hero"><h1>Café de altura, tostado esta semana</h1><p>De fincas pequeñas a tu taza en tres días.</p>
<a class="buy" href="#cafes">Comprar ahora</a></section>
<section id="cafes" class="grid"><article><i></i><h2>Jarabacoa</h2><p>Cacao y naranja</p><b>$12</b></article>
<article><i></i><h2>Constanza</h2><p>Miel y almendra</p><b>$14</b></article>
<article><i></i><h2>Barahona</h2><p>Caramelo y ciruela</p><b>$13</b></article></section></main>
<footer id="envios">Envíos a todo el país</footer></body></html>
`
const MAIN = 'import "./style.css"\n'
const CSS = `body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #2b211c; background: #fbf7f2; }
header { display: flex; justify-content: space-between; padding: 18px 32px; }
nav a { margin-left: 18px; color: inherit; text-decoration: none; }
.hero { padding: 72px 32px; text-align: center; background: #efe3d3; }
.hero h1 { max-width: 18ch; margin: 0 auto 12px; font-size: 40px; line-height: 1.15; }
.buy { display: inline-block; margin-top: 16px; padding: 8px 16px; color: #6b4a2f; background: #e2cfb6; text-decoration: none; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 20px; padding: 32px; }
article { padding: 18px; background: #fff; }
article i { display: block; height: 120px; background: #c9ab86; }
article h2 { margin: 12px 0 0; font-size: 18px; }
article p { margin: 0 0 8px; color: #7d6a5b; }
footer { padding: 24px 32px; color: #7d6a5b; }
`
const FIRST = { old: 'padding: 8px 16px; color: #6b4a2f; background: #e2cfb6;', new: 'padding: 8px 16px; border-radius: 999px; color: #fff; background: #1f7a4d;' }
const SECOND = { old: 'padding: 8px 16px; border-radius: 999px;', new: 'padding: 14px 32px; font-size: 20px; border-radius: 999px;' }

function proposalCall(id: string, args: object): StreamChunk[] {
  const callId = ToolCallId(id)
  const argumentsJson = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: callId, name: 'preview_change', argumentsDelta: argumentsJson },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name: 'preview_change', arguments: argumentsJson } },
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

/** The words of the newest message, and who wrote it. */
function newest(options: GenerateOptions): { role: string; words: string } {
  const message = options.messages.at(-1)
  const words = message?.content.flatMap(block => block.type === 'text' ? [block.text] : block.type === 'tool-result' ? [JSON.stringify(block.content)] : [])
  return { role: message?.role ?? '', words: words?.join('\n') ?? '' }
}

const COMMAND = 'node node_modules/vite/bin/vite.js --port {port} --strictPort'

/** A model that proposes when the user asks, adjusts when the user says so, and otherwise ends its turn. */
class ProposingModel extends LlmAdapter {
  /** What the tool told the model, in order. */
  readonly results: string[] = []

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const { words } = newest(options)
    if (options.tools?.some(tool => tool.name === 'preview_change') !== true) {
      yield * text(TITLE)
    } else if (words.includes('botón de compra no se ve')) {
      yield * proposalCall('propose-1', {
        title: 'Botón de compra verde', summary: 'El botón «Comprar ahora» pasa a verde con texto blanco y esquinas redondas.',
        command: COMMAND, page: '/', edits: [{ file_path: 'style.css', old_string: FIRST.old, new_string: FIRST.new }],
      })
    } else if (words.includes('Ajusta la propuesta p1')) {
      yield * proposalCall('propose-2', {
        title: 'Botón verde y más grande', summary: 'El botón «Comprar ahora» es verde y bastante más grande.', based_on: 'p1',
        command: COMMAND, page: '/', edits: [{ file_path: 'style.css', old_string: SECOND.old, new_string: SECOND.new }],
      })
    } else {
      const shown = words.includes('Proposal p')
      if (shown) this.results.push(words)
      yield * text(shown ? 'Ya puedes compararlo y decidir.' : 'Listo, dime qué quieres cambiar.')
    }
  }
}

describe.skipIf(webSnapshotMode() === 'record')('web e2e: a visual change seen before it is made', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let handle: AgentHandle
  let project: string
  let tripwire: ReturnType<typeof watchConsole>
  const model = new ProposingModel()

  const css = (): Promise<string> => readFile(join(project, 'style.css'), 'utf8')
  const picture = async (target: Page, name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    // The fade between the two versions takes 150 ms.
    await target.waitForTimeout(400)
    await target.screenshot({ path: join(PICTURES, `${name}.png`) })
  }

  /** Load the app on a page of its own. */
  const openApp = async (target: Page): Promise<void> => {
    await target.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await target.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  }

  /** Open the conversation from the list of the project, and wait until it can be written to. */
  const openConversation = async (target: Page): Promise<void> => {
    const root = target.locator('[role="treeitem"]').first()
    await root.waitFor({ timeout: 15_000 })
    for (const deadline = Date.now() + 5_000; await root.getAttribute('aria-expanded') !== 'true';) {
      if (Date.now() >= deadline) throw new Error('the project did not open in the list')
      await root.click()
      await target.waitForTimeout(100)
    }
    await target.getByRole('treeitem', { name: new RegExp(TITLE) }).click()
    await target.locator('[data-composer-input][contenteditable="true"]').first().waitFor({ timeout: 15_000 })
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], model), 'change proposal scripted model')
    browser = await chromium.launch()
    const setup = await newEnglishPage(browser)
    await openApp(setup)
    await connectFreshWorkspace(setup, scaffold.workspaceCwd)
    await setup.close()

    project = join(scaffold.workspaceCwd, 'workspace')
    await Promise.all([
      writeFile(join(project, 'index.html'), HTML), writeFile(join(project, 'main.js'), MAIN), writeFile(join(project, 'style.css'), CSS),
      writeFile(join(project, 'package.json'), '{"name":"cafe-monte","private":true,"type":"module"}\n'),
      writeFile(join(project, '.env'), 'PAYMENT_KEY=not-a-real-key\n'),
      mkdir(join(project, 'node_modules')),
    ])
    const vite = dirname(createRequire(import.meta.url).resolve('vite/package.json'))
    await symlink(vite, join(project, 'node_modules', 'vite'), process.platform === 'win32' ? 'junction' : 'dir')

    const workspace = await scaffold.ctx.workspaceRegistry.resolveByPath(project)
    if (workspace === undefined) throw new Error('the project was not connected')
    const preset = (await scaffold.ctx.agentPresets.resolve(undefined)).id
    handle = await scaffold.ctx.agents.create({
      sessionId: SessionId('change-proposal-web-e2e'),
      meta: { cwd: project, agentPreset: preset },
      agentOptions: { provider: PROVIDER, model: 'scripted' },
      setup: async (agentCtx) => { await scaffold.ctx.agentPresets.mount(agentCtx, preset) },
    })
    handle.agent.session.append('session/title', { title: TITLE, messageSeqs: [], source: { kind: 'user' } })
    // The list leaves out a conversation without messages.
    handle.agent.followup(createUserMessage({
      content: [{ type: 'text', text: 'Esta es la página de mi tienda de café' }], source: { kind: 'user' },
    }))
    await handle.agent.whenIdle()
    await expect(scaffold.ctx.sessions.flush(handle.agent.session)).resolves.toBe(true)
    await workspace.attachSession(handle.agent.id)

    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ES_BROWSER_LOCALE })
    tripwire = watchConsole(page)
    await openApp(page)
    await openConversation(page).catch(async (error: unknown) => {
      await saveFailureShot(page, 'change-proposal-setup')
      throw error
    })
  }, 120_000)

  afterAll(async () => {
    try {
      await browser?.close()
    } finally {
      await scaffold?.close()
    }
  })

  it('shows Before and After of the real app while the project stays as it is', async () => {
    onTestFailed(() => saveFailureShot(page, 'change-proposal-compare'))
    const input = page.locator('[data-composer-input]').first()
    await input.fill('El botón de compra no se ve, hazlo destacar')
    await input.press('Enter')
    await page.locator('[data-proposal-dock="p1"]').waitFor({ timeout: 30_000 })
    await picture(page, '1-preparando')

    // It opens by itself on the changed version.
    const tab = page.locator('[data-proposal="p1"][data-state="ready"]')
    await tab.waitFor({ timeout: 120_000 })
    const shown = tab.locator('img[data-shown="true"]')
    await shown.waitFor()
    await expect.poll(() => shown.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(1280)
    expect(await tab.getByText('El botón «Comprar ahora» pasa a verde con texto blanco y esquinas redondas.').count()).toBe(1)
    await picture(page, '2-despues-computadora')

    const after = await shown.getAttribute('src')
    await tab.getByRole('radio', { name: 'Después' }).press('ArrowLeft')
    await expect.poll(() => tab.getByRole('radio', { name: 'Antes' }).getAttribute('aria-checked')).toBe('true')
    expect(await shown.getAttribute('src')).not.toBe(after)
    await picture(page, '3-antes-computadora')

    expect(await css()).toBe(CSS)
    expect((await readdir(project)).sort()).toEqual(['.env', 'index.html', 'main.js', 'node_modules', 'package.json', 'style.css'])
    expect(await readdir(join(project, 'node_modules'))).toEqual(['vite'])
    await expect.poll(() => readdir(join(scaffold.harnessHome, 'proposals', 'work'))).toEqual([])
    expect(model.results[0]).toContain('Proposal p1 is open')
    expect(model.results[0]).toContain('Café Monte')
  }, 180_000)

  it('makes a new version from what the user writes, and keeps the first', async () => {
    onTestFailed(() => saveFailureShot(page, 'change-proposal-adjust'))
    const tab = page.locator('[data-proposal]')
    await tab.getByRole('button', { name: 'Pedir ajuste' }).click()
    await tab.getByRole('textbox', { name: '¿Qué quieres distinto?' }).fill('el botón más grande')
    await picture(page, '4-pedir-ajuste')
    await tab.getByRole('button', { name: 'Enviar' }).click()
    await page.locator('[data-proposal="p2"][data-state="ready"]').waitFor({ timeout: 120_000 })
    expect(await tab.getByRole('combobox', { name: 'Propuesta' }).locator('option').allTextContents())
      .toEqual(['Botón de compra verde', 'Botón verde y más grande'])
    expect(await css()).toBe(CSS)
  }, 180_000)

  it('is a full screen on a phone', async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: ES_BROWSER_LOCALE,
    })
    const phone = await context.newPage()
    onTestFailed(() => saveFailureShot(phone, 'change-proposal-phone'))
    try {
      await openApp(phone)
      const dock = phone.locator('[data-proposal-dock="p2"]')
      // The phone may start on the list of conversations.
      const list = phone.locator('[role="treeitem"]').first()
      await expect.poll(async () => await dock.isVisible() || await list.isVisible(), { timeout: 30_000 }).toBe(true)
      if (!await dock.isVisible()) await openConversation(phone)
      await dock.waitFor({ timeout: 15_000 })
      await picture(phone, '5-telefono-conversacion')
      await dock.getByRole('button', { name: 'Ver propuesta' }).click()
      const tab = phone.locator('[data-proposal="p2"]')
      const shown = tab.locator('img[data-shown="true"]')
      await shown.waitFor({ timeout: 15_000 })
      await expect.poll(() => shown.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(780)
      const box = await tab.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(380)
      await tab.getByRole('button', { name: 'Aplicar' }).waitFor()
      await picture(phone, '6-telefono-despues')
      await tab.getByRole('radio', { name: 'Antes' }).click()
      await picture(phone, '7-telefono-antes')
    } finally {
      await context.close()
    }
  }, 90_000)

  it('writes exactly the version that was shown, once Apply is pressed, and takes it back', async () => {
    onTestFailed(() => saveFailureShot(page, 'change-proposal-apply'))
    const tab = page.locator('[data-proposal="p2"]')
    const changed = CSS.replace(FIRST.old, FIRST.new).replace(SECOND.old, SECOND.new)
    await tab.getByRole('button', { name: 'Ver los cambios exactos' }).click()
    await tab.getByText('font-size: 20px', { exact: false }).first().waitFor()
    await tab.getByRole('button', { name: 'Ver los cambios exactos' }).click()
    await tab.getByRole('button', { name: 'Aplicar' }).click()
    await tab.getByText('El cambio está en tu proyecto.').waitFor({ timeout: 15_000 })
    expect(await css()).toBe(changed)
    await picture(page, '8-aplicada')
    await tab.getByRole('button', { name: 'Deshacer' }).click()
    await tab.getByText('Tu proyecto está como antes de este cambio.').waitFor({ timeout: 15_000 })
    expect(await css()).toBe(CSS)

    // Somebody edits another part of the same file: what was shown would no longer be what is written.
    await writeFile(join(project, 'style.css'), CSS.replace('padding: 24px 32px', 'padding: 30px 32px'))
    await tab.getByRole('button', { name: 'Aplicar' }).click()
    await tab.getByText('Esta propuesta es de una versión anterior').waitFor({ timeout: 15_000 })
    expect(await css()).toBe(CSS.replace('padding: 24px 32px', 'padding: 30px 32px'))
    await picture(page, '9-caducada')
    expect(tripwire.pageErrors).toEqual([])
  }, 60_000)
})
