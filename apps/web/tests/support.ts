// Shared plumbing for the web smoke tests (dist location, free port, failure shots).
import { existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, Locator, Page } from 'playwright'

/** The built page under test; `pnpm run test:web` rebuilds it before running. */
export const DIST_INDEX = fileURLToPath(new URL('../dist/index.html', import.meta.url))

export const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))

/**
 * Browser language a page advertises to boot into the product's English
 * surface: with no stored preference the client derives its initial locale
 * from the browser, and the shipped dictionaries are `en` and `es`.
 */
export const EN_BROWSER_LOCALE = 'en-US'

/**
 * Browser language a page advertises to boot into the product's Spanish
 * surface, used by the tests that pin locale-dependent copy.
 */
export const ES_BROWSER_LOCALE = 'es-ES'

/**
 * Open the standard browser-test page advertising English before client boot.
 * This keeps role locators and goldens deterministic while leaving the Host
 * settings document free to override the provisional browser-derived locale.
 * The context uses Asia/Shanghai to preserve the recorded Web user-source
 * timezone independently of the host timezone.
 * @param browser - Playwright browser owning the page.
 * @param height - Viewport height; width is fixed to the lane baseline.
 * @returns the initialized page.
 */
export async function newEnglishPage(browser: Browser, height = 1000): Promise<Page> {
  return await browser.newPage({ viewport: { width: 1680, height }, locale: EN_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai' })
}

/**
 * Expand every currently eligible Turn-process group so a Tool-focused
 * scenario can exercise the original row contract beneath product-default
 * compact Chat presentation.
 * @param page - page containing the Chat view.
 */
export async function expandTurnProcesses(page: Page): Promise<void> {
  const controls = page.locator('[data-turn-process]')
  await controls.first().waitFor({ state: 'visible', timeout: 10_000 })
  const count = await controls.count()
  for (let index = 0; index < count; index++) {
    const control = controls.nth(index)
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click()
  }
}

/**
 * Expand the Turn-process group containing one possibly hidden descendant.
 * @param page - page containing the Chat view.
 * @param target - descendant whose owning Turn process should open.
 */
export async function expandOwningTurnProcess(page: Page, target: Locator): Promise<void> {
  const turn = await target.evaluate(element => element.closest<HTMLElement>('[data-chat-turn]')?.dataset.chatTurn)
  if (turn === undefined || await target.isVisible()) return
  const control = page.locator(`[data-turn-process="${turn}"]`)
  if (!await control.isVisible()) {
    // A running Turn keeps its header hidden until turn/end. Its steps open
    // from the segment pill that hangs right after the segment's last step.
    const pillId = await target.evaluate((element) => {
      let seat = element.closest('[data-chat-flow-key]')?.nextElementSibling ?? null
      while (seat !== null && !(seat instanceof HTMLElement && seat.dataset.segmentPill !== undefined)) {
        seat = seat.nextElementSibling
      }
      return seat instanceof HTMLElement ? seat.dataset.segmentPill : undefined
    })
    if (pillId !== undefined) {
      const pill = page.locator(`[data-segment-pill="${pillId}"] [data-turn-segment]`)
      if (await pill.getAttribute('aria-expanded') !== 'true') await pill.click()
      return
    }
  }
  await control.waitFor({ state: 'visible', timeout: 10_000 })
  if (await control.getAttribute('aria-expanded') !== 'true') await control.click()
}

/**
 * Measure the flow gap above the Chat seat that holds `target`: the distance
 * from the bottom of the nearest shown seat before it. A collapsed Turn keeps
 * its segment pills and narration between the header and the answer, so the
 * answer's gap is measured against whatever row sits right above it.
 * @param target - element inside the seat to measure.
 * @returns the gap in CSS pixels, or undefined when no shown seat precedes it.
 */
export async function flowGapAbove(target: Locator): Promise<number | undefined> {
  return await target.evaluate((element) => {
    const seat = element.closest<HTMLElement>('[data-chat-flow-key]')
    if (seat === null) return undefined
    let previous = seat.previousElementSibling
    while (previous !== null && (previous.hasAttribute('hidden') || previous.getBoundingClientRect().height === 0)) {
      previous = previous.previousElementSibling
    }
    if (previous === null) return undefined
    return seat.getBoundingClientRect().top - previous.getBoundingClientRect().bottom
  })
}

/**
 * Close the Settings dialog with Escape and wait until it has left the page.
 * The panel shrinks back into its trigger before it unmounts, and until then
 * its mask covers the page and swallows the next click, so a following step
 * that reopens Settings or clicks the page would otherwise race it.
 * @param page - page with the Settings dialog open.
 * @param name - the dialog's accessible name in the current language.
 */
export async function closeSettings(page: Page, name = 'Settings'): Promise<void> {
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name, exact: true }).waitFor({ state: 'detached', timeout: 5_000 })
}

/** Fail loud on a stale checkout instead of testing yesterday's bundle. */
export function requireDist(): void {
  if (!existsSync(DIST_INDEX)) {
    throw new Error('web app dist not built — run `pnpm run build` from the repository root (`pnpm run test:web` does this first)')
  }
}

/** OS-assigned free port, released before use (the spawned `traceagent web` needs a concrete --port). */
export function probeFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      if (address === null || typeof address === 'string') {
        probe.close(() => { reject(new Error('port probe returned no address')) })
        return
      }
      probe.close(() => { resolvePort(address.port) })
    })
  })
}

/**
 * Drive the hero's workspace picker through the composed directory dialog
 * until the live composer unlocks. A fresh world has no Workspace, so the boot
 * lands in the Workspace-trigger view state (startup auto-selection has nothing to
 * select); every scenario that types into the composer must connect one
 * first. With nothing to list, activating the composer surface raises the dialog directly —
 * adding a workspace is the picker's only entry. The directory is staged here
 * and adopted through the path editor, which is idempotent across the repeated
 * connects a scenario may make; creating a folder from inside the dialog (the
 * product's other half of the same route) is covered by
 * workspace-management.e2e.ts. The default name 'workspace' keeps the session
 * header cwd at <root>/workspace, the materialization proof several scenarios
 * assert.
 * @param page - the page under test.
 * @param root - host directory the workspace folder is staged in (the scaffold's `workspaceCwd`).
 * @param name - folder name staged and adopted as the workspace.
 */
export async function connectFreshWorkspace(page: Page, root: string, name = 'workspace'): Promise<void> {
  mkdirSync(join(root, name), { recursive: true })
  await page.getByRole('textbox', { name: 'Choose workspace' }).click()
  const dialog = page.getByRole('dialog', { name: 'Select Workspace Directory' })
  await dialog.waitFor({ timeout: 10_000 })
  await dialog.getByRole('button', { name: 'Edit path' }).click()
  const pathInput = dialog.getByRole('textbox', { name: 'Edit path' })
  await pathInput.fill(join(root, name))
  await pathInput.press('Enter')
  await dialog.getByRole('button', { name: 'Open', exact: true }).click()
  // The pick connected the workspace: the blank session's live composer
  // replaces the locked placeholder and enables.
  await page.locator('[data-composer-input][contenteditable="true"][data-placeholder="Describe what you want to build, / commands, @ files or sessions"]')
    .waitFor({ timeout: 15_000 })
}

/**
 * Narrow the page so the composer model seat opens its compact menu. Windows
 * 900 px and wider with a fine pointer open the model inspector instead; the
 * Model and Effort menu panes are what narrower and touch windows get.
 * @param page - the page under test.
 * @returns a function that puts the previous viewport back.
 */
export async function useCompactModelMenu(page: Page): Promise<() => Promise<void>> {
  const original = page.viewportSize() ?? { width: 1680, height: 1000 }
  await page.setViewportSize({ width: 880, height: original.height })
  return async () => { await page.setViewportSize(original) }
}

/**
 * Replace the composer draft through per-key gestures. `fill()` issues
 * select-all and insertText inside one task; directly after a trigger-menu or
 * chip interaction Lexical's internal selection has not yet absorbed the DOM
 * selection, and the batched edit lands on a null selection and is silently
 * dropped, leaving the previous draft in place. Real keystrokes leave room for
 * `selectionchange` between keys, which is also what a user's typing does.
 *
 * Waits for the surface to be editable first. While the input machine is
 * adjudicating or submitting a send — and in every locked state (removed
 * session, no workspace, an owner block) — the composer renders read-only
 * with `contenteditable="false"` on the same element. `fill()` throws
 * immediately on that element, and `isEnabled()` reports `true` for a
 * `<div>` regardless of the attribute — so a gesture directly after a
 * submit must gate on the attribute, not on enablement. A running turn by
 * itself keeps the composer editable (that is what queueing types into).
 * @param page - the page under test.
 * @param input - the `[data-composer-input]` surface locator.
 * @param text - the replacement draft; `''` clears the draft. Must not
 * contain a newline: typed Enter submits the composer.
 */
export async function writeComposerDraft(
  page: Page,
  input: ReturnType<Page['locator']>,
  text: string,
): Promise<void> {
  await input.and(page.locator('[contenteditable="true"]')).waitFor({ timeout: 15_000 })
  await input.click()
  await page.keyboard.press('ControlOrMeta+A')
  if (text === '') await page.keyboard.press('Backspace')
  else await page.keyboard.type(text)
}

/**
 * Ask the open Chat view for an earlier page of its history. Bringing the
 * paging row into view already loads that page, so the row can leave the
 * document before the click lands on it. Either gesture satisfies the request,
 * and the caller asserts the history it expects to arrive.
 * @param page - page containing a Chat view with unloaded history.
 */
export async function requestEarlierHistory(page: Page): Promise<void> {
  const row = page.getByRole('button', { name: 'Load earlier', exact: true })
  await row.waitFor({ timeout: 15_000 })
  try {
    await row.click({ timeout: 5_000 })
  } catch {
    // The row paged by itself and detached; the caller's own assertion fails when no page arrived.
  }
}

/**
 * Hover a target from outside it. A pointer left on the target by an earlier
 * step, or restored there by a reload, produces no new pointer entry, so a
 * hover alone would open nothing.
 * @param target - element whose hover behavior the scenario exercises.
 */
export async function hoverFromOutside(target: Locator): Promise<void> {
  await target.waitFor({ timeout: 15_000 })
  await target.page().mouse.move(0, 0)
  await target.hover()
}

/** Failure evidence goes to the gitignored .artifacts/ (repo convention). */
export async function saveFailureShot(page: Page, name: string): Promise<void> {
  const dir = fileURLToPath(new URL('../../../.artifacts', import.meta.url))
  mkdirSync(dir, { recursive: true })
  try {
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
  } catch {
    // Best-effort evidence: a dead page/browser at failure time must not mask the real assertion error.
  }
}

/**
 * The conversation engine's Context key format, restated here rather than
 * imported: these specs live in the Host compiler aggregate, which must not
 * reach the Client plane. The engine's own copy is
 * `conversationContextKey` in ui-conversation; a drift between them makes
 * the key miss its rendered node, so the assertion fails loudly.
 * @param kind - Definition kind.
 * @param id - Definition-local business identity.
 * @returns the engine-owned Context key.
 */
export function conversationContextKey(kind: string, id: string): string {
  return `${kind.length}:${kind}${id}`
}
