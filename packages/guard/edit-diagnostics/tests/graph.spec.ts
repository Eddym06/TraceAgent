import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  analyzeModule,
  exportChanges,
  findImporters,
  listScripts,
  localNamesUsedBy,
  packageRoot,
  resolveRelative,
  staleUses,
  unresolvedImports,
} from '../src/graph.ts'
import type { FsPort, ScanLimits } from '../src/graph.ts'
import { loadTypescript } from '../src/parsers.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

const limits: ScanLimits = { maxFiles: 500, budgetMs: 5000, maxFileBytes: 1_000_000 }

const port: FsPort = {
  async list(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    return entries.map(entry => ({
      name: entry.name,
      type: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other',
      path: join(directory, entry.name),
    }))
  },
  async read(path) {
    try {
      return await readFile(path, 'utf8')
    } catch {
      return undefined
    }
  },
  async isFile(path) {
    try {
      return (await stat(path)).isFile()
    } catch {
      return false
    }
  },
}

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'diag-graph-'))
  roots.push(root)
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), text)
  }
  return root
}

describe('analyzeModule', () => {
  it('lists exports of every declaration kind and the imports with their local names', async () => {
    const ts = await loadTypescript()
    const shape = analyzeModule(ts, '/w/a.ts', [
      "import def, { x as y, z } from './dep'",
      "import * as ns from './ns'",
      "import './side'",
      "export { q as r } from './re'",
      'export const k = 1, m = () => 2',
      'export function f(a: number): string { return String(a) }',
      'export class C { run(n: number) { return n } }',
      'export interface I { a: string }',
      'export type T = number',
      'export enum E { A }',
      'export default function () {}',
    ].join('\n'))
    expect([...shape.exports.keys()].sort()).toEqual(['C', 'E', 'I', 'T', 'default', 'f', 'k', 'm', 'r'])
    expect(shape.imports.map(ref => ref.specifier)).toEqual(['./dep', './ns', './side', './re'])
    expect(shape.imports[0]).toMatchObject({ names: ['x', 'z'], locals: ['y', 'z'], hasDefault: true, defaultLocal: 'def', line: 1 })
    expect(shape.imports[1]?.namespace).toBe('ns')
    expect(shape.opaque).toBe(false)
  })

  it('marks a module with export-star as opaque', async () => {
    const ts = await loadTypescript()
    expect(analyzeModule(ts, '/w/a.ts', "export * from './x'\nexport * as ns from './y'").opaque).toBe(true)
  })
})

describe('exportChanges', () => {
  it('reports removed names and signature changes but not body-only changes', async () => {
    const ts = await loadTypescript()
    const before = analyzeModule(ts, '/w/a.ts', [
      'export function keep(a: number) { return a }',
      'export function sig(a: number) { return a }',
      'export const gone = 1',
      'export const arrow = (a: number) => a',
      'export interface Shape { a: string }',
    ].join('\n'))
    const after = analyzeModule(ts, '/w/a.ts', [
      'export function keep(a: number) { return a + 1 }',
      'export function sig(a: number, b: number) { return a }',
      'export const arrow = (a: number) => a * 2',
      'export interface Shape { a: string; b: number }',
    ].join('\n'))
    expect(exportChanges(before, after)).toEqual({ removed: ['gone'], changed: ['sig', 'Shape'] })
  })

  it('does not call a name removed when the module re-exports everything', async () => {
    const ts = await loadTypescript()
    const before = analyzeModule(ts, '/w/a.ts', 'export const a = 1')
    const after = analyzeModule(ts, '/w/a.ts', "export * from './other'")
    expect(exportChanges(before, after)).toEqual({ removed: [], changed: [] })
  })
})

describe('resolveRelative and unresolvedImports', () => {
  it('resolves extensions, index files, and NodeNext compiled specifiers', async () => {
    const root = await project({ 'a.ts': '', 'dir/index.tsx': '', 'm.mts': '', 'data.json': '{}' })
    const fromRoot = (spec: string): Promise<string | undefined> => resolveRelative(spec, root, port.isFile)
    expect(await fromRoot('./a')).toBe(join(root, 'a.ts'))
    expect(await fromRoot('./a.js')).toBe(join(root, 'a.ts'))
    expect(await fromRoot('./dir')).toBe(join(root, 'dir', 'index.tsx'))
    expect(await fromRoot('./m.mjs')).toBe(join(root, 'm.mts'))
    expect(await fromRoot('./data.json')).toBe(join(root, 'data.json'))
    expect(await fromRoot('./missing')).toBeUndefined()
    expect(await fromRoot('pkg')).toBeUndefined()
  })

  it('reports only new relative imports that do not resolve', async () => {
    const ts = await loadTypescript()
    const root = await project({ 'a.ts': '', 'b.ts': '' })
    const before = analyzeModule(ts, join(root, 'b.ts'), "import './a'\nimport './old-missing'")
    const after = analyzeModule(ts, join(root, 'b.ts'), "import './a'\nimport './old-missing'\nimport './nope'\nimport 'react'")
    const issues = await unresolvedImports(join(root, 'b.ts'), before, after, port.isFile)
    expect(issues.map(issue => [issue.line, issue.message])).toEqual([[3, "import './nope' does not resolve to a file"]])
  })
})

describe('importer search', () => {
  it('finds the package root, lists scripts without dependency folders, and finds importers', async () => {
    const root = await project({
      'package.json': '{}',
      'src/lib.ts': 'export const a = 1',
      'src/use.ts': "import { a } from './lib'\nconsole.log(a)",
      'src/ns.ts': "import * as lib from './lib.ts'\nconsole.log(lib.a)",
      'src/other.ts': "import { b } from './unrelated'",
      'node_modules/dep/index.ts': "import './lib'",
      'sub/inner/file.ts': "import '../../src/lib'",
    })
    expect(await packageRoot(join(root, 'src', 'lib.ts'), root, port.isFile)).toBe(root)
    const files = await listScripts(port, root, limits)
    expect(files.some(file => file.includes('node_modules'))).toBe(false)
    const ts = await loadTypescript()
    const importers = await findImporters(ts, port, files, join(root, 'src', 'lib.ts'), limits)
    expect(importers.map(importer => importer.path.replace(root, '').replaceAll('\\', '/'))).toEqual(['/src/ns.ts', '/src/use.ts', '/sub/inner/file.ts'].sort())
  })

  it('stops listing at the file limit', async () => {
    const root = await project({ 'a.ts': '', 'b.ts': '', 'c.ts': '' })
    expect(await listScripts(port, root, { ...limits, maxFiles: 2 })).toHaveLength(2)
  })

  it('reports stale named, default, and namespace uses of a removed export', async () => {
    const root = await project({
      'lib.ts': 'export const keep = 1',
      'named.ts': "import { gone as g, keep } from './lib'\nexport const v = g + keep",
      'ns.ts': "import * as lib from './lib'\nexport const w = lib.gone\nexport const z = lib.keep",
      'def.ts': "import thing from './lib'\nexport default thing",
    })
    const ts = await loadTypescript()
    const files = await listScripts(port, root, limits)
    const importers = await findImporters(ts, port, files, join(root, 'lib.ts'), limits)
    const issues = staleUses(importers, ['gone', 'default'])
    const rows = issues.map(issue => `${issue.path.split(/[\\/]/).pop() ?? ''}:${String(issue.line)} ${issue.message}`).sort()
    expect(rows).toEqual([
      "def.ts:1 imports the default export from './lib', which no longer exports it",
      "named.ts:1 imports 'gone' from './lib', which no longer exports it",
      "ns.ts:2 uses lib.gone, which './lib' no longer exports",
    ])
  })

  it('maps changed exports to the local names an importer uses', async () => {
    const root = await project({
      'lib.ts': 'export const a = 1',
      'use.ts': "import { a as alias } from './lib'\nimport def from './lib'",
    })
    const ts = await loadTypescript()
    const importers = await findImporters(ts, port, await listScripts(port, root, limits), join(root, 'lib.ts'), limits)
    const [importer] = importers
    expect(importer).toBeDefined()
    expect(localNamesUsedBy(importer as NonNullable<typeof importer>, ['a', 'default', 'other']).sort()).toEqual(['alias', 'def'])
  })
})
