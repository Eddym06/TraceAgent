#!/usr/bin/env node
/**
 * Dry-run simulation codemod for migrating `var(--dsw-*)` to `var(--ta-*)`.
 *
 * Reads the `--dsw-alias-*` mapping block in
 * `packages/client/ui-theme/src/styles/traceagent-tokens.css` and scans
 * `packages/client` sources without writing any files.
 *
 *   node docs/design/scripts/migrate-dsw-tokens.mjs
 *   node docs/design/scripts/migrate-dsw-tokens.mjs --json
 */
import { globSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const tokensPath = resolve(root, 'packages/client/ui-theme/src/styles/traceagent-tokens.css')

/**
 * Parse `--dsw-alias-*` declarations in `traceagent-tokens.css` into unique `--ta-*` targets
 * versus non-unique / fallback expressions that require manual review.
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

const tokensCss = readFileSync(tokensPath, 'utf8')
const { unique, nonUnique } = parseDswAliasMap(tokensCss)

const files = globSync('packages/client/*/src/**/*.{css,ts,tsx}', { cwd: root })
  .map(file => file.replaceAll('\\', '/'))
  .filter(file =>
    file !== 'packages/client/ui-theme/src/styles/traceagent-tokens.css'
    && file !== 'packages/client/ui-theme/src/styles/design-platform.css',
  )
  .sort()

let totalDswUsages = 0
let uniqueAliasUsages = 0
let nonUniqueAliasUsages = 0
let undefinedAliasUsages = 0
let nonAliasDswUsages = 0

const byUniqueTarget = new Map()
const manualAliases = new Map()
const undefinedAliases = new Map()
const filesWithMigratable = new Set()

for (const rel of files) {
  const content = readFileSync(resolve(root, rel), 'utf8')
  for (const match of content.matchAll(/var\(\s*(--dsw-[\w-]+)/g)) {
    totalDswUsages += 1
    const token = match[1]
    if (!token.startsWith('--dsw-alias-')) {
      nonAliasDswUsages += 1
      continue
    }
    const target = unique.get(token)
    if (target !== undefined) {
      uniqueAliasUsages += 1
      filesWithMigratable.add(rel)
      byUniqueTarget.set(`${token} -> ${target}`, (byUniqueTarget.get(`${token} -> ${target}`) ?? 0) + 1)
    } else if (nonUnique.has(token)) {
      nonUniqueAliasUsages += 1
      manualAliases.set(token, (manualAliases.get(token) ?? 0) + 1)
    } else {
      undefinedAliasUsages += 1
      undefinedAliases.set(token, (undefinedAliases.get(token) ?? 0) + 1)
    }
  }
}

const summary = {
  dryRun: true,
  filesScanned: files.length,
  filesWithMigratableAliases: filesWithMigratable.size,
  definedUniqueAliases: unique.size,
  definedNonUniqueAliases: nonUnique.size,
  totalDswUsages,
  uniqueAliasUsages,
  nonUniqueAliasUsages,
  undefinedAliasUsages,
  nonAliasDswUsages,
  topUniqueMappings: [...byUniqueTarget.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([mapping, count]) => ({ mapping, count })),
  manualAliases: [...manualAliases.entries()].map(([token, count]) => ({ token, count })),
  undefinedAliases: [...undefinedAliases.entries()].map(([token, count]) => ({ token, count })),
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(summary, null, 2))
} else {
  console.log(`migrate-dsw-tokens (dry-run; 0 files modified, scanned ${relative(root, resolve(root, 'packages/client'))} = ${files.length} files):`)
  console.log(`  total var(--dsw-*): ${totalDswUsages}`)
  console.log(`  unique --dsw-alias-* -> --ta-* mappings: ${uniqueAliasUsages} across ${filesWithMigratable.size} file(s)`)
  console.log(`  non-unique --dsw-alias-* (manual review): ${nonUniqueAliasUsages}`)
  console.log(`  undefined --dsw-alias-* (errors): ${undefinedAliasUsages}`)
  console.log(`  other var(--dsw-*) (specific/static): ${nonAliasDswUsages}`)
}
