/**
 * Still pictures of one page for host code that compares two versions of an app: every requested screen is a
 * fresh, clean context, the page is captured from the top at rest, and two pictures are compared pixel by pixel.
 * @module @eddym06/traceagent-tool-browser/src/capture
 */

import type { Browser, BrowserContextOptions, Page } from 'playwright-core'
import { COMPARE_SCRIPT, SETTLE_SCRIPT } from './page/capture-scripts.ts'
import { checkUrl } from './policy.ts'
import type { BrowserPolicy } from './policy.ts'

/** A screen to capture a page at. */
export interface CaptureScreen {
  /** CSS pixels of the viewport. */
  readonly width: number
  readonly height: number
  /** Whether the page sees a touch device with a mobile viewport. */
  readonly mobile: boolean
}

/** One visit to a page. */
export interface CaptureRequest {
  readonly url: string
  readonly screen: CaptureScreen
  /** Tallest picture, in CSS pixels; a longer page is cut. */
  readonly maxHeight: number
  /** A PNG over this size is taken again as JPEG. */
  readonly maxImageBytes: number
  /** Longest wait for the page to load, in milliseconds. */
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

/** A page as it looked, with what a caller needs to judge whether it is the right one. */
export interface PageCapture {
  readonly image: Uint8Array
  readonly mediaType: 'image/png' | 'image/jpeg'
  /** Size of the picture in CSS pixels. */
  readonly width: number
  readonly height: number
  readonly title: string
  /** HTTP status of the document; absent when the server sent none. */
  readonly status?: number
  /** Address after redirects. */
  readonly url: string
  /** Start of the page's visible text. */
  readonly text: string
  /** Uncaught exceptions and console errors, oldest first. */
  readonly errors: readonly string[]
}

/** How two pictures of a page differ. */
export interface ImageDifference {
  /** Share of the pixels that differ, from 0 to 1. */
  readonly changed: number
  /** First differing row from the top, as a share of the taller picture; absent when nothing differs. */
  readonly from?: number
}

/** Longest wait for the network to go quiet once the page loaded; an app that polls never does. */
const QUIET_MS = 4_000
const MAX_ERRORS = 10
const MAX_TEXT = 600

function screenOptions({ width, height, mobile }: CaptureScreen): BrowserContextOptions {
  return {
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    // A phone's text is unreadable at one pixel per point.
    deviceScaleFactor: mobile ? 2 : 1,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  }
}

/** Collect what the page reports as broken, up to {@link MAX_ERRORS}. */
function collectErrors(page: Page): string[] {
  const errors: string[] = []
  const add = (text: string): void => { if (errors.length < MAX_ERRORS) errors.push(text) }
  page.on('pageerror', (error) => { add(error.message) })
  page.on('console', (message) => { if (message.type() === 'error') add(message.text()) })
  return errors
}

/**
 * Open a page in a clean context and take its picture.
 * @param browser - the running Chromium.
 * @param policy - which addresses the page and its resources may reach.
 * @param request - address, screen, and limits.
 * @returns the picture and what identifies the page.
 * @throws when the address is refused, the page does not load, or the signal fires.
 */
export async function capturePage(browser: Browser, policy: BrowserPolicy, request: CaptureRequest): Promise<PageCapture> {
  const refused = checkUrl(request.url, policy)
  if (refused !== undefined) throw new Error(refused)
  request.signal.throwIfAborted()
  const context = await browser.newContext(screenOptions(request.screen))
  const abort = (): void => {
    void context.close().catch(() => {
      // The browser itself already went away, which ends the capture as well.
    })
  }
  request.signal.addEventListener('abort', abort, { once: true })
  try {
    await context.route('**/*', async (route) => {
      const target = route.request()
      const blocked = checkUrl(target.url(), policy, { subresource: !target.isNavigationRequest() })
      await (blocked === undefined ? route.continue() : route.abort('blockedbyclient'))
    })
    const page = await context.newPage()
    const errors = collectErrors(page)
    const response = await page.goto(request.url, { waitUntil: 'load', timeout: request.timeoutMs })
    await page.waitForLoadState('networkidle', { timeout: QUIET_MS }).catch(() => {
      // An app that keeps polling never goes quiet; it is captured as it stands.
    })
    const facts = await page.evaluate<{ height: number; text: string }>(`(${SETTLE_SCRIPT})(${String(request.maxHeight)})`)
    const { width } = request.screen
    const height = Math.max(1, Math.min(request.maxHeight, Math.max(facts.height, request.screen.height)))
    const shot = { fullPage: true, clip: { x: 0, y: 0, width, height }, animations: 'disabled', caret: 'hide' } as const
    let image: Uint8Array = await page.screenshot({ ...shot, type: 'png' })
    let mediaType: PageCapture['mediaType'] = 'image/png'
    if (image.byteLength > request.maxImageBytes) {
      image = await page.screenshot({ ...shot, type: 'jpeg', quality: 80 })
      mediaType = 'image/jpeg'
    }
    const status = response?.status()
    return {
      image, mediaType, width, height, errors,
      title: await page.title(),
      url: page.url(),
      text: facts.text.slice(0, MAX_TEXT),
      ...status === undefined ? {} : { status },
    }
  } catch (error) {
    request.signal.throwIfAborted()
    throw error
  } finally {
    request.signal.removeEventListener('abort', abort)
    await context.close()
  }
}

/**
 * Compare two pictures of a page.
 * @param browser - the running Chromium, whose canvas decodes the pictures.
 * @param before - the first picture.
 * @param after - the second picture.
 * @returns how much differs and where it starts. Rows only one picture has count as different.
 */
export async function compareCaptures(
  browser: Browser,
  before: Pick<PageCapture, 'image' | 'mediaType'>,
  after: Pick<PageCapture, 'image' | 'mediaType'>,
): Promise<ImageDifference> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    const sources = [before, after].map(({ image, mediaType }) => `data:${mediaType};base64,${Buffer.from(image).toString('base64')}`)
    const { changed, from } = await page.evaluate<{ changed: number; from: number }>(`(${COMPARE_SCRIPT})(${JSON.stringify(sources)})`)
    return changed === 0 ? { changed } : { changed, from }
  } finally {
    await context.close()
  }
}
