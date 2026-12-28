/** Web acceptance that a first start needs no Workspace choice. */
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const READY_COMPOSER = '[data-composer-input][contenteditable="true"][data-placeholder^="Describe what you want to build"]'

describe('web e2e: quick start', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ta-quick-start-')))
  const directory = join(root, 'TraceAgent', 'quick-start')
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({ quickStartDirectory: directory })
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('opens a composer that accepts text at once, in one general Workspace', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-quick-start'))
    expect(existsSync(directory)).toBe(false)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    const composer = page.locator(READY_COMPOSER)
    await composer.waitFor({ timeout: 30_000 })
    await composer.click()
    await page.keyboard.type('a quick idea')
    expect(await composer.innerText()).toContain('a quick idea')
    expect(await page.getByRole('button', { name: 'Choose workspace' }).innerText()).toBe('Quick start')
    expect(existsSync(directory)).toBe(true)

    await page.reload({ waitUntil: 'load' })
    await composer.waitFor({ timeout: 30_000 })
    expect(scaffold.ctx.workspaceRegistry.list().map(({ path, title, sessionIds }) => ({ path, title, sessions: sessionIds.length })))
      .toEqual([{ path: directory, title: 'Quick start', sessions: 1 }])
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
