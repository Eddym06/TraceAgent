/**
 * The Plugins and Extensions pages in the assembled product: a connector with a key is refused by its server, then
 * connected and disconnected, while the key stays out of the settings file and of the page.
 *
 * The connector's program is a local stand-in for `npx`, and the test mounts the written row itself, because this
 * harness does not watch the profile's patch file.
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { load } from 'js-yaml'
import type { Browser, Locator, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type { Fiber } from '@eddym06/cordis'
import * as mcpClient from '@eddym06/traceagent-mcp-client'
import type {} from '@eddym06/traceagent-envylock'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, ES_BROWSER_LOCALE, newEnglishPage, saveFailureShot } from './support.ts'

/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_SUBAGENT_PICTURES
const KEY = 'fc-good-key-123456'

/** An MCP server with one tool that ends when its key is wrong. */
const SERVER = `
import { createInterface } from 'node:readline'
if (process.env.FIRECRAWL_API_KEY !== '${KEY}') process.exit(1)
const answers = {
  initialize: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } },
  'tools/list': { tools: [{ name: 'scrape', description: 'Reads a page', inputSchema: { type: 'object', properties: {} } }] },
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: answers[method] ?? {} }))
})
`

describe.skipIf(webSnapshotMode() === 'record')('web e2e: plugins page', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let patchPath: string
  let tripwire: ReturnType<typeof watchConsole>
  const path = process.env.PATH

  const picture = async (name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    await page.screenshot({ path: join(PICTURES, `${name}.png`), animations: 'disabled' })
  }
  const mount = async (): Promise<Fiber> => {
    const [layer] = load(await readFile(patchPath, 'utf8')) as [{ insert: [{ config: Record<string, unknown> }] }]
    return scaffold.ctx.plugin(mcpClient, mcpClient.Config({ ...layer.insert[0].config, reconnect: { enabled: false } } as never))
  }
  const island = (): Locator => page.getByRole('dialog', { name: 'Firecrawl' })
  const connect = async (key: string): Promise<void> => {
    await island().getByLabel('Clave de API').fill(key)
    await island().getByRole('button', { name: 'Conectar' }).click()
    await island().getByText('Arrancando.').waitFor()
  }
  const disconnect = async (fiber: Fiber): Promise<void> => {
    await island().getByRole('button', { name: 'Desconectar' }).click()
    await island().getByRole('button', { name: 'Sí, desconectar' }).click()
    await island().getByRole('button', { name: 'Conectar' }).waitFor()
    await fiber.dispose()
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    const bin = join(scaffold.workspaceCwd, 'fake-bin')
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'server.mjs'), SERVER)
    await writeFile(join(bin, 'npx.cmd'), `@"${process.execPath}" "%~dp0server.mjs"\r\n`)
    await writeFile(join(bin, 'npx'), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/server.mjs"\n`)
    await chmod(join(bin, 'npx'), 0o755)
    process.env.PATH = `${bin}${delimiter}${path ?? ''}`
    patchPath = join(scaffold.harnessHome, 'profiles', 'web', 'cordis.patch.yml')
    browser = await chromium.launch()
    const setup = await newEnglishPage(browser)
    await setup.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await setup.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(setup, scaffold.workspaceCwd)
    await setup.close()
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ES_BROWSER_LOCALE })
    page.setDefaultTimeout(10_000)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  }, 120_000)

  afterAll(async () => {
    process.env.PATH = path
    await browser?.close()
    await scaffold?.close()
  }, 60_000)

  it('finds, explains, connects, and disconnects a connector', async () => {
    onTestFailed(() => saveFailureShot(page, 'plugins-page'))
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.getByRole('heading', { name: 'Plugins', level: 1 }).waitFor()
    await picture('20-plugins')
    await page.getByRole('searchbox').fill('paginas web LIMPIO')
    expect(await page.locator('[data-connector]').count()).toBe(0)
    await page.getByRole('searchbox').fill('sitios web limpio')
    expect(await page.locator('[data-connector]').evaluateAll(cards => cards.map(card => card.getAttribute('data-connector')))).toEqual(['firecrawl'])
    await page.locator('[data-connector="firecrawl"]').click()
    expect(await island().getByRole('button', { name: 'Conectar' }).isDisabled()).toBe(true)
    await picture('21-isla-con-clave')

    await connect('fc-wrong-key-99999')
    let fiber = await mount()
    await island().getByText('No se pudo conectar:').waitFor()
    await picture('22-fallo')
    await disconnect(fiber)

    await connect(KEY)
    const written = await readFile(patchPath, 'utf8')
    expect(written).toContain('FIRECRAWL_API_KEY: \'[EnvyLock:MCP_FIRECRAWL_FIRECRAWL_API_KEY]\'')
    expect(written).not.toContain(KEY)
    fiber = await mount()
    await island().getByText('Listo: 1 herramientas.').waitFor()
    expect(await page.content()).not.toContain(KEY)
    await picture('23-conectado')
    await disconnect(fiber)
    expect(await scaffold.ctx.envylock.listAll()).toEqual([])
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('explains a sign-in, shows the empty Extensions page, and returns to the conversation', async () => {
    onTestFailed(() => saveFailureShot(page, 'extensions-page'))
    await page.reload({ waitUntil: 'load' })
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.getByRole('button', { name: 'Trabajo y notas' }).click()
    await picture('24-categoria')
    await page.locator('[data-connector="notion"]').click()
    await page.getByRole('dialog', { name: 'Notion' }).getByText('Se abre la página de Notion en tu navegador.').waitFor()
    await picture('25-isla-con-cuenta')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Extensiones', exact: true }).click()
    await page.getByText('Aquí todavía no hay nada').waitFor()
    await picture('26-extensiones')
    await page.getByRole('button', { name: 'Nueva sesión' }).first().click()
    await page.getByText('Aquí todavía no hay nada').waitFor({ state: 'detached' })

    await page.emulateMedia({ colorScheme: 'dark' })
    await page.getByRole('button', { name: 'Plugins', exact: true }).click()
    await page.getByRole('heading', { name: 'Plugins', level: 1 }).waitFor()
    await picture('27-oscuro')
    await page.locator('[data-connector="github"]').click()
    await picture('28-isla-oscuro')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 420, height: 860 })
    await picture('29-movil')
    expect(tripwire.pageErrors).toEqual([])
  }, 60_000)
})
