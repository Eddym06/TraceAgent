#!/usr/bin/env node
/**
 * Ratchet runner for client CSS token lint (`stylelint`).
 * Fails if any file introduces new `color-no-hex` or `declaration-property-value-disallowed-list`
 * violations beyond `docs/design/stylelint-baseline.json`.
 *
 * Usage:
 *   node docs/design/scripts/lint-css.mjs           # fail on new/increased violations
 *   node docs/design/scripts/lint-css.mjs --update  # record current baseline
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import stylelint from 'stylelint'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')
const BASELINE_PATH = resolve(ROOT, 'docs/design/stylelint-baseline.json')
const TARGET_GLOBS = [
  'packages/*/*/src/**/*.css',
  'apps/web/src/**/*.css',
]

function hintFor(rule) {
  if (rule === 'color-no-hex') return 'Use semantic --ta-* tokens (see docs/design/TOKENS.md).'
  if (rule === 'declaration-property-value-disallowed-list') {
    return 'Use --ta-radius-{sm,md,lg,xl}/--ta-radius-pill or --ta-ring-width + --ta-focus.'
  }
  return 'Follow docs/design/TOKENS.md.'
}

export async function runCssLint({ update = false } = {}) {
  const result = await stylelint.lint({
    cwd: ROOT,
    configFile: resolve(ROOT, 'stylelint.config.mjs'),
    files: TARGET_GLOBS,
  })

  const currentByFile = {}
  const warningsByFileRule = new Map()
  let total = 0

  for (const res of result.results) {
    if (res.ignored) continue
    const rel = relative(ROOT, res.source).replaceAll('\\', '/')
    for (const w of res.warnings) {
      if (w.rule === 'CssSyntaxError') {
        throw new Error(`CSS syntax error in ${rel}:${w.line}:${w.column}: ${w.text}`)
      }
      total++
      currentByFile[rel] ??= {}
      currentByFile[rel][w.rule] = (currentByFile[rel][w.rule] ?? 0) + 1
      const key = `${rel}\0${w.rule}`
      const list = warningsByFileRule.get(key) ?? []
      list.push(w)
      warningsByFileRule.set(key, list)
    }
  }

  const sortedFiles = Object.fromEntries(
    Object.keys(currentByFile)
      .sort()
      .map(file => [
        file,
        Object.fromEntries(Object.entries(currentByFile[file]).sort(([a], [b]) => a.localeCompare(b))),
      ]),
  )

  if (update) {
    const payload = {
      rules: ['color-no-hex', 'declaration-property-value-disallowed-list'],
      totalViolations: total,
      byFile: sortedFiles,
      updatedAt: new Date().toISOString().slice(0, 10),
    }
    writeFileSync(BASELINE_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    console.log(`Updated docs/design/stylelint-baseline.json (${total} baseline violations across ${Object.keys(sortedFiles).length} files)`)
    return { ok: true, total, regressions: [] }
  }

  if (!existsSync(BASELINE_PATH)) {
    throw new Error('Missing docs/design/stylelint-baseline.json — run node docs/design/scripts/lint-css.mjs --update')
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  const baseByFile = baseline.byFile ?? {}
  const regressions = []

  for (const [file, rules] of Object.entries(sortedFiles)) {
    for (const [rule, count] of Object.entries(rules)) {
      const allowed = baseByFile[file]?.[rule] ?? 0
      if (count > allowed) {
        const items = warningsByFileRule.get(`${file}\0${rule}`) ?? []
        regressions.push({ file, rule, count, allowed, items })
      }
    }
  }

  if (regressions.length > 0) {
    for (const reg of regressions) {
      console.error(`${reg.file} [${reg.rule}]: ${reg.count} violation(s) > baseline ${reg.allowed}. ${hintFor(reg.rule)}`)
      for (const w of reg.items) {
        console.error(`  ${reg.file}:${w.line}:${w.column} ${w.text}`)
      }
    }
    return { ok: false, total, regressions }
  }

  console.log(`lint:css ok (${total} baseline violations <= ${baseline.totalViolations} allowed)`)
  return { ok: true, total, regressions: [] }
}

// import.meta.main is undefined before Node 22.19, so the entry path is compared as well.
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const update = process.argv.includes('--update')
  const { ok } = await runCssLint({ update })
  if (!ok) process.exit(1)
}
