#!/usr/bin/env node
/**
 * Run `axe-core` accessibility audits via Playwright against an isolated
 * `traceagent web` server on port 3190 across:
 *   - 4 states: hero (empty workspace/chat), settings-general, command-palette, catalog
 *   - 4 palettes: light, dark, hc-light, hc-dark
 *   - 2 widths: 1440px (desktop), 390px (mobile)
 *
 * Usage:
 *   node docs/design/scripts/axe-audit.mjs --out docs/design/axe/antes.json
 *   node docs/design/scripts/axe-audit.mjs --out docs/design/axe/despues.json
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { launchChromium, startIsolatedWebServer } from './visual-regression.mjs'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')
const PORT = 3190
const PALETTES = ['light', 'dark', 'hc-light', 'hc-dark']
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '390', width: 390, height: 844 },
]

const requireFromRoot = createRequire(resolve(ROOT, 'package.json'))
const AXE_PATH = requireFromRoot.resolve('axe-core')

async function applyPalette(page, palette) {
  await page.evaluate((p) => {
    const dark = p === 'dark' || p === 'hc-dark'
    const hc = p === 'hc-light' || p === 'hc-dark'
    if (dark) document.body.dataset.dsDarkTheme = ''
    else delete document.body.dataset.dsDarkTheme
    if (hc) document.body.dataset.taContrast = 'high'
    else delete document.body.dataset.taContrast
  }, palette)
  // Allow one animation frame for styles/computed colors to settle.
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
}

async function runAxe(page) {
  const hasAxe = await page.evaluate(() => typeof window.axe !== 'undefined')
  if (!hasAxe) {
    await page.addScriptTag({ path: AXE_PATH })
  }
  return await page.evaluate(async () => {
    // @ts-ignore injected by axe-core script tag
    const res = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] },
      resultTypes: ['violations'],
    })
    return {
      violations: res.violations.map(v => ({
        id: v.id,
        impact: v.impact ?? 'minor',
        description: v.description,
        help: v.help,
        helpUrl: v.helpUrl,
        nodeCount: v.nodes.length,
        nodes: v.nodes.slice(0, 5).map(n => ({
          target: n.target,
          failureSummary: n.failureSummary ?? '',
        })),
      })),
    }
  })
}

async function dismissOnboardingIfPresent(page) {
  const welcome = page.getByRole('dialog', { name: 'Welcome to TraceAgent' })
  if (await welcome.isVisible().catch(() => false)) {
    const continueBtn = welcome.getByRole('button', { name: 'Continue' })
    if (await continueBtn.isVisible().catch(() => false)) {
      await continueBtn.click()
      await welcome.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
    }
  }
}

async function openSettingsGeneral(page, isMobile) {
  let openedNav = false
  const settingsBtn = page.getByRole('button', { name: 'Settings', exact: true })
  if (isMobile) {
    const box = await settingsBtn.boundingBox().catch(() => null)
    if (box === null || box.x < 0) {
      const navBtn = page.locator('button[class*="mobileBarButton"]').first()
      if (await navBtn.isVisible().catch(() => false)) {
        await navBtn.click({ timeout: 5_000 })
        openedNav = true
      }
    }
  }
  await settingsBtn.waitFor({ state: 'visible', timeout: 8_000 })
  await settingsBtn.click({ timeout: 5_000 })
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.waitFor({ state: 'visible', timeout: 8_000 })
  return async () => {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
    if (openedNav) {
      await page.keyboard.press('Escape')
    }
  }
}

async function openCommandPalette(page) {
  await page.keyboard.press('Control+k')
  const paletteDialog = page.locator('[role="dialog"]').last()
  await paletteDialog.waitFor({ state: 'visible', timeout: 5_000 })
  return async () => {
    await page.keyboard.press('Escape')
    await paletteDialog.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
  }
}

function summarizeRuns(runs) {
  const byImpact = { critical: 0, serious: 0, moderate: 0, minor: 0 }
  const rules = new Map()
  for (const run of runs) {
    for (const v of run.violations) {
      byImpact[v.impact] = (byImpact[v.impact] ?? 0) + v.nodeCount
      const entry = rules.get(v.id) ?? {
        id: v.id,
        impact: v.impact,
        help: v.help,
        totalNodes: 0,
        scenarios: new Set(),
        sampleTargets: new Set(),
      }
      entry.totalNodes += v.nodeCount
      entry.scenarios.add(`${run.state}@${run.viewport}/${run.palette}`)
      for (const n of v.nodes) {
        if (entry.sampleTargets.size < 4) entry.sampleTargets.add(n.target.join(' '))
      }
      rules.set(v.id, entry)
    }
  }
  return {
    totalRuns: runs.length,
    byImpact,
    rules: [...rules.values()]
      .map(r => ({
        id: r.id,
        impact: r.impact,
        help: r.help,
        totalNodes: r.totalNodes,
        scenarioCount: r.scenarios.size,
        scenarios: [...r.scenarios].slice(0, 6),
        sampleTargets: [...r.sampleTargets],
      }))
      .sort((a, b) => b.totalNodes - a.totalNodes || a.id.localeCompare(b.id)),
  }
}

async function main() {
  const outIdx = process.argv.indexOf('--out')
  const outRel = outIdx >= 0 ? process.argv[outIdx + 1] : 'docs/design/axe/antes.json'
  const outPath = resolve(ROOT, outRel)

  const { baseUrl, stop } = await startIsolatedWebServer(PORT)
  let browser
  const runs = []

  try {
    browser = await launchChromium()
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'en-US',
      reducedMotion: 'reduce',
      bypassCSP: true,
    })
    const page = await context.newPage()
    await page.goto(baseUrl, { waitUntil: 'load' })
    const origin = new URL(baseUrl).origin
    console.log('[axe] server ready:', origin)

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const appUrl = new URL(origin)
      await page.goto(appUrl.toString(), { waitUntil: 'load' })
      await page.locator('[data-composer-input], main, [role="main"]').first().waitFor({ state: 'visible', timeout: 20_000 })
      if (vp.width >= 600) {
        await page.getByRole('button', { name: 'Settings', exact: true }).waitFor({ state: 'visible', timeout: 15_000 })
      }
      await dismissOnboardingIfPresent(page)
      console.log(`[axe] live app loaded at ${vp.name}`)

      for (const palette of PALETTES) {
        await applyPalette(page, palette)
        const heroRes = await runAxe(page)
        runs.push({ state: 'hero', viewport: vp.name, palette, violations: heroRes.violations })
        console.log(`[axe] hero ${vp.name}/${palette}: ${heroRes.violations.length} rule(s)`)

        try {
          const closeSettings = await openSettingsGeneral(page, vp.width < 600)
          await applyPalette(page, palette)
          const settingsRes = await runAxe(page)
          runs.push({ state: 'settings-general', viewport: vp.name, palette, violations: settingsRes.violations })
          console.log(`[axe] settings ${vp.name}/${palette}: ${settingsRes.violations.length} rule(s)`)
          await closeSettings()
        } catch (err) {
          const msg = err instanceof Error ? err.message.split('\n')[0] : String(err)
          runs.push({
            state: 'settings-general',
            viewport: vp.name,
            palette,
            error: msg,
            violations: [],
          })
          console.log(`[axe] settings ${vp.name}/${palette}: ERROR (${msg})`)
        }

        try {
          const closePalette = await openCommandPalette(page)
          await applyPalette(page, palette)
          const cmdRes = await runAxe(page)
          runs.push({ state: 'command-palette', viewport: vp.name, palette, violations: cmdRes.violations })
          console.log(`[axe] command-palette ${vp.name}/${palette}: ${cmdRes.violations.length} rule(s)`)
          await closePalette()
        } catch (err) {
          const msg = err instanceof Error ? err.message.split('\n')[0] : String(err)
          runs.push({
            state: 'command-palette',
            viewport: vp.name,
            palette,
            error: msg,
            violations: [],
          })
          console.log(`[axe] command-palette ${vp.name}/${palette}: ERROR (${msg})`)
        }
      }

      for (const palette of PALETTES) {
        const catUrl = new URL(origin)
        catUrl.searchParams.set('catalog', '1')
        catUrl.searchParams.set('palette', palette)
        await page.goto(catUrl.toString(), { waitUntil: 'load' })
        await page.waitForSelector('[data-catalog-root]', { timeout: 15_000 })
        await page.evaluate(() => document.fonts.ready)
        const catRes = await runAxe(page)
        runs.push({ state: 'catalog', viewport: vp.name, palette, violations: catRes.violations })
        console.log(`[axe] catalog ${vp.name}/${palette}: ${catRes.violations.length} rule(s)`)
      }
    }

    const report = {
      generatedAt: new Date().toISOString(),
      summary: summarizeRuns(runs),
      runs,
    }
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
    console.log(`Wrote ${outRel} (${runs.length} audit runs, byImpact=${JSON.stringify(report.summary.byImpact)})`)
  } finally {
    await browser?.close()
    await stop()
  }
}

// import.meta.main is undefined before Node 22.19, so the entry path is compared as well.
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
}
