/** Electron shell: desktop project ownership, custom protocol, windows, and lifecycle. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  protocol,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron'
import { resolveDesktopPaths } from './paths.ts'
import { DesktopProjectManager, type DesktopProjectHooks } from './project-manager.ts'
import { DesktopHostProcess } from './host-process.ts'
import { DESKTOP_CANCEL_PATH, DESKTOP_RPC_ID_HEADER, DESKTOP_THEME_PATH } from './host-protocol.ts'
import { DesktopBackendController, type DesktopBackendState } from './backend-controller.ts'
import { DESKTOP_IPC, type DesktopUpdateState } from './ipc.ts'
import { formatDesktopMessage, resolveDesktopLocale } from './locale.ts'
import { installerRunning, pendingInstallerPath, waitForInstaller } from './pending-installer.ts'
import { releaseNotesFor } from './release-notes.ts'
import { claimDesktopSingleInstance } from './single-instance.ts'
import { DesktopUpdateCoordinator } from './update-coordinator.ts'
import { desktopErrorState } from './startup-error.ts'
import { restWhileMinimized, type PageRest } from './page-rest.ts'
import { showIntro, type DesktopIntro } from './intro.ts'
import { startupFailureDocument } from './startup-document.ts'
import { readStartupFiles } from './startup-files.ts'
import { openStartupLog } from './startup-log.ts'

const SCHEME = 'traceagent-app'
let focusPrimaryWindow = (): void => {}
type RecoveryAction = 'restart' | 'plugins' | 'reset'
let profileRecoveryAvailable = (): boolean => false
const emergencyPages = new WeakMap<BrowserWindow, { url: string; message: string; busy: boolean }>()
let recoverApplication = (action: RecoveryAction): Promise<void> => {
  if (action !== 'restart') return Promise.reject(new Error('Desktop recovery could not initialize; reinstall the application'))
  app.relaunch()
  app.quit()
  return Promise.resolve()
}

async function showEmergencyDocument(window: BrowserWindow, message: string): Promise<void> {
  const document = startupFailureDocument(resolveDesktopLocale(app.getLocale()), message, profileRecoveryAvailable())
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(document)}`
  emergencyPages.set(window, { url, message, busy: false })
  await window.loadURL(url)
}

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: false,
    stream: true,
    codeCache: true,
  },
}])

const MIME: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

interface RuntimeResources {
  readonly node: string
  readonly pnpm: string
  readonly traceagent: string
}

function runtimeResources(): RuntimeResources {
  const development = !app.isPackaged
  const node = (development ? process.env.TRACEAGENT_DESKTOP_NODE_BINARY : undefined)
    ?? join(process.resourcesPath, 'runtime', 'node', process.platform === 'win32' ? 'node.exe' : 'node')
  const pnpm = (development ? process.env.TRACEAGENT_DESKTOP_PNPM_ENTRY : undefined)
    ?? join(process.resourcesPath, 'runtime', 'pnpm', 'bin', 'pnpm.mjs')
  const traceagent = (development ? process.env.TRACEAGENT_DESKTOP_RUNTIME_DIR : undefined) ?? join(process.resourcesPath, 'traceagent')
  return { node, pnpm, traceagent }
}

function developmentHostInspectPort(enabled: boolean): number | undefined {
  const configured = process.env.TRACEAGENT_DESKTOP_HOST_INSPECT_PORT
  if (!enabled || configured === undefined || configured === '') return undefined
  const port = Number(configured)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error('ta desktop: TRACEAGENT_DESKTOP_HOST_INSPECT_PORT must be an integer from 1 through 65535')
  }
  return port
}

/** Schemes that leave the shell for the operating system's default handler. */
const EXTERNAL_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:'])

function openExternalUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // A malformed target has nowhere to open; the navigation itself stays denied.
    return
  }
  if (EXTERNAL_PROTOCOLS.has(parsed.protocol)) void shell.openExternal(parsed.toString())
}

/**
 * Canvas color of the TraceAgent theme (`--ta-canvas`) for the operating system scheme.
 * Painting it before the first document avoids a white flash while the startup page and
 * the application load; the application then applies the user's own theme preference.
 */
/** File that keeps the application's theme, so the startup window opens in it. */
function themeFile(): string {
  return join(app.getPath('userData'), 'theme')
}

/**
 * Make every window of the shell match the theme chosen in the application.
 * @param theme - `light`, `dark` or `system`; anything else is ignored.
 */
function followTheme(theme: string): void {
  if (theme !== 'light' && theme !== 'dark' && theme !== 'system') return
  if (nativeTheme.themeSource === theme) return
  nativeTheme.themeSource = theme
  try {
    writeFileSync(themeFile(), theme)
  } catch (error: unknown) {
    // Only the next launch's first paint depends on the file.
    console.warn(error)
  }
}

/** Apply the theme of the previous run; without a readable file the system's stays. */
function restoreTheme(): void {
  try {
    if (existsSync(themeFile())) followTheme(readFileSync(themeFile(), 'utf8').trim())
  } catch (error: unknown) {
    // Cosmetic: startup continues in the system theme.
    console.warn(error)
  }
}

function windowBackgroundColor(): string {
  return nativeTheme.shouldUseDarkColors ? '#111318' : '#f3f4f7'
}

function createWindow(preload: string, show = false): BrowserWindow {
  const window = new BrowserWindow({
    // Without it the title bar shows the package name until the document loads.
    title: 'TraceAgent',
    width: 1280,
    height: 840,
    minWidth: 880,
    minHeight: 600,
    show,
    autoHideMenuBar: true,
    backgroundColor: windowBackgroundColor(),
    icon: join(app.getAppPath(), 'build', 'icon.png'),
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    let protocol: string
    try {
      protocol = new URL(url).protocol
    } catch {
      // A target Chromium can navigate to but URL cannot parse is never an owned document.
      event.preventDefault()
      return
    }
    if (protocol === `${SCHEME}:`) return
    event.preventDefault()
    // A plain link (no target) in an application document opens in the browser instead of doing nothing.
    if (EXTERNAL_PROTOCOLS.has(protocol)) {
      openExternalUrl(url)
      return
    }
    const page = emergencyPages.get(window)
    if (page === undefined || page.busy || window.webContents.getURL() !== page.url) return
    const action = new URL(url)
    if (action.protocol !== 'traceagent-recovery:' || !['restart', 'plugins', 'reset'].includes(action.hostname)) return
    if (action.hostname !== 'restart' && !profileRecoveryAvailable()) return
    page.busy = true
    void recoverApplication(action.hostname as RecoveryAction).catch(async (error: unknown) => {
      if (!window.isDestroyed()) await showEmergencyDocument(window, `${page.message}\n${desktopErrorState(error).message}`)
    }).catch((error: unknown) => { console.error(error) }).finally(() => { page.busy = false })
  })
  window.webContents.on('before-input-event', (event, input) => {
    const toggleDevTools = input.type === 'keyDown' && (
      input.key === 'F12'
      || ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i')
    )
    if (!toggleDevTools) return
    event.preventDefault()
    if (window.webContents.isDevToolsOpened()) window.webContents.closeDevTools()
    else window.webContents.openDevTools({ mode: 'detach' })
  })
  return window
}

function assertDesktopSender(event: IpcMainInvokeEvent, hostnames: readonly string[]): void {
  const senderFrame = event.senderFrame
  if (senderFrame === null) throw new Error('ta desktop: rejected IPC without a sender frame')
  const url = new URL(senderFrame.url)
  if (url.protocol !== `${SCHEME}:` || !hostnames.includes(url.hostname)) {
    throw new Error('ta desktop: rejected IPC from an unowned renderer')
  }
}

async function serveShellAsset(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  const root = resolve(app.getAppPath(), 'renderer')
  const url = new URL(request.url)
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return new Response(null, { status: 400 })
  }
  const target = resolve(normalize(join(root, pathname)))
  if (target !== root && !target.startsWith(root + sep)) return new Response(null, { status: 403 })
  try {
    const body = request.method === 'HEAD' ? null : await readFile(target)
    return new Response(body, { headers: { 'content-type': MIME[extname(target)] ?? 'application/octet-stream' } })
  } catch {
    return new Response(null, { status: 404 })
  }
}

/**
 * Ask the Host whether any Session has a running Agent.
 * @param host - Active Host, absent while it is stopped.
 * @returns true also when the answer cannot be read, so the page stays.
 */
async function agentWorking(host: Pick<DesktopHostProcess, 'fetch'> | undefined): Promise<boolean> {
  if (host === undefined) return true
  const response = await host.fetch(new Request(`${SCHEME}://app/api/session/list`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'desktop-page-rest', method: 'session/list', payload: { args: { _request: {} } } }),
  }))
  if (!response.ok) return true
  const body = await response.json() as { result?: { value?: { items?: readonly { running: boolean }[] } } }
  return body.result?.value?.items?.some(item => item.running) ?? true
}

async function main(): Promise<void> {
  restoreTheme()
  const resources = runtimeResources()
  const paths = resolveDesktopPaths()
  const development = app.isPackaged ? undefined : join(app.getAppPath(), '.desktop-build', 'development', 'project')
  const activeProject = development ?? paths.profile
  const manager = new DesktopProjectManager(paths, resources)
  const recordStartup = openStartupLog(paths.root)
  recordStartup('app-ready')
  void startupFiles.then(() => { recordStartup('runtime-files-read') })
  profileRecoveryAvailable = () => development === undefined && manager.canRecoverProfile()
  let pageError: Extract<DesktopBackendState, { phase: 'error' }> | undefined
  let quitting = false
  let startup: Promise<void> | undefined
  let mainWindow: BrowserWindow | undefined
  let pluginWindow: BrowserWindow | undefined
  /** Covers the main window during the launch; dismissed as soon as the window has something to report. */
  let intro: DesktopIntro | undefined
  let shellInstallerOwnsQuit = false
  let updateState: DesktopUpdateState = { phase: 'idle' }
  const locale = resolveDesktopLocale(app.getLocale())
  const messages = locale.messages
  const appPreload = fileURLToPath(new URL('./preload-app.cjs', import.meta.url))
  const managementPreload = fileURLToPath(new URL('./preload.cjs', import.meta.url))
  const startupUrl = `${SCHEME}://shell/startup.html`
  const introUrl = `${SCHEME}://shell/intro.html`
  const installingUrl = `${startupUrl}#installing`
  let installing = false
  const applicationUrl = `${SCHEME}://app/index.html`
  const restingUrl = `${SCHEME}://shell/resting.html`
  let pageRest: PageRest | undefined
  let navigation: { window: BrowserWindow; url: string; promise: Promise<void> } | undefined
  let emergencyDocument = false

  const showEmergencyError = async (error: unknown): Promise<void> => {
    if (quitting || emergencyDocument) return
    intro?.dismiss()
    emergencyDocument = true
    const diagnostic = desktopErrorState(error).message
    pageError = { phase: 'error', message: diagnostic }
    if (mainWindow !== undefined) await showEmergencyDocument(mainWindow, diagnostic)
  }

  const navigateMain = (url: string): Promise<void> => {
    const window = mainWindow
    if (quitting || emergencyDocument || window === undefined || window.isDestroyed()) return Promise.resolve()
    if (navigation?.window === window && navigation.url === url) return navigation.promise
    const next = { window, url, promise: Promise.resolve() }
    next.promise = window.loadURL(url).catch((error: unknown) => {
      if (quitting || window.isDestroyed() || navigation !== next) return
      navigation = undefined
      throw error
    })
    navigation = next
    return next.promise
  }
  const backendState = (): DesktopBackendState => {
    const state = pageError ?? backend.state
    return state.phase === 'error' ? { ...state, profileRecovery: profileRecoveryAvailable() } : state
  }
  const publishBackend = (state: DesktopBackendState): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.backendState, state)
    }
  }
  const backend = new DesktopBackendController((onFailure) => {
    if (development === undefined) manager.assertProfileRuntime(activeProject)
    const hostInspectPort = developmentHostInspectPort(development !== undefined)
    const host = new DesktopHostProcess(resources.node, development ?? resources.traceagent, activeProject,
      hostInspectPort, process.env, onFailure, development !== undefined)
    return {
      start: () => host.start(),
      stop: () => host.stop(),
      fetch: (request: Request, canceled?: AbortSignal) => host.fetch(request, canceled),
    }
  }, (state) => {
    if (state.phase === 'starting' && !emergencyDocument) pageError = undefined
    publishBackend(backendState())
    if (state.phase === 'error') intro?.dismiss()
    if (state.phase === 'error') void navigateMain(startupUrl).catch((error: unknown) => { console.error(error) })
  })

  // Polling `/_ta/updater` reads the last result; only an explicit check (or the first
  // request before any check finished) reaches the release server.
  let updateCheckStarted = false
  let updateCheckSettled = false
  const publishUpdate = (state: DesktopUpdateState): DesktopUpdateState => {
    updateState = state
    if (installing && state.phase === 'error') {
      // The download failed before the application stopped: return to it.
      installing = false
      void navigateMain(applicationUrl).catch((error: unknown) => { console.error(error) })
    }
    if (state.phase === 'checking') updateCheckStarted = true
    else if (updateCheckStarted) updateCheckSettled = true
    // The notes are fetched while the network is known to work, ahead of an install on quit.
    if (state.phase === 'ready') void fetchRemoteManifest()
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(DESKTOP_IPC.updatesState, state)
    }
    return state
  }

  const hooks: DesktopProjectHooks = {
    beforeChange: () => backend.stop(),
    afterChange: () => backend.start(async () => {}),
  }

  recoverApplication = async (action): Promise<void> => {
    await startup?.catch(() => undefined)
    await backend.stop()
    if (action === 'restart') {
      app.relaunch()
      app.quit()
      return
    }
    if (!profileRecoveryAvailable()) throw new Error(messages.startupReinstallAdvice)
    if (action === 'reset') await manager.resetConfiguration(hooks)
    else await manager.mutate({ type: 'plugins-disable-all' }, hooks)
    emergencyDocument = false
    pageError = undefined
    navigation = undefined
    await navigateMain(applicationUrl)
  }

  const showStartupError = async (error: unknown): Promise<void> => {
    if (quitting) return
    intro?.dismiss()
    pageError = desktopErrorState(error)
    try { await navigateMain(startupUrl) }
    catch (navigationError) {
      await showEmergencyError(new AggregateError([error, navigationError], messages.startupFailed))
    }
    publishBackend(backendState())
  }
  const reconcileBackend = (): Promise<void> => {
    startup ??= (async () => {
      pageError = undefined
      // The Host starts while the page loads; a page failure is reported once the Host settles.
      const page = navigateMain(startupUrl).then(() => { recordStartup('startup-page') })
      page.catch(() => undefined)
      await backend.start(async () => {
        if (development === undefined) {
          await manager.applyRelease()
        }
        recordStartup('release-applied')
      })
      recordStartup('backend-ready')
      await page
      if (backend.host !== undefined) await navigateMain(applicationUrl)
      recordStartup('application-page')
      void intro?.finish().then(() => {
        intro = undefined
        recordStartup('intro-finished')
      })
    })().catch(async (error: unknown) => {
      recordStartup('startup-failed')
      await showStartupError(error)
      throw error
    }).finally(() => { startup = undefined })
    return startup
  }

  const readUpdaterPrefs = (): { autoUpdate: boolean; lastSeenUpdateFile: string | null; pendingReleaseNotes: unknown } => {
    try {
      const prefsPath = join(process.env.TA_HOME || join(app.getPath('home'), '.ta'), 'updater.json')
      if (!existsSync(prefsPath)) return { autoUpdate: true, lastSeenUpdateFile: null, pendingReleaseNotes: null }
      const parsed = JSON.parse(readFileSync(prefsPath, 'utf8')) as {
        autoUpdate?: unknown
        lastSeenUpdateFile?: unknown
        pendingReleaseNotes?: unknown
      }
      return {
        autoUpdate: typeof parsed.autoUpdate === 'boolean' ? parsed.autoUpdate : true,
        lastSeenUpdateFile: typeof parsed.lastSeenUpdateFile === 'string' ? parsed.lastSeenUpdateFile : null,
        pendingReleaseNotes: parsed.pendingReleaseNotes ?? null,
      }
    } catch {
      // Corrupt or unreadable updater.json falls back to defaults.
      return { autoUpdate: true, lastSeenUpdateFile: null, pendingReleaseNotes: null }
    }
  }

  const writeUpdaterNotes = (file: string, version: string, markdown: string): void => {
    try {
      const taHome = process.env.TA_HOME || join(app.getPath('home'), '.ta')
      mkdirSync(taHome, { recursive: true })
      const prefsPath = join(taHome, 'updater.json')
      const current = readUpdaterPrefs()
      writeFileSync(prefsPath, JSON.stringify({
        autoUpdate: current.autoUpdate,
        lastSeenUpdateFile: file,
        pendingReleaseNotes: {
          file,
          version,
          markdown,
          updatedAt: new Date().toISOString(),
        },
      }, null, 2))
    } catch {
      // Best-effort persistence of release notes before installer restart.
    }
  }

  const updates = new DesktopUpdateCoordinator(
    publishUpdate,
    async () => {
      shellInstallerOwnsQuit = true
      // Leave the application page first: with the backend stopped it would only show 503 errors.
      await navigateMain(installingUrl).catch((error: unknown) => { console.error(error) })
      await backend.stop()
    },
    undefined,
    undefined,
    () => readUpdaterPrefs().autoUpdate,
  )

  const nativeUpdaterEnabled = (): boolean => (
    app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))
  )

  let cachedRemoteManifest: {
    version?: string
    updateFile?: string
    updateVersion?: string
    updateMarkdown?: string
  } | null = null

  const fetchRemoteManifest = async () => {
    try {
      const base = (process.env.TA_UPDATER_URL || 'https://actualizador-de-traceagent.vercel.app/api/version.json').trim()
      const res = await fetch(base, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(4000) })
      if (res.ok) {
        cachedRemoteManifest = (await res.json()) as typeof cachedRemoteManifest
      }
    } catch {
      // Release notes manifest fetch is best-effort.
    }
    return cachedRemoteManifest
  }

  const offeredRelease = (remote: typeof cachedRemoteManifest) => {
    const version = updateState.version ?? app.getVersion()
    const notes = releaseNotesFor(version, remote)
    return { version, updateFile: notes.file, updateVersion: notes.version, updateMarkdown: notes.markdown }
  }

  const updateOffered = (): boolean => updateState.phase === 'installing' || updateState.phase === 'ready'
    || (updateState.phase === 'available' && !updates.downloading)

  const handlePackagedUpdaterRequest = async (request: Request, url: URL): Promise<Response> => {
    const jsonResponse = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    })

    if (request.method === 'GET') {
      if (url.searchParams.get('check') === '1' || !updateCheckSettled) {
        await updates.check()
      }
      const available = updateOffered()
      const remote = available ? (cachedRemoteManifest ?? await fetchRemoteManifest()) : cachedRemoteManifest
      const prefs = readUpdaterPrefs()
      return jsonResponse({
        ...prefs,
        currentRelease: null,
        prefetched: updateState.phase === 'ready',
        check: {
          available,
          currentVersion: app.getVersion(),
          progress: updateState.progress ?? null,
          remote: available
            ? offeredRelease(remote)
            : null,
        },
      })
    }

    if (request.method === 'POST') {
      const text = (await request.clone().text()).trim()
      let body: { action?: unknown }
      try {
        body = text ? (JSON.parse(text) as { action?: unknown }) : {}
      } catch {
        return jsonResponse({ code: 'bad-request' }, 400)
      }
      if (body.action === 'check') {
        await updates.check()
        const available = updateOffered()
        const remote = available ? await fetchRemoteManifest() : cachedRemoteManifest
        return jsonResponse({
          ...readUpdaterPrefs(),
          currentRelease: null,
          prefetched: updateState.phase === 'ready',
          check: {
            available,
            currentVersion: app.getVersion(),
            progress: updateState.progress ?? null,
            remote: available
              ? offeredRelease(remote)
              : null,
          },
        })
      }
      if (body.action === 'apply') {
        // Installing needs a release the last check verified; without one the window must
        // not reload as if an update were on its way.
        if (updateState.phase !== 'available' && updateState.phase !== 'installing' && updateState.phase !== 'ready') {
          return jsonResponse({
            ...readUpdaterPrefs(),
            apply: { updated: false, reason: 'no-update-available' },
          }, 409)
        }
        const version = updateState.version ?? app.getVersion()
        // A manifest cached before the portal published this release's notes is read again.
        const remote = cachedRemoteManifest?.updateVersion === version ? cachedRemoteManifest : await fetchRemoteManifest()
        const notes = releaseNotesFor(version, remote)
        writeUpdaterNotes(notes.file, notes.version, notes.markdown)
        // The window leaves the application for the installing page, which shows the download.
        installing = true
        // Once loaded, the page is told where the download stands.
        void navigateMain(installingUrl).then(() => { publishUpdate(updateState) }).catch((error: unknown) => { console.error(error) })
        void updates.install().catch((error: unknown) => { console.error(error) })
        return jsonResponse({
          ...readUpdaterPrefs(),
          apply: { updated: true, reason: 'installing' },
        })
      }
    }

    const active = backend.host
    if (active === undefined) return jsonResponse({ code: 'unavailable' }, 503)
    return active.fetch(request)
  }

  /** Calls the page may still cancel, by the id it put in {@link DESKTOP_RPC_ID_HEADER}. */
  const calls = new Map<string, AbortController>()
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url)
    if (url.hostname === 'shell' && url.pathname === '/resting.png') {
      const picture = pageRest?.picture
      return Promise.resolve(picture === undefined
        ? new Response(null, { status: 404 })
        : new Response(new Uint8Array(picture), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }))
    }
    if (url.hostname === 'shell') return serveShellAsset(request).then((response) => {
      if (response.status >= 400 && ['/startup.html', '/startup.js', '/startup.css'].includes(url.pathname)) {
        void showEmergencyError(new Error(`Desktop recovery resource could not be loaded: ${url.pathname} (HTTP ${response.status})`))
          .catch((error: unknown) => { console.error(error) })
      }
      return response
    })
    if (url.hostname !== 'app') return Promise.resolve(new Response(null, { status: 404 }))
    if (url.pathname === '/_ta/updater' && nativeUpdaterEnabled()) {
      return handlePackagedUpdaterRequest(request, url)
    }
    if (url.pathname === DESKTOP_CANCEL_PATH && request.method === 'POST') {
      return request.text().then((rpcId) => {
        calls.get(rpcId)?.abort(new Error('the page canceled the request'))
        return new Response(null, { status: 204 })
      })
    }
    if (url.pathname === DESKTOP_THEME_PATH && request.method === 'POST') {
      return request.text().then((theme) => {
        followTheme(theme)
        return new Response(null, { status: 204 })
      })
    }
    const active = backend.host
    if (active === undefined) return Promise.resolve(new Response('backend unavailable', { status: 503 }))
    const rpcId = request.headers.get(DESKTOP_RPC_ID_HEADER)
    if (rpcId === null) return active.fetch(request)
    const canceled = new AbortController()
    calls.set(rpcId, canceled)
    return active.fetch(request, canceled.signal).finally(() => { calls.delete(rpcId) })
  })

  const mutate = async (event: IpcMainInvokeEvent, mutation: Parameters<DesktopProjectManager['mutate']>[0]): Promise<void> => {
    assertDesktopSender(event, ['shell'])
    if (development !== undefined) {
      throw new Error('ta desktop: plugin package changes require a packaged application')
    }
    await startup?.catch(() => undefined)
    pageError = undefined
    await navigateMain(startupUrl)
    try {
      await manager.mutate(mutation, hooks)
      await navigateMain(applicationUrl)
    } catch (error) {
      await showStartupError(error)
      throw error
    }
  }
  ipcMain.handle(DESKTOP_IPC.localeGet, (event) => {
    assertDesktopSender(event, ['shell'])
    return locale
  })
  ipcMain.handle(DESKTOP_IPC.pluginsList, (event) => {
    assertDesktopSender(event, ['shell'])
    if (development !== undefined) return []
    return manager.listPlugins()
  })
  ipcMain.handle(DESKTOP_IPC.pluginsAdd, (event, spec: unknown) => {
    if (typeof spec !== 'string') throw new Error('ta desktop: plugin spec must be a string')
    return mutate(event, { type: 'plugin-add', spec })
  })
  ipcMain.handle(DESKTOP_IPC.pluginsRemove, (event, name: unknown) => {
    if (typeof name !== 'string') throw new Error('ta desktop: plugin name must be a string')
    return mutate(event, { type: 'plugin-remove', name })
  })
  ipcMain.handle(DESKTOP_IPC.pluginsUpdate, (event, name: unknown, version: unknown) => {
    if (typeof name !== 'string' || typeof version !== 'string') {
      throw new Error('ta desktop: plugin name and version must be strings')
    }
    return mutate(event, { type: 'plugin-update', name, version })
  })
  ipcMain.handle(DESKTOP_IPC.pluginsToggle, (event, name: unknown, enabled: unknown) => {
    if (typeof name !== 'string' || typeof enabled !== 'boolean') throw new Error('ta desktop: invalid plugin activation request')
    return mutate(event, { type: 'plugin-toggle', name, enabled })
  })
  ipcMain.handle(DESKTOP_IPC.pluginsDisableAll, event => mutate(event, { type: 'plugins-disable-all' }))
  ipcMain.handle(DESKTOP_IPC.backendStatus, (event) => {
    assertDesktopSender(event, ['shell'])
    return backendState()
  })
  ipcMain.handle(DESKTOP_IPC.backendRetry, async (event) => {
    assertDesktopSender(event, ['shell'])
    await reconcileBackend()
    focusPrimaryWindow()
  })
  ipcMain.handle(DESKTOP_IPC.applicationRestart, async (event) => {
    assertDesktopSender(event, ['shell'])
    try {
      await recoverApplication('restart')
    } catch (error) {
      await showStartupError(error)
    }
  })
  ipcMain.handle(DESKTOP_IPC.configurationReset, async (event) => {
    assertDesktopSender(event, ['shell'])
    if (development !== undefined) throw new Error('Desktop configuration reset requires a packaged application')
    const failure = backendState()
    if (failure.phase !== 'error') {
      throw new Error('Desktop profile reset requires a startup failure')
    }
    await startup?.catch(() => undefined)
    try {
      await recoverApplication('reset')
    } catch (error) {
      await showStartupError(error)
    }
  })
  ipcMain.handle(DESKTOP_IPC.updatesCheck, async (event) => {
    assertDesktopSender(event, ['shell'])
    return updates.check()
  })
  ipcMain.handle(DESKTOP_IPC.updatesInstall, async (event) => {
    assertDesktopSender(event, ['shell'])
    await updates.install()
  })

  const checkAndPrompt = async (manual: boolean): Promise<void> => {
    const state = await updates.check()
    if (state.phase === 'error') {
      if (manual) {
        await dialog.showMessageBox({
          type: 'error',
          title: messages.updateCheckFailedTitle,
          message: state.message ?? messages.unknownError,
        })
      }
      return
    }
    if (state.phase !== 'available' && state.phase !== 'ready') {
      if (manual) {
        await dialog.showMessageBox({
          type: 'info',
          title: messages.updateCheckTitle,
          message: state.message ?? messages.updateCurrent,
        })
      }
      return
    }
    const result = await dialog.showMessageBox({
      type: 'info',
      title: messages.updateTitle,
      message: messages.updateAvailable,
      detail: formatDesktopMessage(messages.updateDetail, { version: state.version ?? '' }),
      buttons: [messages.installAndRestart, messages.later],
      defaultId: 0,
      cancelId: 1,
    })
    if (result.response !== 0) return
    const installed = await updates.install()
    if (installed.phase === 'error') {
      await dialog.showMessageBox({
        type: 'error',
        title: messages.updateFailedTitle,
        message: installed.message ?? messages.unknownError,
      })
    }
  }

  const openPluginWindow = (): void => {
    if (pluginWindow !== undefined && !pluginWindow.isDestroyed()) {
      pluginWindow.focus()
      return
    }
    pluginWindow = createWindow(managementPreload)
    pluginWindow.setSize(900, 620)
    pluginWindow.setTitle(messages.pluginWindowTitle)
    // Keep the localized window title instead of the document's (briefly empty) title.
    pluginWindow.on('page-title-updated', (event) => { event.preventDefault() })
    pluginWindow.once('ready-to-show', () => { pluginWindow?.show() })
    pluginWindow.once('closed', () => { pluginWindow = undefined })
    void pluginWindow.loadURL(`${SCHEME}://shell/plugin-manager.html`)
  }

  // Every platform gets a menu: without the Edit roles macOS drops Cmd+C/V/X/Z/A in text
  // fields, and without any menu Windows and Linux had no way to reach Desktop Plugins or
  // Check for Updates. The bar stays hidden on Windows and Linux until Alt is pressed.
  const applicationItems: MenuItemConstructorOptions[] = [
    {
      label: development === undefined ? messages.pluginsMenu : messages.pluginsMenuPackagedOnly,
      accelerator: 'CmdOrCtrl+,',
      enabled: development === undefined,
      click: openPluginWindow,
    },
    { label: messages.checkUpdatesMenu, click: () => { void checkAndPrompt(true) } },
    { type: 'separator' },
    { role: 'quit', label: messages.quitMenu },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: process.platform === 'darwin' ? app.name : messages.application, submenu: applicationItems },
    // Items with a role keep their behaviour; without a label Electron names them in English.
    {
      label: messages.editMenu,
      submenu: [
        { role: 'undo', label: messages.undoMenu },
        { role: 'redo', label: messages.redoMenu },
        { type: 'separator' },
        { role: 'cut', label: messages.cutMenu },
        { role: 'copy', label: messages.copyMenu },
        { role: 'paste', label: messages.pasteMenu },
        { role: 'delete', label: messages.deleteMenu },
        { role: 'selectAll', label: messages.selectAllMenu },
      ],
    },
    {
      label: messages.viewMenu,
      submenu: [
        { role: 'resetZoom', label: messages.actualSizeMenu },
        { role: 'zoomIn', label: messages.zoomInMenu },
        { role: 'zoomOut', label: messages.zoomOutMenu },
        { type: 'separator' },
        { role: 'togglefullscreen', label: messages.fullScreenMenu },
      ],
    },
    {
      // The role keeps the macOS window list.
      role: 'window',
      label: messages.windowMenu,
      submenu: [
        { role: 'minimize', label: messages.minimizeMenu },
        { role: 'zoom', label: messages.zoomWindowMenu },
        { role: 'close', label: messages.closeWindowMenu },
      ],
    },
  ]))

  const createMainWindow = (): BrowserWindow => {
    const window = createWindow(appPreload, true)
    mainWindow = window
    window.on('closed', () => { if (mainWindow === window) mainWindow = undefined })
    window.webContents.on('preload-error', (_event, _path, error) => {
      void showEmergencyError(error).catch((failure: unknown) => { console.error(failure) })
    })
    window.webContents.on('render-process-gone', (_event, details) => {
      navigation = undefined
      emergencyDocument = false
      void showStartupError(new Error(`Desktop renderer exited: ${details.reason}`))
        .catch((failure: unknown) => { console.error(failure) })
    })
    pageRest = restWhileMinimized(window, {
      restingUrl,
      ready: () => !quitting && !installing && !emergencyDocument && startup === undefined && intro === undefined
        && backendState().phase === 'ready' && window.webContents.getURL().startsWith(applicationUrl),
      working: () => agentWorking(backend.host),
      navigate: navigateMain,
    })
    return window
  }
  focusPrimaryWindow = () => {
    const window = mainWindow
    if (window === undefined || window.isDestroyed()) {
      createMainWindow()
      void navigateMain(backendState().phase === 'ready' ? applicationUrl : startupUrl)
        .catch((error: unknown) => { console.error(error) })
      return
    }
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) focusPrimaryWindow()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', (event) => {
    if (shellInstallerOwnsQuit || quitting) return
    event.preventDefault()
    quitting = true
    // A downloaded release installs as the application quits: leave its notes for the next start.
    const pending = updates.readyVersion
    if (pending !== undefined) {
      const notes = releaseNotesFor(pending, cachedRemoteManifest)
      writeUpdaterNotes(notes.file, notes.version, notes.markdown)
    }
    void backend.close().catch((error: unknown) => { console.error(error) }).finally(() => { app.quit() })
  })

  mainWindow = createMainWindow()
  // A silent update takes a minute or more without a window. Opened meanwhile, the application
  // would start from half-replaced files, so it waits and starts again from the new ones.
  // The installer passes `--updated` when it opens the finished application itself.
  const installer = process.platform === 'win32' && app.isPackaged && !process.argv.includes('--updated')
    ? await pendingInstallerPath(process.resourcesPath, process.env.LOCALAPPDATA)
    : undefined
  if (installer !== undefined && await waitForInstaller({
    running: () => installerRunning(installer),
    onWait: () => {
      recordStartup('installer-running')
      void navigateMain(installingUrl).catch((error: unknown) => { console.error(error) })
    },
    intervalMs: 1_000,
    timeoutMs: 10 * 60_000,
  })) {
    app.relaunch()
    app.quit()
    return
  }
  intro = showIntro(mainWindow, introUrl, windowBackgroundColor())
  await reconcileBackend().catch(() => undefined)
  // Window lifecycle callbacks run while backend startup is pending.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (quitting) return
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (mainWindow !== undefined && development !== undefined && process.env.TRACEAGENT_DESKTOP_OPEN_DEVTOOLS !== '0') {
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  }
  publishUpdate(updateState)
  setTimeout(() => { void updates.check() }, 10_000)
  const updateTimer = setInterval(() => {
    if (readUpdaterPrefs().autoUpdate) {
      void updates.check()
    }
  }, 30 * 60_000)
  updateTimer.unref()
}

const ownsDesktopInstance = claimDesktopSingleInstance(app, () => { focusPrimaryWindow() })

// Electron initializes while these reads run, so the Host finds its files already opened.
const startupFiles = ownsDesktopInstance ? readStartupFiles(runtimeResources().traceagent) : Promise.resolve(0)

if (ownsDesktopInstance) void app.whenReady().then(main).catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(error)
  const diagnosticFile = process.env.TRACEAGENT_DESKTOP_DIAGNOSTIC_FILE
  if (diagnosticFile !== undefined) {
    await writeFile(diagnosticFile, `${error instanceof Error ? error.stack ?? message : message}\n`).catch(() => undefined)
  }
  const window = BrowserWindow.getAllWindows()[0] ?? createWindow(fileURLToPath(new URL('./preload-app.cjs', import.meta.url)), true)
  window.once('closed', () => { app.quit() })
  await showEmergencyDocument(window, message)
}).catch((error: unknown) => {
  console.error(error)
  app.exit(1)
})
