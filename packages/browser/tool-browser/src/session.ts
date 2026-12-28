/**
 * The browser engine: one shared Chromium process, one isolated context per
 * agent session, tabs with rrweb logs, dialog/download/popup handling, and the
 * perception + action primitives the tools compose.
 * @module @eddym06/traceagent-tool-browser/src/session
 */

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext, CDPSession, Dialog, ElementHandle, Frame, JSHandle, Page } from 'playwright-core'
import { AGENT_SCRIPT } from './page/agent-script.ts'
import { RECORD_BINDING, TabLog, recorderInitScript } from './recorder.ts'
import type { BrowserActionEntry, BrowserStatus, BrowserTabInfo, RecordedEvent } from './contract.ts'
import { collect, diff, elemLine, remember, renderBody, renderDelta, renderHeader } from './observe.ts'
import type { Elem, FrameBases, Memory, Observation, Scope } from './observe.ts'
import { checkUrl } from './policy.ts'
import type { BrowserPolicy } from './policy.ts'
import { METRICS_SCRIPT } from './metrics.ts'
import { AUDIO_TAP_SCRIPT } from './page/audio-tap.ts'
import { viewerMute } from './page/viewer-mute.ts'
import { TabTraffic, pageErrorEntry } from './traffic.ts'
import type { HumanAction } from './human-actions.ts'
import { makeGrid, pointIn, regionOf } from './grid.ts'
import { awaitNavigation } from './navigation.ts'
import type { NavigationExpectation, NavigationWatch } from './navigation.ts'
import type { Grid } from './grid.ts'
import { capturePage, compareCaptures } from './capture.ts'
import type { CaptureRequest, ImageDifference, PageCapture } from './capture.ts'

/**
 * The element behind one evaluated handle, or nothing when the value is not an element.
 *
 * Playwright declares `asElement` as always answering an element while it
 * answers nothing for a primitive handle, so the union is named here once.
 * @param handle - the evaluated handle, absent when evaluation failed.
 * @returns the element handle, or `null` when there is none.
 */
function elementHandleOf(handle: JSHandle | undefined): ElementHandle | null {
  return handle?.asElement() ?? null
}

/** Everything a deployment can tune. */
export interface BrowserConfig extends BrowserPolicy {
  /** Run without a visible window. Default true; the live view lives in the app. */
  readonly headless?: boolean
  /** Path of a Chrome/Chromium/Edge executable; otherwise the bundled or an installed one is found. */
  readonly executablePath?: string
  readonly viewport?: { readonly width: number; readonly height: number }
  /** Close a session's browser after this long without a tool call. */
  readonly idleMs?: number
  /** How many closed sessions keep their last recording for the viewer. */
  readonly endedSessionsKept?: number
  /** Milliseconds the agent cursor glides before each click, so the action can be followed. */
  readonly paceMs?: number
  /** Blank every typed character in the recording, not only passwords. */
  readonly maskAllInputs?: boolean
  /** Root directory for recordings and downloads; recording to disk is skipped when absent. */
  readonly dataDir?: string
  /** Most bytes of rrweb events kept in memory per tab. */
  readonly memoryBudgetBytes?: number
  /** Keep cookies and logins in this directory between sessions instead of starting each session clean. */
  readonly profileDir?: string
}

const NAV_TIMEOUT = 30_000

const ACTION_TIMEOUT = 6_000

/**
 * Sleep that a caller can cancel.
 * @param ms - duration in milliseconds.
 * @param signal - aborts the work when signalled.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

/**
 * Playwright defaults the browser drops: `--enable-automation` shows the "controlled by automated software" bar and
 * sets flags sites read; `--mute-audio` (added when headless) keeps the page from sounding on the machine's speakers,
 * where the viewer's sound button is what silences it.
 */
const IGNORED_DEFAULT_ARGS = ['--enable-automation', '--mute-audio']

const LAUNCH_ARGS = ['--no-first-run', '--no-default-browser-check', '--disable-features=Translate,MediaRouter', '--disable-blink-features=AutomationControlled']

/** Which way of starting Chromium worked, and the version that came up. */
export interface BrowserEngine {
  /** `custom` is a configured executable; `playwright` is the Chromium Playwright installs; the others are installed browsers. */
  readonly via: 'custom' | 'playwright' | 'chrome' | 'msedge'
  /** The version string Chromium reports, such as `154.0.7000.0`. */
  readonly version?: string
}

/**
 * Try each way of starting Chromium in turn: the configured executable, then an installed Chrome or Edge (a real
 * browser build, whose headless mode reports itself like Chrome), then the Chromium Playwright installs.
 */
async function firstThatLaunches<T>(
  config: BrowserConfig,
  launch: (attempt: Record<string, unknown>) => Promise<T>,
  started?: (via: BrowserEngine['via']) => void,
): Promise<T> {
  const attempts: Array<Record<string, unknown>> = []
  const executablePath = config.executablePath ?? process.env.TRACEAGENT_BROWSER_EXECUTABLE
  if (executablePath !== undefined && executablePath !== '') attempts.push({ executablePath })
  attempts.push({ channel: 'chrome' }, { channel: 'msedge' }, {})
  const errors: string[] = []
  for (const attempt of attempts) {
    try {
      const launched = await launch(attempt)
      started?.('executablePath' in attempt ? 'custom' : attempt.channel === 'chrome' ? 'chrome' : attempt.channel === 'msedge' ? 'msedge' : 'playwright')
      return launched
    } catch (error: unknown) {
      errors.push(error instanceof Error ? error.message.split('\n')[0] ?? '' : String(error))
    }
  }
  throw new Error(`No Chromium-based browser could be started. Install Google Chrome or Microsoft Edge, or run "npx playwright-core install chromium". Tried: ${errors.join(' | ')}`)
}

async function launchBrowser(config: BrowserConfig, started: (via: BrowserEngine['via']) => void): Promise<Browser> {
  const { chromium } = await import('playwright-core')
  const headless = config.headless !== false
  const options = { headless, args: LAUNCH_ARGS, ignoreDefaultArgs: IGNORED_DEFAULT_ARGS }
  return await firstThatLaunches(config, async attempt => await chromium.launch({ ...options, ...attempt }), started)
}

/**
 * The user's own language and region (such as `es-ES`), so pages and Accept-Language match the person using the browser.
 * @returns the user's own language and region (such as `es-ES`), so pages and Accept-Language match the person using the browser.
 */
export function systemLocale(): string {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale
    return Intl.getCanonicalLocales(locale)[0] ?? 'en-US'
  } catch {
    return 'en-US'
  }
}

/** The browser context options every session shares; the user agent is added where the browser version is known. */
function contextOptions(config: BrowserConfig): { viewport: { width: number; height: number }; deviceScaleFactor: number; locale: string; acceptDownloads: boolean; serviceWorkers: 'block' } {
  return {
    viewport: { width: config.viewport?.width ?? 1280, height: config.viewport?.height ?? 800 },
    deviceScaleFactor: 1,
    locale: systemLocale(),
    acceptDownloads: true,
    serviceWorkers: 'block',
  }
}

function hostOf(url: string): string | undefined {
  try { return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase() || undefined } catch { return undefined }
}

/**
 * A persistent context cannot take a user agent before the browser version is known, and headless Chrome
 * otherwise announces itself as "HeadlessChrome" in it. Give each page the ordinary Chrome string.
 */
async function dropHeadlessMarker(context: BrowserContext, version: string | undefined): Promise<void> {
  if (version === undefined) return
  const userAgent = userAgentFor(version)
  const acceptLanguage = systemLocale()
  // Without client hints a Chrome that sent none would stand out, so keep them in step with the string.
  const major = version.split('.')[0] ?? '130'
  const brands = [{ brand: 'Not.A/Brand', version: '99' }, { brand: 'Chromium', version: major }, { brand: 'Google Chrome', version: major }]
  const userAgentMetadata = {
    brands,
    fullVersionList: brands.map(({ brand }) => ({ brand, version: brand === 'Not.A/Brand' ? '99.0.0.0' : version })),
    fullVersion: version,
    platform: process.platform === 'darwin' ? 'macOS' : process.platform === 'linux' ? 'Linux' : 'Windows',
    platformVersion: '10.0.0',
    architecture: 'x86',
    model: '',
    mobile: false,
  }
  const patch = async (page: Page): Promise<void> => {
    try {
      const cdp = await context.newCDPSession(page)
      await cdp.send('Network.setUserAgentOverride', { userAgent, acceptLanguage, userAgentMetadata })
    } catch { /* a page that closed first needs no override */ }
  }
  context.on('page', (page) => { void patch(page) })
  await Promise.all(context.pages().map(patch))
}

function userAgentFor(version: string): string {
  const major = version.split('.')[0] ?? '130'
  const platform = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : process.platform === 'linux' ? 'X11; Linux x86_64' : 'Windows NT 10.0; Win64; x64'
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

/** One tab. */
export class Tab {
  /** Console, network and action log for this tab. */
  readonly log: TabLog
  /** Elements from the last observation, keyed by their id. */
  elems: ReadonlyMap<number, Elem> = new Map()
  /** What the last observation saw, for the next delta. */
  memory: Memory | undefined
  /** Element-id bases per frame. */
  readonly bases: FrameBases = new WeakMap()
  /** Next frame number to hand out. */
  readonly frameCounter: { next: number } = { next: 1 }
  /** One-line notices (dialogs, downloads, console errors) to show with the next result. */
  readonly notes: string[] = []
  /** Bounded console and request records for this tab. */
  readonly traffic: TabTraffic = new TabTraffic()
  /** The last observation shown to the agent. */
  lastObservation: Observation | undefined
  /** The page title. */
  title: string = ''
  /** A JavaScript dialog the page opened and nobody answered yet. */
  pendingDialog: Dialog | undefined
  /** The action in flight, with its timeline number and start time. */
  pendingAction: { readonly seq: number; readonly started: number } | undefined
  private readonly dialogWaiters = new Set<(dialog: Dialog) => void>()
  /** The coordinate grid drawn over the page, if one is shown. */
  grid: Grid | undefined

  constructor(readonly id: string, readonly page: Page, log: TabLog) {
    this.log = log
  }

  /** The page's main frame. */
  get main(): Frame { return this.page.mainFrame() }

  /**
   * Keep a JavaScript dialog available for the model's next browser action.
   * @param dialog - dialog the page opened.
   */
  captureDialog(dialog: Dialog): void {
    this.pendingDialog = dialog
    for (const wake of [...this.dialogWaiters]) wake(dialog)
  }

  /**
   * Resolve when this page opens a JavaScript dialog, or return immediately if one is already open.
   * @param signal - aborts the work when signalled.
   * @returns resolves with the open dialog, or `undefined` when the wait is aborted.
   */
  waitForDialog(signal: AbortSignal): Promise<Dialog | undefined> {
    if (this.pendingDialog !== undefined) return Promise.resolve(this.pendingDialog)
    return new Promise((resolve) => {
      const finish = (dialog?: Dialog): void => {
        this.dialogWaiters.delete(wake)
        signal.removeEventListener('abort', abort)
        resolve(dialog)
      }
      const wake = (dialog: Dialog): void => { finish(dialog) }
      const abort = (): void => { finish() }
      this.dialogWaiters.add(wake)
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  /**
   * Accept, dismiss, or answer the pending browser dialog.
   * @param action - whether to accept or dismiss.
   * @param promptText - text to type into a prompt dialog.
   */
  async resolveDialog(action: 'accept' | 'dismiss', promptText?: string): Promise<void> {
    const dialog = this.pendingDialog
    if (dialog === undefined) throw new Error('There is no browser dialog waiting for a decision.')
    this.pendingDialog = undefined
    if (action === 'dismiss') await dialog.dismiss()
    else await dialog.accept(promptText)
  }

  private cdpSession: CDPSession | undefined

  /**
   * A DevTools session, opened on first use; regions are captured through it at a higher scale.
   * @returns resolves with this tab's DevTools session.
   */
  async cdp(): Promise<CDPSession> {
    this.cdpSession ??= await this.page.context().newCDPSession(this.page)
    return this.cdpSession
  }

  /**
   * Take and clear pending notices.
   * @returns the pending notices, oldest first.
   */
  drainNotes(): string[] { return this.notes.splice(0, this.notes.length) }

  /**
   * Wait until navigation has finished and the DOM stops changing.
   *
   * The navigation wait follows {@link awaitNavigation}; the DOM-quiet wait follows it.
   * @param signal - cancels the wait.
   * @param expectation - how likely the action is to load another document.
   * @param watch - reports whether a navigation started or committed.
   */
  async settle(signal: AbortSignal, expectation: NavigationExpectation, watch: NavigationWatch): Promise<void> {
    await awaitNavigation(signal, expectation, watch)
    const { navigated } = watch
    for (let attempt = 0; attempt < 3 && !signal.aborted; attempt++) {
      if (navigated()) {
        await this.page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => undefined)
        await this.page.waitForLoadState('load', { timeout: 6_000 }).catch(() => undefined)
      }
      try {
        await this.main.evaluate('window.__ta ? window.__ta.quiet(220, 1600) : true')
        return
      } catch {
        await sleep(100, signal)
      }
    }
  }

  /**
   * Distill the page and remember its ids.
   * @returns the observation, or undefined if the page has no script (about:blank, error pages).
   */
  async observe(): Promise<Observation | undefined> {
    const obs = await collect(this.main, this.bases, this.frameCounter)
    if (obs !== undefined) {
      this.elems = obs.elems
      this.lastObservation = obs
      this.title = obs.title
      this.grid = makeGrid(obs.vw, obs.vh)
    }
    return obs
  }

  /**
   * Full page text for the model.
   * @param scope - how much of the page to print.
   * @param maxChars - size budget.
   * @param tabs - tab counts for the header.
   * @returns resolves with the full page text.
   */
  async fullView(scope: Scope, maxChars: number, tabs: { count: number; active: number }): Promise<string> {
    const obs = await this.observe()
    if (obs === undefined) return this.blankView()
    this.memory = remember(obs)
    const body = renderBody(obs, { scope, maxChars })
    return `${renderHeader(obs, tabs)}\n${UNTRUSTED_OPEN}\n${body === '' ? '(no visible content or controls)' : body}\n${UNTRUSTED_CLOSE}`
  }

  /**
   * What an action changed: a delta when the same page merely updated, the full
   * view when the page changed for real.
   * @param tabs - open tab count and the active index.
   * @param maxChars - longest text to return, in characters.
   * @returns resolves with the delta or the full view.
   */
  async afterAction(tabs: { count: number; active: number }, maxChars: number): Promise<string> {
    const obs = await this.observe()
    if (obs === undefined) return this.blankView()
    const change = diff(obs, this.memory)
    this.memory = remember(obs)
    if (change.major) {
      const body = renderBody(obs, { scope: 'viewport', maxChars })
      return `${renderHeader(obs, tabs)}\n${UNTRUSTED_OPEN}\n${body === '' ? '(no visible content or controls)' : body}\n${UNTRUSTED_CLOSE}`
    }
    const focus = obs.focusId === undefined ? undefined : obs.elems.get(obs.focusId)
    const header = `${obs.title === '' ? obs.url : `${obs.title} — ${obs.url}`}${obs.modal ? '\nA dialog is open.' : ''}${focus === undefined ? '' : `\nFocus: ${elemLine(focus)}`}`
    return `${header}\n${UNTRUSTED_OPEN}\n${renderDelta(change)}\n${UNTRUSTED_CLOSE}\n(browser_observe shows the whole screen)`
  }

  private blankView(): string {
    return `URL: ${this.page.url()}\nThe page has nothing to show yet (blank or an error page). Use browser_navigate.`
  }

  /**
   * Resolve an id from the last observation to a live element.
   * @param id - the number shown as `[id]`.
   * @returns resolves with the live element and its observed description.
   */
  async element(id: number): Promise<{ handle: ElementHandle; elem: Elem }> {
    let elem = this.elems.get(id)
    if (elem === undefined) {
      throw new Error(`There is no element [${String(id)}] in the latest view. Call browser_observe and use the numbers it shows.`)
    }
    let handle = elementHandleOf(await elem.frame.evaluateHandle(`window.__ta.resolve(${String(elem.uid)})`).catch(() => undefined))
    if (handle === null && this.lastObservation?.url === this.page.url()) {
      const previous = elem
      await this.observe()
      const candidates = [...this.elems.values()].filter(candidate =>
        candidate.frame === previous.frame && candidate.fingerprint === previous.fingerprint,
      )
      const refreshed = candidates.length === 1 ? candidates[0] : undefined
      if (refreshed !== undefined) {
        elem = refreshed
        handle = elementHandleOf(await elem.frame.evaluateHandle(`window.__ta.resolve(${String(elem.uid)})`).catch(() => undefined))
        if (handle !== null) this.notes.push(`Target [${String(id)}] was refreshed as [${String(elem.id)}] after the page changed.`)
      }
    }
    if (handle === null) throw new Error(`Element [${String(id)}] changed or disappeared. Observe the page and choose a current element.`)
    return { handle, elem }
  }

  /**
   * Glide the agent cursor to a target so the action is visible in the live view.
   * @param x - horizontal position in CSS pixels.
   * @param y - vertical position in CSS pixels.
   * @param box - bounding box of the target, if known.
   * @param label - short text shown to the user.
   * @param paceMs - how long the movement takes, in milliseconds; the wait is skipped when no live view is open.
   * @param signal - aborts the work when signalled.
   */
  async showPointer(
    x: number,
    y: number,
    box: { x: number; y: number; w: number; h: number } | undefined,
    label: string,
    paceMs: number,
    signal: AbortSignal,
  ): Promise<void> {
    if (paceMs <= 0) return
    await this.main.evaluate(`window.__ta && window.__ta.pointer(${String(Math.round(x))},${String(Math.round(y))},${JSON.stringify(box ?? null)},${JSON.stringify(label)})`).catch(() => undefined)
    // The cursor still shows in the recording, but only a live viewer needs the action held back until it arrives.
    if (this.log.watched()) await sleep(paceMs, signal)
  }

  /**
   * Show a click ripple at a point on the page.
   * @param x - horizontal position in CSS pixels.
   * @param y - vertical position in CSS pixels.
   */
  async showRipple(x: number, y: number): Promise<void> {
    await this.main.evaluate(`window.__ta && window.__ta.ripple(${String(Math.round(x))},${String(Math.round(y))})`).catch(() => undefined)
  }
}

/** Marks around page-controlled text so it is read as data, not instructions. */
export const UNTRUSTED_OPEN = '<page_content untrusted="true">'
/** Closing tag around page text shown to the agent. */
export const UNTRUSTED_CLOSE = '</page_content>'

/** One agent's browser: an isolated context and its tabs. */
export class BrowserSession {
  /** Open tabs, keyed by tab id. */
  readonly tabs: Map<string, Tab> = new Map<string, Tab>()
  /** The tab the agent is working in. */
  active: Tab | undefined
  /** Timeline of the agent's browser actions. */
  readonly actions: BrowserActionEntry[] = []
  /** Hosts a tab's main frame has loaded, for the approval review of navigations to new hosts. */
  readonly visitedHosts: Set<string> = new Set<string>()
  private seq = 0
  private tabSeq = 0
  private muted = false
  private idleTimer: NodeJS.Timeout | undefined
  /** Size of each tab's viewport in pixels. */
  readonly viewport: { width: number; height: number }

  constructor(
    readonly id: string,
    readonly context: BrowserContext,
    private readonly config: BrowserConfig,
    private readonly dir: string | undefined,
    private readonly onIdle: (session: BrowserSession) => void,
  ) {
    this.viewport = { width: config.viewport?.width ?? 1280, height: config.viewport?.height ?? 800 }
  }

  /** Wire context-level events. Called once after construction. */
  async init(): Promise<void> {
    await this.context.exposeBinding(RECORD_BINDING, (source, json: string) => {
      const tab = this.tabFor(source.page)
      if (tab === undefined) return
      try { tab.log.push(JSON.parse(json) as RecordedEvent[]) } catch { /* malformed batch from a hostile page */ }
    })
    await this.context.addInitScript(AGENT_SCRIPT)
    await this.context.addInitScript(recorderInitScript({ maskAllInputs: this.config.maskAllInputs === true }))
    await this.context.addInitScript(METRICS_SCRIPT)
    await this.context.addInitScript(AUDIO_TAP_SCRIPT)
    await this.context.route('**/*', async (route) => {
      const request = route.request()
      const reason = checkUrl(request.url(), this.config, { subresource: !request.isNavigationRequest() })
      if (reason !== undefined) { await route.abort('blockedbyclient').catch(() => undefined); return }
      await route.continue().catch(() => undefined)
    })
    this.context.on('page', (page) => { this.register(page) })
    // A persistent profile starts with a blank tab that no 'page' event announces.
    for (const page of this.context.pages()) this.register(page)
    this.touch()
  }

  private tabFor(page: Page | null): Tab | undefined {
    if (page === null) return undefined
    for (const tab of this.tabs.values()) if (tab.page === page) return tab
    return undefined
  }

  private register(page: Page): Tab {
    const id = `t${String(++this.tabSeq)}`
    const log = new TabLog(id, this.dir === undefined ? undefined : join(this.dir, 'rec'), this.config.memoryBudgetBytes ?? 24 * 1024 * 1024, 200 * 1024 * 1024)
    const tab = new Tab(id, page, log)
    this.tabs.set(id, tab)
    this.active = tab
    page.setDefaultTimeout(ACTION_TIMEOUT)
    page.setDefaultNavigationTimeout(NAV_TIMEOUT)
    page.on('dialog', (dialog) => {
      tab.captureDialog(dialog)
    })
    page.on('download', (download) => {
      const name = download.suggestedFilename()
      const target = join(this.dir ?? '.', 'downloads', name)
      if (this.dir !== undefined) {
        mkdirSync(join(this.dir, 'downloads'), { recursive: true })
        void download.saveAs(target).then(() => { tab.notes.push(`Downloaded ${name} to ${target}`) }).catch(() => { tab.notes.push(`Download of ${name} failed`) })
      } else {
        tab.notes.push(`A download (${name}) was blocked: no data directory configured.`)
        void download.cancel().catch(() => undefined)
      }
    })
    page.on('pageerror', (error) => {
      const entry = pageErrorEntry(error)
      tab.traffic.log(entry.level, entry.text)
      if (tab.notes.length < 6) tab.notes.push(`Page error: ${error.message.slice(0, 160)}`)
    })
    page.on('console', (message) => {
      const location = message.location()
      tab.traffic.log(message.type(), message.text(), { url: location.url, line: location.lineNumber })
    })
    page.on('request', (request) => { tab.traffic.begin(request) })
    page.on('response', (response) => { tab.traffic.settle(response) })
    page.on('requestfailed', (request) => { tab.traffic.fail(request, request.failure()?.errorText ?? '') })
    page.on('domcontentloaded', () => {
      if (this.muted) void this.applyMute(page, true)
    })
    if (this.muted) void this.applyMute(page, true)
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return
      tab.log.annotate('ta:nav', { url: frame.url() })
      const host = hostOf(frame.url())
      if (host !== undefined) this.visitedHosts.add(host)
    })
    page.on('close', () => {
      tab.log.close()
      this.tabs.delete(id)
      if (this.active === tab) this.active = [...this.tabs.values()].at(-1)
    })
    return tab
  }

  /**
   * The active tab, opening a first one when the session has none.
   * @returns resolves with the active tab.
   */
  async tab(): Promise<Tab> {
    this.touch()
    if (this.active !== undefined && !this.active.page.isClosed()) return this.active
    const page = await this.context.newPage()
    return this.tabFor(page) ?? this.register(page)
  }

  /**
   * Open a new tab and make it active.
   * @returns resolves with the new tab.
   */
  async newTab(): Promise<Tab> {
    this.touch()
    const page = await this.context.newPage()
    const tab = this.tabFor(page) ?? this.register(page)
    this.active = tab
    return tab
  }

  /** Register pages that opened during the last action before returning its result. */
  syncPages(): void {
    for (const page of this.context.pages()) {
      if (this.tabFor(page) === undefined) this.register(page)
    }
  }

  /** Reset the idle timer. */
  touch(): void {
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer)
    const idle = this.config.idleMs ?? 10 * 60_000
    this.idleTimer = setTimeout(() => { this.onIdle(this) }, idle)
    this.idleTimer.unref()
  }

  private controlUntil = 0
  private human: HumanAction[] = []

  /** Whether the user is driving this browser right now; the agent's tools wait until they hand it back. */
  get userControl(): boolean { return Date.now() < this.controlUntil }

  /**
   * The user takes the browser, or gives it back. A hold lapses on its own once the viewer stops
   * confirming it, so a closed tab cannot leave the agent locked out.
   * @param on - `true` to take it (also renews a hold), `false` to hand it back.
   */
  setUserControl(on: boolean): void {
    this.controlUntil = on ? Date.now() + USER_CONTROL_MS : 0
    this.touch()
  }

  /**
   * Carry out one thing the user did in the viewer, on the page the agent is looking at.
   * @param input - a click, scroll, typed text, or key press in the page's own coordinates.
   * @returns `'busy'` without acting while one of the agent's own actions is running.
   */
  async userInput(input: UserInput): Promise<'busy' | 'done'> {
    if (this.actions.some(action => action.state === 'running')) return 'busy'
    const tab = await this.tab()
    this.setUserControl(true)
    const { page } = tab
    const label = describeUserInput(input)
    const seq = input.kind === 'scroll' ? undefined : this.beginAction('user_input', label, tab)
    const started = Date.now()
    try {
      switch (input.kind) {
        case 'click':
          await page.mouse.click(input.x, input.y, { button: input.button ?? 'left', clickCount: input.clicks ?? 1 })
          break
        case 'scroll':
          await page.mouse.move(input.x, input.y)
          await page.mouse.wheel(input.dx, input.dy)
          break
        case 'type':
          await page.keyboard.type(input.text)
          break
        case 'press':
          await page.keyboard.press(input.key)
          break
      }
    } catch (error) {
      if (seq !== undefined) this.finishAction(seq, 'error', Date.now() - started, tab, error instanceof Error ? error.message : String(error))
      throw error
    }
    if (seq !== undefined) this.finishAction(seq, 'done', Date.now() - started, tab)
    this.recordHuman(input, label, tab)
    return 'done'
  }

  /**
   * Run browser history navigation or reload on behalf of the viewer toolbar.
   * @param action - `'back'`, `'forward'`, or `'reload'`.
   * @returns `'busy'` without acting while one of the agent's own actions is running.
   */
  async navigateAction(action: 'back' | 'forward' | 'reload'): Promise<'busy' | 'done'> {
    if (this.actions.some(item => item.state === 'running')) return 'busy'
    const tab = await this.tab()
    const { page } = tab
    const started = Date.now()
    const seq = this.beginAction('user_nav', action, tab)
    try {
      if (action === 'back') await page.goBack({ waitUntil: 'domcontentloaded' })
      else if (action === 'forward') await page.goForward({ waitUntil: 'domcontentloaded' })
      else await page.reload({ waitUntil: 'domcontentloaded' })
    } catch (error) {
      this.finishAction(seq, 'error', Date.now() - started, tab, error instanceof Error ? error.message : String(error))
      throw error
    }
    this.finishAction(seq, 'done', Date.now() - started, tab)
    return 'done'
  }

  /**
   * Mute or unmute playing media elements across every open tab in this session.
   * @param muted - `true` to mute all `<audio>`/`<video>` elements, `false` to restore elements muted by this toggle.
   * @returns `'done'` once open tabs have been updated.
   */
  async setMuted(muted: boolean): Promise<'done'> {
    this.muted = muted
    await Promise.all(Array.from(this.tabs.values(), async (tab) => { await this.applyMute(tab.page, muted) }))
    return 'done'
  }

  /**
   * Apply the viewer's mute state to one page: every `<audio>` and `<video>` element now in it, and (while muted)
   * every element that starts playing later, through a capturing `play` listener on the document.
   * @param page - the tab's page.
   * @param muted - the state to apply.
   */
  private async applyMute(page: Page, muted: boolean): Promise<void> {
    try {
      await page.evaluate(viewerMute, muted)
    } catch {
      // Ignore tabs that closed or navigated mid-evaluation; a navigation reapplies the state on its own.
    }
  }

  /**
   * Whether viewer audio muting is currently active for this session.
   * @returns `true` when muted.
   */
  isMuted(): boolean {
    return this.muted
  }

  /**
   * Inspect the DOM element at page coordinates `(x, y)` for viewer element selection.
   * @param x - horizontal coordinate in page CSS pixels.
   * @param y - vertical coordinate in page CSS pixels.
   * @returns `'busy'` while an agent action is running, or the inspected element summary.
   */
  async inspectAt(x: number, y: number): Promise<'busy' | { readonly element: InspectedElement | null }> {
    if (this.actions.some(item => item.state === 'running')) return 'busy'
    const tab = await this.tab()
    const element = await tab.page.evaluate(({ px, py }) => {
      const target = document.elementFromPoint(px, py)
      if (target === null) return null
      const rect = target.getBoundingClientRect()
      const tag = target.tagName.toLowerCase()
      const id = target.id || ''
      const classes = Array.from(target.classList).slice(0, 4)
      const buildSelector = (el: Element): string => {
        if (el.id) return `#${CSS.escape(el.id)}`
        const parts: string[] = []
        let cur: Element | null = el
        for (let depth = 0; cur !== null && depth < 4 && cur.tagName !== 'HTML'; depth += 1) {
          const current: Element = cur
          if (current.id) { parts.unshift(`#${CSS.escape(current.id)}`); break }
          let part = current.tagName.toLowerCase()
          const cls = Array.from(current.classList).slice(0, 2)
          if (cls.length > 0) part += cls.map(c => `.${CSS.escape(c)}`).join('')
          const parent: Element | null = current.parentElement
          if (parent !== null) {
            const siblings = Array.from(parent.children).filter(child => child.tagName === current.tagName)
            if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`
          }
          parts.unshift(part)
          cur = parent
        }
        return parts.join(' > ')
      }
      const rawText = target.textContent.replace(/\s+/g, ' ').trim()
      const text = rawText.length > 120 ? `${rawText.slice(0, 120)}…` : rawText
      const rawHtml = target.outerHTML
      const html = rawHtml.length > 320 ? `${rawHtml.slice(0, 320)}…` : rawHtml
      return {
        tag,
        id,
        classes,
        selector: buildSelector(target),
        text,
        html,
        rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      }
    }, { px: x, py: y })
    return { element }
  }

  /**
   * Keep one interaction for the agent's next report.
   * @param input - what the user did.
   * @param label - one-line description already shown in the timeline.
   * @param tab - tab the interaction landed on.
   */
  private recordHuman(input: UserInput, label: string, tab: Tab): void {
    this.human.push({
      kind: input.kind,
      detail: label,
      ...input.kind === 'type' ? { chars: input.text.length } : {},
      ...input.kind === 'press' ? { key: input.key } : {},
      url: tab.page.url(),
    })
    if (this.human.length > 50) this.human.splice(0, this.human.length - 50)
  }

  /**
   * Take the interactions recorded since the last report.
   * @returns interactions oldest first; the buffer starts empty again.
   */
  drainHuman(): readonly HumanAction[] {
    const list = this.human
    this.human = []
    return list
  }

  /**
   * Add an action as soon as it starts so the viewer can show work in progress.
   * @param tool - tool that ran the action.
   * @param label - short text shown to the user.
   * @param tab - browser tab the action ran in.
   * @returns the sequence number of the new timeline entry.
   */
  beginAction(tool: string, label: string, tab: Tab): number {
    this.seq += 1
    const entry: BrowserActionEntry = {
      seq: this.seq, time: Date.now(), tool, label, ok: true, ms: 0, tabId: tab.id, state: 'running',
      url: tab.page.url(),
    }
    this.actions.push(entry)
    if (this.actions.length > 300) this.actions.splice(0, this.actions.length - 300)
    tab.log.annotate('ta:action', entry)
    return entry.seq
  }

  /**
   * Finish a timeline entry after the page reports the action result.
   * @param seq - sequence number of the entry.
   * @param state - final state of the action.
   * @param ms - duration in milliseconds.
   * @param tab - browser tab the action ran in.
   * @param detail - extra detail shown with the entry.
   */
  finishAction(seq: number, state: 'waiting' | 'done' | 'unchanged' | 'error', ms: number, tab: Tab | undefined, detail?: string): void {
    const index = this.actions.findIndex(action => action.seq === seq)
    const previous = this.actions[index]
    if (previous === undefined) return
    const entry: BrowserActionEntry = {
      ...previous,
      ok: state !== 'error',
      ms,
      state,
      ...detail === undefined ? {} : { detail },
      ...tab === undefined ? {} : { url: tab.page.url(), tabId: tab.id },
    }
    this.actions[index] = entry
    tab?.log.annotate('ta:action', entry)
  }

  /**
   * Count the open tabs.
   * @returns how many tabs are open and the index of the active one.
   */
  tabCounts(): { count: number; active: number } {
    const list = [...this.tabs.values()]
    return { count: list.length, active: this.active === undefined ? 0 : list.indexOf(this.active) + 1 }
  }

  /**
   * Describe the session for the status view.
   * @returns the session's status.
   */
  status(): BrowserStatus {
    const tabs: BrowserTabInfo[] = [...this.tabs.values()].map(tab => ({
      id: tab.id, url: tab.page.url(), title: tab.title, active: tab === this.active,
    }))
    return { open: tabs.length > 0, activeTabId: this.active?.id, tabs, actions: this.actions.slice(-60), viewport: this.viewport }
  }

  /**
   * What stays visible once this browser closes. Read it before {@link close}:
   * closing the context drops every tab.
   * @returns the final status and each tab's recording.
   */
  ended(): EndedBrowserSession {
    return {
      status: { ...this.status(), open: false, ended: true },
      logs: new Map([...this.tabs.values()].map(tab => [tab.id, tab.log])),
    }
  }

  /** Close every tab and the browser context. */
  async close(): Promise<void> {
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer)
    for (const tab of this.tabs.values()) tab.log.close()
    await this.context.close().catch(() => undefined)
  }
}

/** How long the user's hold on the browser lasts without the viewer confirming it. */
const USER_CONTROL_MS = 20_000

/** One thing the user did in the viewer, in the page's own coordinates and key names. */
export type UserInput =
  | { readonly kind: 'click'; readonly x: number; readonly y: number; readonly button?: 'left' | 'right' | 'middle'; readonly clicks?: number }
  | { readonly kind: 'scroll'; readonly x: number; readonly y: number; readonly dx: number; readonly dy: number }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'press'; readonly key: string }

/** Summary of a DOM element picked by the user inside the live viewer. */
export interface InspectedElement {
  readonly tag: string
  readonly id: string
  readonly classes: readonly string[]
  readonly selector: string
  readonly text: string
  readonly html: string
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}

/** The timeline line for a user input: what was done, never the text typed (it may be a password). */
function describeUserInput(input: UserInput): string {
  switch (input.kind) {
    case 'click': return `You clicked at ${Math.round(input.x)}, ${Math.round(input.y)}`
    case 'scroll': return 'You scrolled'
    case 'type': return `You typed ${input.text.length} character${input.text.length === 1 ? '' : 's'}`
    case 'press': return `You pressed ${input.key}`
  }
}

/** The file beside a session's recordings that holds its final status, so a restart can still show it. */
const ENDED_FILE = 'ended.json'

/** The last state of a closed session: enough for the viewer to show and replay what the agent did. */
export interface EndedBrowserSession {
  readonly status: BrowserStatus
  /** Recordings by tab id. Closed logs still answer {@link TabLog.pull} and {@link TabLog.history}. */
  readonly logs: ReadonlyMap<string, TabLog>
}

/** The agent session whose browser runs on the persistent profile. */
interface ProfileHolder {
  readonly sessionId: string
  readonly context: Promise<BrowserContext>
  /** Settles when the holder's browser has closed; set once it starts closing. */
  closed?: Promise<void>
}

/** The shared Chromium process and its per-agent sessions. */
export class BrowserManager {
  private browser: Promise<Browser> | undefined
  /** Browser sessions, keyed by agent session id. */
  readonly sessions: Map<string, BrowserSession> = new Map<string, BrowserSession>()
  private readonly endedSessions = new Map<string, EndedBrowserSession>()
  private closing = false
  private launchedVia: BrowserEngine['via'] | undefined
  private launchedVersion: string | undefined
  /** Set from the launch of the profile's browser until it has closed. */
  private profileHolder: ProfileHolder | undefined
  /** Captures and session openings under way, which keep a browser without sessions open. */
  private holds = 0

  constructor(readonly config: BrowserConfig) {}

  /**
   * The browser this process started most recently, or `undefined` before the first one.
   * @returns the browser this process started most recently, or `undefined` before the first one.
   */
  engine(): BrowserEngine | undefined {
    if (this.launchedVia === undefined) return undefined
    return { via: this.launchedVia, ...this.launchedVersion === undefined ? {} : { version: this.launchedVersion } }
  }

  /**
   * The session for an agent, creating it (and launching Chromium) on first use.
   * @param sessionId - the agent session id.
   * @returns resolves with the agent's browser session.
   */
  async session(sessionId: string): Promise<BrowserSession> {
    const existing = this.sessions.get(sessionId)
    if (existing !== undefined) { existing.touch(); return existing }
    this.holds += 1
    try {
      return await this.openSession(sessionId)
    } finally {
      this.holds -= 1
    }
  }

  private async openSession(sessionId: string): Promise<BrowserSession> {
    const profileDir = this.config.profileDir
    const context = profileDir === undefined ? await this.isolatedContext() : await this.profileContext(sessionId, profileDir)
    const dir = this.sessionDir(sessionId)
    // A reopened session records afresh: the previous run's files would otherwise run into the new ones.
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    const session = new BrowserSession(sessionId, context, this.config, dir, (idle) => { void this.closeSession(idle.id) })
    await session.init()
    this.endedSessions.delete(sessionId)
    this.sessions.set(sessionId, session)
    return session
  }

  /**
   * Take a still picture of a page in a clean context, outside every agent session.
   * @param request - address, screen, and limits.
   * @returns the picture and what identifies the page.
   */
  async capture(request: CaptureRequest): Promise<PageCapture> {
    return await this.withBrowser(browser => capturePage(browser, this.config, request))
  }

  /**
   * Compare two pictures that {@link capture} took.
   * @param before - the first picture.
   * @param after - the second picture.
   * @returns how much differs and where it starts.
   */
  async compare(before: PageCapture, after: PageCapture): Promise<ImageDifference> {
    return await this.withBrowser(browser => compareCaptures(browser, before, after))
  }

  /** Run work on the shared browser and close it afterwards when nothing else uses it. */
  private async withBrowser<T>(work: (browser: Browser) => Promise<T>): Promise<T> {
    this.holds += 1
    try {
      return await work(await this.launched())
    } finally {
      this.holds -= 1
      await this.closeUnused()
    }
  }

  /** Close the shared browser once no agent session, session opening, or capture needs it. */
  private async closeUnused(): Promise<void> {
    // The profile's session runs in a Chromium process of its own.
    const shared = [...this.sessions.keys()].some(id => id !== this.profileHolder?.sessionId)
    if (shared || this.holds > 0 || this.closing) return
    const browser = this.browser
    this.browser = undefined
    await (await browser?.catch(() => undefined))?.close().catch(() => undefined)
  }

  /** The shared Chromium, launched on first use. */
  private async launched(): Promise<Browser> {
    const launching = this.browser ??= launchBrowser(this.config, (via) => { this.launchedVia = via }).then((browser) => {
      this.launchedVersion = browser.version()
      browser.on('disconnected', () => {
        // A browser that was closed on purpose may report it after its successor started.
        if (this.browser !== launching) return
        this.browser = undefined
        for (const session of this.sessions.values()) this.remember(session)
        this.sessions.clear()
      })
      return browser
    })
    return await launching.catch((error: unknown) => { this.browser = undefined; throw error })
  }

  /**
   * A fresh, isolated context in the shared Chromium.
   * @param logins - cookies and site storage the context starts with.
   */
  private async isolatedContext(logins?: Awaited<ReturnType<BrowserContext['storageState']>>): Promise<BrowserContext> {
    const browser = await this.launched()
    return await browser.newContext({
      ...contextOptions(this.config),
      userAgent: userAgentFor(browser.version()),
      ...logins === undefined ? {} : { storageState: logins },
    })
  }

  /**
   * The context over the persistent profile directory, which keeps cookies and logins between sessions. Chromium
   * allows one process per profile, so while one agent session holds it, another gets an isolated context that
   * starts with a copy of the holder's logins and saves nothing to the profile.
   */
  private async profileContext(sessionId: string, profileDir: string): Promise<BrowserContext> {
    while (this.profileHolder?.closed !== undefined) await this.profileHolder.closed
    if (this.profileHolder !== undefined) {
      const context = await this.profileHolder.context
      return await this.isolatedContext(await context.storageState({ indexedDB: true }))
    }
    const holder: ProfileHolder = { sessionId, context: this.launchProfile(profileDir) }
    this.profileHolder = holder
    const release = (): void => { if (this.profileHolder === holder) this.profileHolder = undefined }
    try {
      const context = await holder.context
      context.on('close', release)
      return context
    } catch (error) {
      release()
      throw error
    }
  }

  /** Start Chromium on the persistent profile directory. */
  private async launchProfile(profileDir: string): Promise<BrowserContext> {
    mkdirSync(profileDir, { recursive: true })
    const { chromium } = await import('playwright-core')
    const headless = this.config.headless !== false
    const context = await firstThatLaunches(this.config, async attempt => await chromium.launchPersistentContext(profileDir, {
      headless,
      args: LAUNCH_ARGS,
      ignoreDefaultArgs: IGNORED_DEFAULT_ARGS,
      ...contextOptions(this.config),
      ...attempt,
    }), (via) => { this.launchedVia = via })
    this.launchedVersion = context.browser()?.version() ?? this.launchedVersion
    await dropHeadlessMarker(context, this.launchedVersion)
    return context
  }

  /**
   * Look up a session's browser without opening one.
   * @param sessionId - agent session to look up.
   * @returns the session's browser, or `undefined` when none is open.
   */
  peek(sessionId: string): BrowserSession | undefined { return this.sessions.get(sessionId) }

  /**
   * Open an address in a session's browser because the user asked to see it there.
   * The page loads in the active tab and shows in the timeline like any other step.
   * @param sessionId - the agent session id.
   * @param url - an address the deployment policy allows.
   * @returns `'busy'` without navigating while one of the agent's own actions is running.
   */
  async openForUser(sessionId: string, url: string): Promise<'busy' | 'opened'> {
    const session = await this.session(sessionId)
    if (session.actions.some(action => action.state === 'running')) return 'busy'
    const tab = session.active ?? await session.newTab()
    const started = Date.now()
    const seq = session.beginAction('user_open', url, tab)
    try {
      await tab.page.goto(url, { waitUntil: 'domcontentloaded' })
    } catch (error) {
      session.finishAction(seq, 'error', Date.now() - started, tab, error instanceof Error ? error.message : String(error))
      throw error
    }
    session.finishAction(seq, 'done', Date.now() - started, tab)
    return 'opened'
  }

  /**
   * Carry out something the user did in the viewer, in the session's browser.
   * @param sessionId - the agent session id.
   * @param input - the click, scroll, typing, or key press.
   * @returns `'none'` when the session has no browser open, `'busy'` while the agent is mid-action.
   */
  async userInput(sessionId: string, input: UserInput): Promise<'none' | 'busy' | 'done'> {
    return await this.sessions.get(sessionId)?.userInput(input) ?? 'none'
  }

  /**
   * Run history navigation (`back`, `forward`, `reload`) in a session's browser.
   * @param sessionId - the agent session id.
   * @param action - navigation command.
   * @returns `'none'` when the session has no browser open, `'busy'` while the agent is mid-action.
   */
  async navigateAction(sessionId: string, action: 'back' | 'forward' | 'reload'): Promise<'none' | 'busy' | 'done'> {
    return await this.sessions.get(sessionId)?.navigateAction(action) ?? 'none'
  }

  /**
   * Mute or unmute media playback in a session's open browser tabs.
   * @param sessionId - the agent session id.
   * @param muted - whether to mute media elements.
   * @returns `'none'` when no browser is open for the session, otherwise `'done'`.
   */
  async setMuted(sessionId: string, muted: boolean): Promise<'none' | 'done'> {
    return await this.sessions.get(sessionId)?.setMuted(muted) ?? 'none'
  }

  /**
   * Inspect the element at `(x, y)` in a session's active browser tab.
   * @param sessionId - the agent session id.
   * @param x - horizontal page coordinate.
   * @param y - vertical page coordinate.
   * @returns `'none'` when no browser is open, `'busy'` when busy, or the element summary.
   */
  async inspectAt(sessionId: string, x: number, y: number): Promise<'none' | 'busy' | { readonly element: InspectedElement | null }> {
    return await this.sessions.get(sessionId)?.inspectAt(x, y) ?? 'none'
  }

  /**
   * Take the session's browser for the user, or hand it back to the agent.
   * @param sessionId - the agent session id.
   * @param on - `true` to take it (and to renew the hold), `false` to give it back.
   * @returns whether the session has a browser to take.
   */
  setUserControl(sessionId: string, on: boolean): boolean {
    const session = this.sessions.get(sessionId)
    session?.setUserControl(on)
    return session !== undefined
  }

  /**
   * The last state of a session whose browser closed, until that session opens a browser again.
   * @param sessionId - the agent session id.
   * @returns the last state of a session whose browser closed, until that session opens a browser again.
   */
  ended(sessionId: string): EndedBrowserSession | undefined {
    return this.endedSessions.get(sessionId) ?? this.endedFromDisk(sessionId)
  }

  /** Where one session's recordings live, when recording to disk is on. */
  private sessionDir(sessionId: string): string | undefined {
    return this.config.dataDir === undefined ? undefined : join(this.config.dataDir, sessionId.replace(/[^\w.-]/g, '_'))
  }

  /**
   * A session that closed before this process started: its final status and recordings, read from the
   * files {@link remember} and {@link TabLog} left behind. A session that is open again has no such view.
   */
  private endedFromDisk(sessionId: string): EndedBrowserSession | undefined {
    const dir = this.sessionDir(sessionId)
    if (dir === undefined || this.sessions.has(sessionId)) return undefined
    try {
      const status = JSON.parse(readFileSync(join(dir, ENDED_FILE), 'utf8')) as BrowserStatus
      const logs = new Map<string, TabLog>()
      for (const name of readdirSync(join(dir, 'rec'))) {
        if (!name.endsWith('.ndjson')) continue
        const tabId = name.slice(0, -'.ndjson'.length)
        const log = TabLog.restore(tabId, join(dir, 'rec', name))
        if (log !== undefined) logs.set(tabId, log)
      }
      if (logs.size === 0) return undefined
      const restored: EndedBrowserSession = { status: { ...status, open: false, ended: true }, logs }
      this.endedSessions.set(sessionId, restored)
      return restored
    } catch {
      return undefined
    }
  }

  /** Keep what a closing session showed; the oldest kept session makes room. */
  private remember(session: BrowserSession): void {
    const ended = session.ended()
    // A browser that crashed has already dropped its tabs; there is nothing left to show.
    if (ended.logs.size === 0) return
    this.endedSessions.delete(session.id)
    this.endedSessions.set(session.id, ended)
    const dir = this.sessionDir(session.id)
    if (dir !== undefined) {
      try {
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, ENDED_FILE), JSON.stringify(ended.status))
      } catch { /* the in-memory copy still serves this run */ }
    }
    const kept = this.config.endedSessionsKept ?? 8
    for (const oldest of this.endedSessions.keys()) {
      if (this.endedSessions.size <= kept) break
      this.endedSessions.delete(oldest)
    }
  }

  /**
   * Close one agent session's browser.
   * @param sessionId - agent session whose browser closes.
   */
  async closeSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return
    this.sessions.delete(sessionId)
    this.remember(session)
    const closed = session.close()
    if (this.profileHolder?.sessionId === sessionId) this.profileHolder.closed = closed
    await closed
    await this.closeUnused()
  }

  /** Close every browser session and the browser itself. */
  async dispose(): Promise<void> {
    this.closing = true
    for (const id of [...this.sessions.keys()]) await this.closeSession(id)
    const browser = this.browser
    this.browser = undefined
    await (await browser?.catch(() => undefined))?.close().catch(() => undefined)
  }
}

/** Grid + region helpers re-exported for the tools. */
export { makeGrid, pointIn, regionOf }
