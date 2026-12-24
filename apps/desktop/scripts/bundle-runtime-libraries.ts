/**
 * Merge the ES modules of large pure libraries in the Desktop runtime, so a cold
 * launch reads tens of files for them instead of hundreds.
 * @module
 */

import { cpSync, existsSync, globSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { build } from 'esbuild'

/**
 * Packages safe to merge: ES modules that load no file relative to their own location.
 * A package that reads files or imports by computed path must not be listed.
 */
export const BUNDLED_RUNTIME_LIBRARIES: readonly string[] = ['typebox', 'zod']

/** ES module targets an `exports` value offers to `import`, as package-relative paths. */
function importTargets(value: unknown): string[] {
  if (typeof value === 'string') return /\.m?js$/u.test(value) ? [posix.normalize(value)] : []
  if (value === null || typeof value !== 'object') return []
  const conditions = value as Record<string, unknown>
  return importTargets(conditions.import ?? conditions.default)
}

function packageDirectories(modules: string, name: string): string[] {
  return globSync([`${name}/package.json`, `**/node_modules/${name}/package.json`], { cwd: modules })
    .map(manifest => join(modules, manifest, '..'))
}

function esModuleFiles(directory: string, moduleType: boolean): string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => !file.split('/').includes('node_modules') && (file.endsWith('.mjs') || (moduleType && file.endsWith('.js'))))
}

async function bundlePackage(directory: string): Promise<void> {
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
    type?: unknown
    exports?: Record<string, unknown>
  }
  const targets = Object.values(manifest.exports ?? {}).flatMap(importTargets)
  const entries = [...new Set(targets.flatMap(target => target.includes('*')
    ? globSync(target.replaceAll('*', '**/*'), { cwd: directory }).map(file => file.replaceAll('\\', '/'))
    : [target]))].filter(entry => existsSync(join(directory, entry)))
  if (entries.length === 0) throw new Error(`desktop runtime: ${directory} exports no ES module to bundle`)
  // One build shares each internal module once; separate builds per extension would duplicate its state.
  const extension = posix.extname(entries[0]!)
  if (entries.some(entry => posix.extname(entry) !== extension)) {
    throw new Error(`desktop runtime: ${directory} mixes .js and .mjs entries and cannot be bundled`)
  }
  const output = mkdtempSync(join(tmpdir(), 'ta-desktop-bundle-'))
  try {
    // Entry outputs keep their paths and extension, so the package's `exports` map stays valid.
    await build({
      absWorkingDir: directory,
      entryPoints: entries,
      outbase: '.',
      outdir: output,
      outExtension: { '.js': extension },
      chunkNames: 'bundled/[name]-[hash]',
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'node',
      packages: 'external',
      logLevel: 'error',
    })
    for (const file of esModuleFiles(directory, manifest.type === 'module')) rmSync(join(directory, file))
    cpSync(output, directory, { recursive: true })
  } finally {
    rmSync(output, { recursive: true, force: true })
  }
}

/**
 * Bundle every installed copy of the listed libraries in place. Run it before
 * the runtime tree is recorded, so the integrity record names the merged files.
 * @param modules - the runtime's `node_modules` directory.
 * @param names - packages to merge.
 */
export async function bundleRuntimeLibraries(
  modules: string,
  names: readonly string[] = BUNDLED_RUNTIME_LIBRARIES,
): Promise<void> {
  for (const name of names) {
    for (const directory of packageDirectories(modules, name)) await bundlePackage(directory)
  }
}
