#!/usr/bin/env node
/**
 * Visual regression harness over `apps/web/?catalog`.
 * Spawns an isolated `pnpm traceagent web` server on dedicated port 3190 using
 * a temporary `TA_HOME`, captures 6 catalog anchors x 4 palettes x 2 widths
 * (1440px desktop, 390px mobile) with Playwright, and compares PNG buffers
 * via `pixelmatch` and `pngjs`.
 *
 * Usage:
 *   node docs/design/scripts/visual-regression.mjs --update  # capture baseline PNGs
 *   node docs/design/scripts/visual-regression.mjs           # verify against baseline
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')
const BASELINE_DIR = resolve(ROOT, 'docs/design/visual-baseline')
const DIFF_DIR = resolve(ROOT, '.artifacts/visual-diff')
const PORT = 3190
const PALETTES = ['light', 'dark', 'hc-light', 'hc-dark']
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '390', width: 390, height: 844 },
]
const ANCHORS = [
  { name: 'actions', selector: '#catalog-actions' },
  { name: 'overlays', selector: '#catalog-overlays' },
  { name: 'status', selector: '#catalog-status' },
  { name: 'code', selector: '#catalog-code' },
  { name: 'markdown', selector: '#catalog-markdown' },
  { name: 'brand', selector: '#catalog-brand' },
]
const PIXELMATCH_THRESHOLD = 0.1
const MAX_MISMATCH_RATIO = 0.005

const requireFromWeb = createRequire(resolve(ROOT, 'apps/web/package.json'))
const { chromium } = requireFromWeb('playwright')

export async function startIsolatedWebServer(port = PORT) {
  const taHome = mkdtempSync(resolve(tmpdir(), 'ta-visual-'))
  const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const child = spawn(
    pnpmCmd,
    ['traceagent', 'web', '--no-open', '--port', String(port)],
    {
      cwd: ROOT,
      env: { ...process.env, TA_HOME: taHome, TRACEAGENT_LANG: 'en' },
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )

  let logs = ''
  const baseUrl = await new Promise((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => {
      rejectUrl(new Error(`Timed out waiting for traceagent web on port ${port}.\nLogs:\n${logs}`))
    }, 45_000)

    const onChunk = (chunk) => {
      const text = chunk.toString('utf8')
      logs += text
      const match = new RegExp(`https?://127\\.0\\.0\\.1:${port}/[^\\s]*`).exec(logs)
      if (match) {
        clearTimeout(timer)
        resolveUrl(match[0])
      }
    }

    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectUrl(new Error(`traceagent web exited prematurely (${code}).\nLogs:\n${logs}`))
    })
  })

  const stop = async () => {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' })
    } else if (!child.killed) {
      child.kill('SIGTERM')
    }
    rmSync(taHome, { recursive: true, force: true })
  }

  return { baseUrl, stop }
}

export async function launchChromium() {
  for (const opts of [
    { headless: true },
    { headless: true, channel: 'msedge' },
    { headless: true, channel: 'chrome' },
  ]) {
    try {
      return await chromium.launch(opts)
    } catch {
      // Try next available Chromium-based binary.
    }
  }
  throw new Error('Unable to launch Chromium, Edge, or Chrome via Playwright.')
}

async function run({ update = false } = {}) {
  const { baseUrl, stop } = await startIsolatedWebServer(PORT)
  let browser
  const failures = []
  let compared = 0

  try {
    browser = await launchChromium()
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'en-US',
      reducedMotion: 'reduce',
      deviceScaleFactor: 1,
    })
    const page = await context.newPage()
    page.on('pageerror', err => { console.error(`PAGE ERROR: ${err.message}`) })
    // Authenticate once via token URL so the signed cookie persists across ?catalog routes.
    await page.goto(baseUrl, { waitUntil: 'load' })
    const origin = new URL(baseUrl).origin

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      for (const palette of PALETTES) {
        const target = new URL(origin)
        target.searchParams.set('catalog', '1')
        target.searchParams.set('palette', palette)
        await page.goto(target.toString(), { waitUntil: 'load' })
        await page.waitForSelector('[data-catalog-root]', { timeout: 15_000 })
        await page.evaluate(() => document.fonts.ready)

        for (const anchor of ANCHORS) {
          const loc = page.locator(anchor.selector)
          await loc.scrollIntoViewIfNeeded()
          const shot = await loc.screenshot({ animations: 'disabled' })
          const relPath = `${vp.name}/${palette}/${anchor.name}.png`
          const basePath = resolve(BASELINE_DIR, relPath)

          if (update) {
            mkdirSync(dirname(basePath), { recursive: true })
            writeFileSync(basePath, shot)
            compared++
            continue
          }

          if (!existsSync(basePath)) {
            failures.push(`${relPath}: missing baseline`)
            continue
          }

          const actual = PNG.sync.read(shot)
          const expected = PNG.sync.read(readFileSync(basePath))
          if (actual.width !== expected.width || actual.height !== expected.height) {
            failures.push(`${relPath}: dimensions ${actual.width}x${actual.height} != baseline ${expected.width}x${expected.height}`)
            continue
          }

          const diff = new PNG({ width: expected.width, height: expected.height })
          const mismatched = pixelmatch(
            expected.data,
            actual.data,
            diff.data,
            expected.width,
            expected.height,
            { threshold: PIXELMATCH_THRESHOLD },
          )
          const ratio = mismatched / (expected.width * expected.height)
          compared++
          if (ratio > MAX_MISMATCH_RATIO) {
            const diffPath = resolve(DIFF_DIR, relPath)
            mkdirSync(dirname(diffPath), { recursive: true })
            writeFileSync(diffPath, PNG.sync.write(diff))
            failures.push(`${relPath}: ${(ratio * 100).toFixed(2)}% mismatched pixels (${mismatched})`)
          }
        }
      }
    }

    if (update) {
      console.log(`Updated ${compared} visual baseline screenshots in docs/design/visual-baseline/`)
    } else if (failures.length > 0) {
      for (const f of failures) console.error(`VISUAL REGRESSION: ${f}`)
      process.exitCode = 1
    } else {
      console.log(`visual-regression ok (${compared} screenshots matched within ${(MAX_MISMATCH_RATIO * 100).toFixed(2)}% tolerance)`)
    }
  } finally {
    await browser?.close()
    await stop()
  }
}

// import.meta.main is undefined before Node 22.19, so the entry path is compared as well.
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  await run({ update: process.argv.includes('--update') })
}
