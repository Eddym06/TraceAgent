/**
 * Generate the brand files that cannot be written by hand from the one artwork in
 * `packages/client/ui-primitives/src/brand/`: the web and website favicons, the
 * website wordmark, the desktop launch intro's glyph and font, and the desktop
 * `icon.png` and `icon.ico`. The SVGs are plain
 * text; the PNG and ICO are rendered by a Chromium-family browser (Edge, Chrome or
 * Chromium, found on this machine or named by `BRAND_BROWSER`) through the DevTools
 * protocol, so small icons are drawn at their real pixel size instead of being
 * shrunk from a large one. `--check` verifies the committed files without a
 * browser, and `--svg-only` rewrites
 * just the files that need no browser.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  BRAND_OUTPUTS, checkBrandAssets, ICON_ICO_SIZES, ICON_PNG_SIZE, iconPlan, introAssets, loadBrandKit, packIco,
  sha256, sourceHash, svgAssets, tileSvg, type BrandKit, type BrandLock,
} from './brand-assets.ts'

const root = resolve(import.meta.dirname, '..')

/** Places a Chromium-family browser usually lives, in preference order. */
const BROWSER_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge',
] as const

/**
 * Find a browser to render with.
 * @returns the executable path.
 * @throws when none is installed and `BRAND_BROWSER` is not set.
 */
function findBrowser(): string {
  const named = process.env.BRAND_BROWSER
  if (named) {
    if (!existsSync(named)) throw new Error(`BRAND_BROWSER names ${named}, which does not exist.`)
    return named
  }
  const found = BROWSER_CANDIDATES.find(path => existsSync(path))
  if (found === undefined) {
    throw new Error('No Chromium-family browser found. Install Edge, Chrome or Chromium, or set BRAND_BROWSER to its executable.')
  }
  return found
}

/** Ask the OS for a free local port. */
function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => {
        if (address !== null && typeof address === 'object') resolvePort(address.port)
        else reject(new Error('Could not reserve a local port.'))
      })
    })
  })
}

const sleep = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))

/** One open DevTools connection to a page. */
interface Page {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>
  once(event: string): Promise<void>
}

/**
 * Open a DevTools connection.
 * @param url - the page's WebSocket debugger URL.
 * @returns the connection.
 */
function connect(url: string): Promise<Page & { close(): void }> {
  return new Promise((resolveConnection, reject) => {
    const socket = new WebSocket(url)
    let nextId = 0
    const pending = new Map<number, { resolve(value: Record<string, unknown>): void; reject(error: Error): void }>()
    const waiting = new Map<string, (() => void)[]>()
    socket.addEventListener('message', (message) => {
      const data = JSON.parse(String(message.data)) as {
        id?: number
        method?: string
        result?: Record<string, unknown>
        error?: { message: string }
      }
      if (data.id !== undefined) {
        const call = pending.get(data.id)
        pending.delete(data.id)
        if (data.error) call?.reject(new Error(data.error.message))
        else call?.resolve(data.result ?? {})
      } else if (data.method !== undefined) {
        for (const done of waiting.get(data.method) ?? []) done()
        waiting.delete(data.method)
      }
    })
    socket.addEventListener('error', () => { reject(new Error('DevTools connection failed.')) })
    socket.addEventListener('open', () => {
      resolveConnection({
        send: (method, params = {}) => new Promise((resolveCall, rejectCall) => {
          const id = ++nextId
          pending.set(id, { resolve: resolveCall, reject: rejectCall })
          socket.send(JSON.stringify({ id, method, params }))
        }),
        once: event => new Promise((done) => { waiting.set(event, [...(waiting.get(event) ?? []), done]) }),
        close: () => { socket.close() },
      })
    })
  })
}

/**
 * Run a callback with a headless browser that can screenshot HTML at an exact size.
 * @param run - receives `shoot(html, edge)`, which returns a transparent PNG of `edge` × `edge` px.
 * @returns whatever `run` returns.
 */
async function withBrowser<T>(run: (shoot: (html: string, edge: number) => Promise<Buffer>) => Promise<T>): Promise<T> {
  const profile = mkdtempSync(join(tmpdir(), 'brand-browser-'))
  const port = await freePort()
  const browser: ChildProcess = spawn(findBrowser(), [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' })
  const page = await (async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[]
        const target = targets.find(entry => entry.type === 'page')
        if (target) return await connect(target.webSocketDebuggerUrl)
      } catch {
        // The browser is still starting.
      }
      await sleep(150)
    }
    throw new Error('The browser did not open a DevTools page in time.')
  })()
  const scratch = mkdtempSync(join(tmpdir(), 'brand-html-'))
  try {
    await page.send('Page.enable')
    await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    return await run(async (html, edge) => {
      const file = join(scratch, `shot-${edge}.html`)
      writeFileSync(file, html)
      await page.send('Emulation.setDeviceMetricsOverride', { width: edge, height: edge, deviceScaleFactor: 1, mobile: false })
      const loaded = page.once('Page.loadEventFired')
      await page.send('Page.navigate', { url: pathToFileURL(file).href })
      await loaded
      await page.send('Runtime.evaluate', {
        expression: 'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))',
        awaitPromise: true,
      })
      const shot = await page.send('Page.captureScreenshot', {
        format: 'png', fromSurface: true, clip: { x: 0, y: 0, width: edge, height: edge, scale: 1 },
      })
      return Buffer.from(String(shot.data), 'base64')
    })
  } finally {
    page.close()
    browser.kill()
    await sleep(300)
    rmSync(scratch, { recursive: true, force: true })
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

/** Page that shows an SVG at its own size on a transparent background. */
const pageOf = (svg: string): string =>
  `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`

/**
 * Render the desktop PNG and ICO.
 * @param brand - the loaded brand kit.
 * @returns the two files' bytes.
 */
async function renderRasters(brand: BrandKit): Promise<{ png: Buffer; ico: Buffer }> {
  return withBrowser(async (shoot) => {
    const render = (edge: number) => shoot(pageOf(tileSvg(brand, iconPlan(edge), edge)), edge)
    const png = await render(ICON_PNG_SIZE)
    const images: { size: number; png: Buffer }[] = []
    for (const size of ICON_ICO_SIZES) images.push({ size, png: await render(size) })
    return { png, ico: packIco(images) }
  })
}

/**
 * Write a file, creating its directory.
 * @param path - repository-relative path.
 * @param data - file content.
 */
function write(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(resolve(root, path)), { recursive: true })
  writeFileSync(resolve(root, path), data)
}

/** Entry point. */
async function main(): Promise<void> {
  const brand = await loadBrandKit()
  if (process.argv.includes('--check')) {
    const problems = checkBrandAssets(brand)
    if (problems.length === 0) {
      console.log('gen-brand-assets: brand files match the artwork.')
      process.exit(0)
    }
    for (const problem of problems) console.error(`gen-brand-assets: ${problem}`)
    console.error('gen-brand-assets: run `pnpm run gen-brand-assets` and commit the result.')
    process.exit(1)
  }

  const svgs = svgAssets(brand)
  for (const [path, content] of Object.entries(svgs)) write(path, content)
  const introFiles = introAssets(brand)
  for (const [path, content] of Object.entries(introFiles)) write(path, content)
  console.log(`gen-brand-assets: wrote ${Object.keys(svgs).length} SVG files and ${Object.keys(introFiles).length} intro files.`)
  if (process.argv.includes('--svg-only')) return

  const { png, ico } = await renderRasters(brand)
  write(BRAND_OUTPUTS.desktopPng, png)
  write(BRAND_OUTPUTS.desktopIco, ico)
  const lock: BrandLock = {
    sourceHash: sourceHash(brand),
    svg: Object.fromEntries(Object.entries(svgs).map(([path, content]) => [path, sha256(content)])),
  }
  write(BRAND_OUTPUTS.lock, `${JSON.stringify(lock, null, 2)}\n`)
  console.log(`gen-brand-assets: wrote ${BRAND_OUTPUTS.desktopPng}, ${BRAND_OUTPUTS.desktopIco} and ${BRAND_OUTPUTS.lock}.`)
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) {
  await main()
}
