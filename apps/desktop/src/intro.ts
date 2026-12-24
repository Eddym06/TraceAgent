/**
 * Launch intro: a page laid over the main window while the Host starts and the
 * application loads under it. The window keeps its own documents and navigation;
 * removing the page reveals whichever document the window shows at that moment.
 * @module
 */

import { WebContentsView, type BrowserWindow } from 'electron'

/** Longest wait for the intro to play, for the application to paint, and for the fade, in milliseconds. */
const PLAY_LIMIT = 10_000
const PAINT_LIMIT = 4_000
const LEAVE_LIMIT = 1_500

/** Resolves in the application page once its text input is on screen. */
const APPLICATION_PAINTED = `new Promise((resolve) => {
  const look = () => {
    if (document.querySelector('#root :is(textarea, [contenteditable="true"], [role="textbox"])') === null) setTimeout(look, 30)
    else requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(true) }) })
  }
  look()
})`

/** The intro shown over one window. */
export interface DesktopIntro {
  /**
   * Fade out once the intro has played and the application has painted.
   * Call it once the window shows the application document.
   * @returns resolves when the intro is gone; it never rejects.
   */
  finish(): Promise<void>
  /** Remove the intro at once, for example to show a startup error. */
  dismiss(): void
}

/** Wait for a page script, a failure of its page, or the limit, whichever comes first. */
async function settled(script: Promise<unknown>, limit: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<void>((resolve) => { timer = setTimeout(resolve, limit) })
  // The intro is decoration: a page that fails to load or run only ends it earlier.
  await Promise.race([script.catch((error: unknown) => { console.warn(error) }), expired])
  clearTimeout(timer)
}

/**
 * Lay the intro over a window and start playing it.
 * @param window - Window to cover; it keeps working underneath.
 * @param url - Address of the intro page.
 * @param backgroundColor - Color painted until the page draws.
 * @returns controls for removing the intro.
 */
export function showIntro(window: BrowserWindow, url: string, backgroundColor: string): DesktopIntro {
  const application = window.webContents
  const view = new WebContentsView({
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  })
  let present = true
  const cover = (): void => {
    const { width, height } = window.getContentBounds()
    // Chromium stops painting a page that is entirely covered, and the application must be painted before the intro leaves.
    view.setBounds({ x: 0, y: 0, width, height: height - 1 })
  }
  const dismiss = (): void => {
    if (!present) return
    present = false
    if (!window.isDestroyed()) {
      window.off('resize', cover)
      window.contentView.removeChildView(view)
    }
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }
  view.setBackgroundColor(backgroundColor)
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  view.webContents.on('will-navigate', (event) => { event.preventDefault() })
  view.webContents.on('render-process-gone', dismiss)
  cover()
  window.on('resize', cover)
  window.once('closed', dismiss)
  window.contentView.addChildView(view)
  const played = settled(
    (async () => {
      await view.webContents.loadURL(url)
      await view.webContents.executeJavaScript('window.traceagentIntro.painted')
      // The page now paints its own canvas over the window, and fading that canvas must reveal the window.
      view.setBackgroundColor('#00000000')
      await view.webContents.executeJavaScript('window.traceagentIntro.played')
    })(),
    PLAY_LIMIT,
  )
  return {
    async finish() {
      await Promise.all([played, settled(application.executeJavaScript(APPLICATION_PAINTED), PAINT_LIMIT)])
      // The window may have closed or failed while the intro played.
      if (!present) return
      await settled(view.webContents.executeJavaScript('window.traceagentIntro.leave()'), LEAVE_LIMIT)
      dismiss()
      if (!application.isDestroyed()) application.focus()
    },
    dismiss,
  }
}
