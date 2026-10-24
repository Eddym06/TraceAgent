/**
 * Verify that no compiler output sits beside its source. A stray `tsc` run
 * without the leaf project's `outDir` emits `*.js`, `*.js.map`, `*.d.ts`, and
 * `*.d.ts.map` into `src/`, where the linter and the type programs then read
 * them as sources: the ignored copies stay invisible until a real `.d.ts`
 * leaks into review. Declarations that are sources (a module shim, an asset
 * declaration) have no matching `.ts` and stay allowed.
 */
import { readdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const EMITTED_EXTENSIONS = ['.js', '.js.map', '.d.ts', '.d.ts.map'] as const
const SOURCE_EXTENSIONS = ['.ts', '.tsx'] as const

/**
 * Collect every `src` directory the packages own.
 * @param directory - repo-relative directory to scan.
 * @param depth - remaining nesting allowed before a `src` is required.
 * @returns absolute paths of the `src` directories found.
 */
async function sourceDirectories(directory: string, depth: number): Promise<string[]> {
  if (depth < 0) return []
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return [] // a group without the expected nesting yet
  }
  const found: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const path = join(directory, entry.name)
    if (entry.name === 'src') {
      found.push(path)
      continue
    }
    found.push(...await sourceDirectories(path, depth - 1))
  }
  return found
}

/**
 * Report emitted output that shadows a TypeScript source in one directory.
 * @param directory - absolute `src` directory to inspect.
 * @returns one repo-relative path per emitted file.
 */
async function emittedFiles(directory: string): Promise<string[]> {
  const names = await readdir(directory)
  const sources = new Set(names)
  const emitted: string[] = []
  for (const name of names) {
    for (const extension of EMITTED_EXTENSIONS) {
      if (!name.endsWith(extension)) continue
      const stem = name.slice(0, -extension.length)
      if (!SOURCE_EXTENSIONS.some(source => sources.has(`${stem}${source}`))) continue
      emitted.push(relative(root, join(directory, name)))
      break
    }
  }
  return emitted
}

const directories = [
  ...await sourceDirectories(join(root, 'packages'), 2),
  ...await sourceDirectories(join(root, 'vendor'), 1),
  ...await sourceDirectories(join(root, 'native'), 4),
]
if (directories.length === 0) throw new Error('verify-src-emit: found no package src directory to scan')

const violations: string[] = []
for (const directory of directories) violations.push(...await emittedFiles(directory))

if (violations.length > 0) {
  console.error(
    `verify-src-emit: ${String(violations.length)} compiler output file(s) sit beside their source:`,
  )
  for (const violation of violations.sort()) console.error(`  - ${violation}`)
  console.error('Remove them; a leaf build writes to its declared outDir (lib/types).')
  process.exit(1)
}
