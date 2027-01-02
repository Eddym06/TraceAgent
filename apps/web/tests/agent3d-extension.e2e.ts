/**
 * Agent3D in the assembled product: the Extensions page before it is there, and its own screen beside the chat once
 * it is open. The program is a local stand-in that answers as Agent3D does; installing it needs Windows and is covered
 * by the tests of `packages/host/extension-manager`.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { FakeProgram } from '../../../packages/host/extension-manager/tests/stand-in.ts'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, ES_BROWSER_LOCALE, newEnglishPage, saveFailureShot } from './support.ts'

/** Folder for pictures of the steps, for people; the test itself does not read them. */
const PICTURES = process.env.TA_SUBAGENT_PICTURES
/** The port in the overlay. */
const PORT = 18231

describe.skipIf(webSnapshotMode() === 'record')('web e2e: Agent3D extension', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let program: FakeProgram | undefined

  const picture = async (name: string): Promise<void> => {
    if (PICTURES === undefined) return
    await mkdir(PICTURES, { recursive: true })
    await page.screenshot({ path: join(PICTURES, `${name}.png`), animations: 'disabled' })
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold({ extraOverlayPath: fileURLToPath(new URL('./agent3d-extension.overlay.yml', import.meta.url)) })
    browser = await chromium.launch()
    const setup = await newEnglishPage(browser)
    await setup.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await setup.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(setup, scaffold.workspaceCwd)
    await setup.close()
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ES_BROWSER_LOCALE })
    page.setDefaultTimeout(15_000)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    await program?.stop()
  }, 60_000)

  it('shows the page, then the open program beside the chat, and takes it away from the agent', async () => {
    onTestFailed(() => saveFailureShot(page, 'agent3d-extension'))
    const card = page.locator('[data-extension="agent3d"]')
    await page.getByRole('button', { name: 'Extensiones', exact: true }).click()
    await card.getByRole('status').getByText('Sin instalar', { exact: true }).waitFor()
    const picked = card.getByRole('img')
    expect(await picked.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBe(1180)
    await picture('30-extensiones-sin-instalar')
    await card.getByRole('button', { name: 'Más información' }).click()
    await page.getByRole('dialog', { name: 'Agent3D' }).getByText('Lo que el agente mira', { exact: false }).waitFor()
    await picture('31-agent3d-informacion')
    await page.keyboard.press('Escape')

    program = await new FakeProgram().start(PORT)
    await card.getByRole('status').getByText('Abierto', { exact: true }).waitFor()
    await card.getByRole('button', { name: 'Abrir' }).click()
    const frame = page.frameLocator('iframe[title="Mesa de trabajo de Agent3D"]')
    await frame.getByText('Stand-in workbench').waitFor()
    await page.getByText('Prensa de banco').waitFor()
    await page.getByRole('button', { name: 'Abrir en grande' }).waitFor()
    await picture('32-mesa-junto-al-chat')
    expect(scaffold.ctx.tools.schemas().map(({ name }) => name)).toContain('mcp__agent3d__scene')

    await page.getByRole('button', { name: 'Extensiones', exact: true }).click()
    await card.getByRole('button', { name: 'Desconectar' }).click()
    await card.getByRole('button', { name: 'Desconectar' }).waitFor({ state: 'detached' })
    expect(scaffold.ctx.tools.schemas().map(({ name }) => name)).not.toContain('mcp__agent3d__scene')

    await page.emulateMedia({ colorScheme: 'dark' })
    await picture('33-extensiones-oscuro')
    await page.setViewportSize({ width: 420, height: 860 })
    await picture('34-extensiones-movil')
    expect(tripwire.pageErrors).toEqual([])
  }, 90_000)
})
