#!/usr/bin/env node
/**
 * Codemod for migrating direct `var(--dsw-alias-*)` references to `var(--ta-*)`.
 *
 * Reads the `--dsw-alias-*` mapping block in
 * `packages/client/ui-theme/src/styles/traceagent-tokens.css` and scans
 * `packages/client` sources. Runs in dry-run simulation mode by default; pass
 * `--write` to update files on disk, and optional `--package <name>` to scope
 * to one client package.
 *
 *   node docs/design/scripts/migrate-dsw-tokens.mjs
 *   node docs/design/scripts/migrate-dsw-tokens.mjs --package ui-plan --write
 *   node docs/design/scripts/migrate-dsw-tokens.mjs --json
 */
import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const tokensPath = resolve(root, 'packages/client/ui-theme/src/styles/traceagent-tokens.css')

const args = process.argv.slice(2)
const writeMode = args.includes('--write')
const jsonMode = args.includes('--json')
const packageFlagIndex = args.indexOf('--package')
const targetPackage = packageFlagIndex >= 0 ? args[packageFlagIndex + 1] : undefined
if (packageFlagIndex >= 0 && (!targetPackage || targetPackage.startsWith('--'))) {
  console.error('migrate-dsw-tokens: --package requires a package directory name under packages/client')
  process.exit(1)
}

/**
 * Scrollbar aliases whose exact `--dsw-alias-scrollbar-*` spelling is asserted
 * by `packages/client/ui-theme/tests/scrollbar-styles.client.spec.ts`.
 */
const SCROLLBAR_CONTRACT_ALIASES = new Set([
  '--dsw-alias-scrollbar-bg-l1',
  '--dsw-alias-scrollbar-bg-l2',
  '--dsw-alias-scrollbar-hover-l1',
  '--dsw-alias-scrollbar-hover-l2',
])

/**
 * Parse `--dsw-alias-*` declarations in `traceagent-tokens.css` into unique
 * single-token `--ta-*` targets versus non-unique / fallback / compound values.
 */
function parseDswAliasMap(css) {
  const unique = new Map()
  const nonUnique = new Map()
  for (const match of css.matchAll(/(--dsw-alias-[\w-]+):\s*([^;]+);/g)) {
    const alias = match[1]
    const value = match[2].trim()
    const singleTa = /^var\((--ta-[\w-]+)\)$/.exec(value)
    if (singleTa !== null) {
      unique.set(alias, singleTa[1])
    } else {
      nonUnique.set(alias, value)
    }
  }
  return { unique, nonUnique }
}

/**
 * Return true when `offset` lies inside a `color-mix(...)` function call.
 */
function isInsideColorMix(content, offset) {
  let depth = 0
  for (let i = offset - 1; i >= 0; i -= 1) {
    const ch = content[i]
    if (ch === ';' || ch === '{' || ch === '}') return false
    if (ch === ')') {
      depth += 1
    } else if (ch === '(') {
      if (depth === 0) {
        const before = content.slice(Math.max(0, i - 16), i)
        if (/color-mix\s*$/.test(before)) return true
      } else {
        depth -= 1
      }
    }
  }
  return false
}

/**
 * Read balanced `var(...)` argument text starting right after `var(` up to its matching `)`.
 */
function readBalancedCall(content, openParenIndex) {
  let depth = 1
  for (let i = openParenIndex + 1; i < content.length; i += 1) {
    const ch = content[i]
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return content.slice(openParenIndex + 1, i)
    }
  }
  return ''
}

const tokensCss = readFileSync(tokensPath, 'utf8')
const { unique, nonUnique } = parseDswAliasMap(tokensCss)

const globPattern = targetPackage
  ? `packages/client/${targetPackage}/src/**/*.{css,ts,tsx}`
  : 'packages/client/*/src/**/*.{css,ts,tsx}'

const files = globSync(globPattern, { cwd: root })
  .map(file => file.replaceAll('\\', '/'))
  .filter(file =>
    file !== 'packages/client/ui-theme/src/styles/traceagent-tokens.css'
    && file !== 'packages/client/ui-theme/src/styles/design-platform.css',
  )
  .sort()

let totalDswUsages = 0
let migratableUsages = 0
let fallbackUsagesCount = 0
let colorMixUsagesCount = 0
let scrollbarContractUsagesCount = 0
let nonUniqueAliasUsages = 0
let undefinedAliasUsages = 0
let nonAliasDswUsages = 0

const byUniqueTarget = new Map()
const byPackage = new Map()
const manualAliases = new Map()
const undefinedAliases = new Map()
const fallbackUsages = []
const colorMixUsages = []
const scrollbarUsages = new Map()
const modifiedFiles = new Set()

const VAR_START_RE = /var\(\s*(--dsw-[\w-]+)([,)])?/g

for (const rel of files) {
  const pkg = rel.split('/')[2]
  const abs = resolve(root, rel)
  const content = readFileSync(abs, 'utf8')
  const replacements = []

  for (const match of content.matchAll(VAR_START_RE)) {
    totalDswUsages += 1
    const full = match[0]
    const token = match[1]
    const delimiter = match[2]
    const offset = match.index ?? 0

    if (!token.startsWith('--dsw-alias-')) {
      nonAliasDswUsages += 1
      continue
    }

    if (delimiter === ',') {
      fallbackUsagesCount += 1
      const openParen = content.indexOf('(', offset)
      const inner = openParen >= 0 ? readBalancedCall(content, openParen) : token
      fallbackUsages.push({ file: rel, expr: `var(${inner})` })
      continue
    }

    // Only rewrite simple `var(--dsw-alias-*)` calls (closing paren immediately after optional whitespace).
    const simpleMatch = /^var\(\s*(--dsw-alias-[\w-]+)\s*\)/.exec(content.slice(offset))
    if (simpleMatch === null) {
      fallbackUsagesCount += 1
      fallbackUsages.push({ file: rel, expr: full })
      continue
    }

    if (isInsideColorMix(content, offset)) {
      colorMixUsagesCount += 1
      colorMixUsages.push({ file: rel, expr: simpleMatch[0] })
      continue
    }

    if (SCROLLBAR_CONTRACT_ALIASES.has(token)) {
      scrollbarContractUsagesCount += 1
      scrollbarUsages.set(token, (scrollbarUsages.get(token) ?? 0) + 1)
      continue
    }

    const target = unique.get(token)
    if (target !== undefined) {
      migratableUsages += 1
      modifiedFiles.add(rel)
      byPackage.set(pkg, (byPackage.get(pkg) ?? 0) + 1)
      byUniqueTarget.set(`${token} -> ${target}`, (byUniqueTarget.get(`${token} -> ${target}`) ?? 0) + 1)
      replacements.push({ start: offset, end: offset + simpleMatch[0].length, text: `var(${target})` })
    } else if (nonUnique.has(token)) {
      nonUniqueAliasUsages += 1
      manualAliases.set(token, (manualAliases.get(token) ?? 0) + 1)
    } else {
      undefinedAliasUsages += 1
      undefinedAliases.set(token, (undefinedAliases.get(token) ?? 0) + 1)
    }
  }

  if (writeMode && replacements.length > 0) {
    let nextContent = ''
    let cursor = 0
    for (const item of replacements) {
      nextContent += content.slice(cursor, item.start) + item.text
      cursor = item.end
    }
    nextContent += content.slice(cursor)
    if (nextContent !== content) {
      writeFileSync(abs, nextContent, 'utf8')
    }
  }
}

const summary = {
  dryRun: !writeMode,
  ...(targetPackage ? { package: targetPackage } : {}),
  filesScanned: files.length,
  filesModified: modifiedFiles.size,
  definedUniqueAliases: unique.size,
  definedNonUniqueAliases: nonUnique.size,
  totalDswUsages,
  migratableUsages,
  skipped: {
    fallbackUsages: fallbackUsagesCount,
    colorMixUsages: colorMixUsagesCount,
    scrollbarContractUsages: scrollbarContractUsagesCount,
    nonUniqueAliasUsages,
    undefinedAliasUsages,
    nonAliasDswUsages,
  },
  byPackage: [...byPackage.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([pkg, count]) => ({ package: pkg, count })),
  topUniqueMappings: [...byUniqueTarget.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([mapping, count]) => ({ mapping, count })),
  nonUniqueDefinitions: [...nonUnique.entries()].map(([token, value]) => ({ token, value })),
  manualAliases: [...manualAliases.entries()].map(([token, count]) => ({ token, count })),
  undefinedAliases: [...undefinedAliases.entries()].map(([token, count]) => ({ token, count })),
  scrollbarContractAliases: [...scrollbarUsages.entries()].map(([token, count]) => ({ token, count })),
  fallbackExpressions: fallbackUsages,
  colorMixExpressions: colorMixUsages,
}

if (jsonMode) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  const modeLabel = writeMode ? 'write' : 'dry-run; 0 files modified'
  console.log(`migrate-dsw-tokens (${modeLabel}, scanned ${relative(root, resolve(root, 'packages/client'))} = ${files.length} files):`)
  console.log(`  total var(--dsw-*): ${totalDswUsages}`)
  console.log(`  migrated/migratable --dsw-alias-* -> --ta-*: ${migratableUsages} across ${modifiedFiles.size} file(s)`)
  console.log(`  skipped fallback var(--dsw-alias-*, ...): ${fallbackUsagesCount}`)
  console.log(`  skipped inside color-mix(...): ${colorMixUsagesCount}`)
  console.log(`  skipped scrollbar contract (--dsw-alias-scrollbar-*): ${scrollbarContractUsagesCount}`)
  console.log(`  skipped non-unique --dsw-alias-* (manual review): ${nonUniqueAliasUsages}`)
  console.log(`  skipped undefined --dsw-alias-*: ${undefinedAliasUsages}`)
  console.log(`  other var(--dsw-*) (specific/static): ${nonAliasDswUsages}`)
  if (fallbackUsages.length > 0) {
    console.log('  fallback expressions (kept):')
    for (const item of fallbackUsages) console.log(`    ${item.file}: ${item.expr}`)
  }
  if (colorMixUsages.length > 0) {
    console.log('  color-mix expressions (kept):')
    for (const item of colorMixUsages) console.log(`    ${item.file}: ${item.expr}`)
  }
  if (manualAliases.size > 0) {
    console.log('  non-unique alias usages (kept):')
    for (const [token, count] of manualAliases) console.log(`    ${token} (${count}x -> ${nonUnique.get(token)})`)
  }
}
