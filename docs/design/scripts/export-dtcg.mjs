#!/usr/bin/env node
/**
 * Zero-dependency W3C Design Tokens (DTCG) generator for TraceAgent Hilo tokens.
 *
 * Usage:
 *   node docs/design/scripts/export-dtcg.mjs          # write tokens/hilo.tokens.json
 *   node docs/design/scripts/export-dtcg.mjs --check  # exit 1 if stale
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')
const TOKENS_CSS = resolve(ROOT, 'packages/client/ui-theme/src/styles/traceagent-tokens.css')
const BRAND_CSS = resolve(ROOT, 'packages/client/ui-theme/src/styles/traceagent-brand.css')
const OUT_FILE = resolve(ROOT, 'tokens/hilo.tokens.json')

function extractDecls(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, 'g')
  const map = new Map()
  for (const m of css.matchAll(re)) {
    for (const d of m[1].matchAll(/(--ta-[\w-]+)\s*:\s*([^;]+);/g)) {
      map.set(d[1], d[2].replace(/\s+/g, ' ').trim())
    }
  }
  return map
}

function inferType(name, value) {
  if (/^oklch\(/i.test(value) || /^rgb\(/i.test(value) || /^#/.test(value)) return 'color'
  if (/cubic-bezier\(/i.test(value)) return 'cubicBezier'
  if (/^\d+(?:\.\d+)?(?:ms|s)$/.test(value)) return 'duration'
  if (/^-?\d+(?:\.\d+)?(?:px|rem|em|%)$/.test(value) && !name.includes('density')) return 'dimension'
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return 'number'
  if (name.includes('shadow')) return 'shadow'
  return 'other'
}

function refPathFor(varName) {
  if (varName.startsWith('--ta-ref-')) {
    const rest = varName.slice('--ta-ref-'.length)
    const idx = rest.indexOf('-')
    if (idx > 0) return `ref.${rest.slice(0, idx)}.${rest.slice(idx + 1)}`
  }
  return null
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeys(value[key])
    }
    return out
  }
  return value
}

export function generateDtcgJson() {
  const tokensCss = readFileSync(TOKENS_CSS, 'utf8')
  const brandCss = readFileSync(BRAND_CSS, 'utf8')

  const body = extractDecls(tokensCss, 'body')
  const dark = extractDecls(tokensCss, 'body[data-ds-dark-theme]')
  const hcLight = extractDecls(tokensCss, "body[data-ta-contrast='high']")
  const hcDark = extractDecls(tokensCss, "body[data-ds-dark-theme][data-ta-contrast='high']")
  const brand = extractDecls(brandCss, 'body')

  const ref = {}
  const scale = { text: {}, space: {}, radius: {}, motion: {} }
  const light = {}
  const component = { modal: {}, menu: {}, toast: {}, switch: {}, input: {}, toolbar: {}, glass: {} }

  const semanticKeys = new Set()

  const addSemanticEntry = (target, name, rawValue, modeName) => {
    const key = name.slice('--ta-'.length)
    const refMatch = /^var\((--ta-[\w-]+)\)$/.exec(rawValue)
    let $value = rawValue
    let $type = inferType(name, rawValue)
    if (refMatch) {
      const targetRef = refPathFor(refMatch[1])
      if (targetRef) {
        $value = `{${targetRef}}`
        $type = 'color'
      } else if (refMatch[1].startsWith('--ta-radius-')) {
        const rk = refMatch[1].slice('--ta-radius-'.length)
        if (scale.radius[rk]) {
          $value = `{scale.radius.${rk}}`
          $type = 'dimension'
        }
      } else {
        const sk = refMatch[1].slice('--ta-'.length)
        if (semanticKeys.has(sk)) {
          $value = `{semantic.${modeName}.${sk}}`
          $type = 'color'
        }
      }
    }
    target[key] = { $type, $value }
  }

  for (const [name, value] of body.entries()) {
    if (name.startsWith('--ta-ref-')) {
      const rest = name.slice('--ta-ref-'.length)
      const idx = rest.indexOf('-')
      const group = rest.slice(0, idx)
      const step = rest.slice(idx + 1)
      ref[group] ??= {}
      ref[group][step] = { $type: 'color', $value: value }
    } else if (name.startsWith('--ta-text-')) {
      scale.text[name.slice('--ta-text-'.length)] = { $type: inferType(name, value), $value: value }
    } else if (name.startsWith('--ta-space-')) {
      scale.space[name.slice('--ta-space-'.length)] = { $type: 'dimension', $value: value }
    } else if (name.startsWith('--ta-radius-')) {
      scale.radius[name.slice('--ta-radius-'.length)] = { $type: 'dimension', $value: value }
    } else if (name.startsWith('--ta-dur-') || name.startsWith('--ta-ease-') || name.startsWith('--ta-motion-')) {
      scale.motion[name.slice('--ta-'.length)] = { $type: inferType(name, value), $value: value }
    } else if (name.startsWith('--ta-toolbar-')) {
      component.toolbar[name.slice('--ta-toolbar-'.length)] = { $type: inferType(name, value), $value: value }
    } else if (!name.startsWith('--ta-density')) {
      semanticKeys.add(name.slice('--ta-'.length))
    }
  }

  for (const [name, value] of body.entries()) {
    const key = name.slice('--ta-'.length)
    if (semanticKeys.has(key)) addSemanticEntry(light, name, value, 'light')
  }

  const buildModeOverrides = (map, modeName, fallback) => {
    const out = {}
    for (const key of semanticKeys) {
      const raw = map.get(`--ta-${key}`)
      if (raw !== undefined) {
        addSemanticEntry(out, `--ta-${key}`, raw, modeName)
      } else if (fallback?.[key]) {
        out[key] = fallback[key]
      } else {
        out[key] = light[key]
      }
    }
    return out
  }

  const darkGroup = buildModeOverrides(dark, 'dark')
  const hcLightGroup = buildModeOverrides(hcLight, 'hcLight')
  const hcDarkGroup = buildModeOverrides(hcDark, 'hcDark', darkGroup)

  for (const [name, value] of brand.entries()) {
    for (const comp of ['modal', 'menu', 'toast', 'switch', 'input', 'glass']) {
      const prefix = `--ta-${comp}-`
      if (name.startsWith(prefix)) {
        const key = name.slice(prefix.length)
        const refMatch = /^var\((--ta-[\w-]+)\)$/.exec(value)
        let $value = value
        let $type = inferType(name, value)
        if (refMatch) {
          const inner = refMatch[1]
          if (inner.startsWith('--ta-radius-') && scale.radius[inner.slice('--ta-radius-'.length)]) {
            $value = `{scale.radius.${inner.slice('--ta-radius-'.length)}}`
            $type = 'dimension'
          } else if (semanticKeys.has(inner.slice('--ta-'.length))) {
            $value = `{semantic.light.${inner.slice('--ta-'.length)}}`
            $type = light[inner.slice('--ta-'.length)].$type
          }
        }
        component[comp][key] = { $type, $value }
      }
    }
    if (name === '--ta-radius-card' || name === '--ta-radius-pill') {
      scale.radius[name.slice('--ta-radius-'.length)] = { $type: 'dimension', $value: value }
    }
  }

  const doc = {
    $schema: 'https://tr.designtokens.org/format/',
    $description: 'TraceAgent Hilo design tokens exported directly from traceagent-tokens.css and traceagent-brand.css without external dependencies.',
    ref,
    semantic: {
      light,
      dark: darkGroup,
      hcLight: hcLightGroup,
      hcDark: hcDarkGroup,
    },
    scale,
    component,
  }

  return JSON.stringify(sortKeys(doc), null, 2) + '\n'
}

// import.meta.main is undefined before Node 22.19, so the entry path is compared as well.
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  const generated = generateDtcgJson()
  if (check) {
    if (!existsSync(OUT_FILE)) {
      console.error('Missing tokens/hilo.tokens.json — run node docs/design/scripts/export-dtcg.mjs')
      process.exit(1)
    }
    const current = readFileSync(OUT_FILE, 'utf8')
    if (current !== generated) {
      console.error('tokens/hilo.tokens.json is out of date — run node docs/design/scripts/export-dtcg.mjs')
      process.exit(1)
    }
    console.log('tokens/hilo.tokens.json ok (deterministic DTCG export matches source)')
  } else {
    mkdirSync(dirname(OUT_FILE), { recursive: true })
    writeFileSync(OUT_FILE, generated, 'utf8')
    console.log('Wrote tokens/hilo.tokens.json')
  }
}
