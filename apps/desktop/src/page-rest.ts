/**
 * Unloads the application page of a window that stays minimized, and brings it back
 * under a picture of itself. Chromium already releases its caches when a window is
 * minimized; the document, its scripts and a long transcript stay until the page goes.
 * @module
 */

import { WebContentsView, type BrowserWindow } from 'electron'

/** How long the window stays minimized before its page is unloaded, and between later attempts, in milliseconds. */
export const REST_AFTER = 60_000
/** How often a resting window looks for Agent work that needs the page's notifications, in milliseconds. */
const WORK_INTERVAL = 30_000
/** Longest wait for the picture, for the application to settle, and for the fade, in milliseconds. */
const PICTURE_LIMIT = 2_000
const SETTLE_LIMIT = 6_000
const LEAVE_LIMIT = 1_000

/**
 * Whether reloading the application page would lose nothing the user can see: the
 * composer is on screen and empty, without attachments, no dialog is open, the columns have their initial
 * widths, the transcript is at its end, and no Agent or job is working.
 */
export const PAGE_MAY_REST = `(() => {
  const composer = document.querySelector('#root [data-composer-input]')
  if (composer === null || !composer.checkVisibility()) return false
  if ((composer.value ?? composer.textContent).trim() !== '') return false
  if (document.querySelector('[data-composer-attachments], [role="dialog"], dialog[open], [data-ta-working]') !== null) return false
  const frame = document.querySelector('[data-rightbar-collapsed]')
  if (frame === null || frame.hasAttribute('data-sidebar-changed')) return false
  return [...document.querySelectorAll('[data-conversation-scroll]')]
    .every(element => element.scrollHeight - element.scrollTop - element.clientHeight < 32)
})()`

/** Resolves in the reloaded page once its composer is shown and its transcript has kept one height for a moment. */
const APPLICATION_SETTLED = `new Promise((resolve) => {
  let height = -1, since = performance.now()
  const look = () => {
    const composer = document.querySelector('#root [data-composer-input]')
    const scroll = document.querySelector('[data-conversation-scroll]')
    const now = scroll === null ? 0 : scroll.scrollHeight
    if (composer === null || now !== height) { height = now; since = performance.now() }
    if (composer !== null && performance.now() - since > 350) requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(true) }) })
    else setTimeout(look, 30)
  }
  look()
})`

/** What the resting page needs from the shell around it. */
export interface PageRestOptions {
  /** Address of the page that shows {@link PageRest.picture}. */
  readonly restingUrl: string
  /** Whether the window shows a healthy application page that no other operation is using. */
  ready(): boolean
  /** Whether any Agent is running. */
  working(): Promise<boolean>
  /** Load an address in the main window. */
  navigate(url: string): Promise<void>
  /** Overrides {@link REST_AFTER}. */
  readonly after?: number
}

/** Rest state of one window. */
export interface PageRest {
  /** PNG of the window as the user left it, while the page rests or returns. */
  readonly picture: Buffer | undefined
}

/** Wait for a page operation, its failure, or the limit. */
async function settled(operation: Promise<unknown>, limit: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<void>((resolve) => { timer = setTimeout(resolve, limit) })
  // The picture is decoration: a page that fails to load or run only removes it earlier.
  await Promise.race([operation.catch((error: unknown) => { console.warn(error) }), expired])
  clearTimeout(timer)
}

/**
 * Unload the page of `window` while it stays minimized and restore it with the window.
 * @param window - Main window.
 * @param options - Shell state and navigation.
 * @returns the rest state, which owns the picture the resting page shows.
 */
export function restWhileMinimized(window: BrowserWindow, options: PageRestOptions): PageRest {
  const contents = window.webContents
  let picture: Buffer | undefined
  let address: string | undefined
  let timer: NodeJS.Timeout | undefined
  /** While set, the window keeps the title of the application page. */
  let titleHeld = false
  const releaseTitle = (): void => {
    if (!titleHeld || window.isDestroyed()) return
    titleHeld = false
    window.setTitle(contents.getTitle())
  }
  const minimized = (): boolean => !window.isDestroyed() && window.isMinimized()
  /** Address to return to, while the window shows the resting page. */
  const resting = (): string | undefined => (
    !contents.isDestroyed() && contents.getURL() === options.restingUrl ? address : undefined
  )
  const later = (task: () => Promise<void>, delay: number): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      task().catch((error: unknown) => {
        console.warn(error)
        if (minimized()) later(rest, options.after ?? REST_AFTER)
      })
    }, delay)
    timer.unref()
  }

  const rest = async (): Promise<void> => {
    const usable = (): boolean => minimized() && options.ready() && !contents.isDevToolsOpened() && !contents.isCurrentlyAudible()
    if (usable() && !await options.working() && await contents.executeJavaScript(PAGE_MAY_REST) === true) {
      const image = await contents.capturePage(undefined, { stayHidden: true })
      // The window may have come back, or the user may have been typing in it, during the capture.
      if (usable() && !image.isEmpty()) {
        picture = image.toPNG()
        address = contents.getURL()
        titleHeld = true
        await options.navigate(options.restingUrl)
        if (minimized()) later(watch, WORK_INTERVAL)
        // Restored before the resting page had loaded, so the restore found nothing to wake.
        else await wake()
        return
      }
    }
    if (minimized()) later(rest, options.after ?? REST_AFTER)
  }

  /** The page announces finished turns and approvals, so it returns as soon as an Agent works. */
  const watch = async (): Promise<void> => {
    if (resting() === undefined || !minimized()) return
    if (!await options.working()) {
      later(watch, WORK_INTERVAL)
      return
    }
    const url = resting()
    if (url === undefined || !minimized()) return
    address = undefined
    await options.navigate(url)
    releaseTitle()
    picture = undefined
    if (minimized()) later(rest, options.after ?? REST_AFTER)
  }

  const wake = async (): Promise<void> => {
    clearTimeout(timer)
    const url = resting()
    if (url === undefined) {
      // Another operation replaced the resting page, for example to report a stopped Host.
      if (address !== undefined && picture !== undefined && !contents.getURL().startsWith(address)) releaseTitle()
      return
    }
    address = undefined
    const view = new WebContentsView({
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
    })
    const cover = (): void => {
      const { width, height } = window.getContentBounds()
      // Chromium stops painting a page that is entirely covered.
      view.setBounds({ x: 0, y: 0, width, height: height - 1 })
    }
    const uncover = (): void => {
      window.off('resize', cover)
      window.off('closed', uncover)
      if (!window.isDestroyed()) window.contentView.removeChildView(view)
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
    view.setBackgroundColor('#00000000')
    cover()
    window.on('resize', cover)
    window.once('closed', uncover)
    window.contentView.addChildView(view)
    try {
      // The resting page keeps showing the same picture until this one covers it.
      await settled(view.webContents.loadURL(options.restingUrl)
        .then(() => view.webContents.executeJavaScript('window.traceagentResting.painted')), PICTURE_LIMIT)
      if (window.isDestroyed()) return
      await options.navigate(url)
      await settled(contents.executeJavaScript(APPLICATION_SETTLED), SETTLE_LIMIT)
      if (window.isDestroyed()) return
      await settled(view.webContents.executeJavaScript('window.traceagentResting.leave()'), LEAVE_LIMIT)
    } finally {
      uncover()
      releaseTitle()
      picture = undefined
    }
    if (!window.isDestroyed() && window.isFocused()) contents.focus()
    if (minimized()) later(rest, options.after ?? REST_AFTER)
  }

  window.on('page-title-updated', (event) => { if (titleHeld) event.preventDefault() })
  window.on('minimize', () => { later(rest, options.after ?? REST_AFTER) })
  window.on('restore', () => { wake().catch((error: unknown) => { console.error(error) }) })
  window.on('closed', () => { clearTimeout(timer) })
  return { get picture() { return picture } }
}
