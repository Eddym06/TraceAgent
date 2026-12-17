/**
 * Finding an installed Node package (walking up `node_modules` folders), its version, and the
 * declaration file that describes the entry or subpath asked for, then listing what it exports.
 * @module @eddym06/traceagent-tool-api-lookup/node
 */

import { commonJsExports, declarationCandidates, exportedDeclarations, moduleReExports, normalizePath, oneLine } from './declarations.ts'
import type { Declaration } from './declarations.ts'

/** Reads files by slash path relative to the lookup root; `undefined` when missing or unreadable. */
export interface Files {
  /** The text of a file, or undefined. */
  read(path: string): Promise<string | undefined>
}

/** Limits on one lookup. */
export interface LookupLimits {
  /** Most files read while following re-exports. */
  maxFiles: number
  /** Most characters in one signature. */
  maxSignatureChars: number
}

/** One exported name, with the file it was found in. */
export interface FoundExport extends Declaration {
  /** The file the declaration is in, relative to the lookup root. */
  file: string
}

/** What a Node lookup found. */
export interface NodePackage {
  /** The package name. */
  name: string
  /** The subpath asked for, such as `v4` for `zod/v4`; '' for the main entry. */
  subpath: string
  /** The installed version, when package.json states one. */
  version?: string
  /** The package folder, relative to the lookup root. */
  folder: string
  /** The file the exports were read from, when there is one. */
  entry?: string
  /** True when the entry is a declaration file (from the package or its `@types` package). */
  typed: boolean
  /** The `@types` package the declarations came from, when they did not ship with the package. */
  typesPackage?: string
  /** That `@types` package's version, when it states one. */
  typesVersion?: string
  /** The exports, in the order they were found. */
  exports: FoundExport[]
  /** Modules from other packages that the entry re-exports wholesale. */
  foreign: string[]
  /** True when the file limit stopped the walk through re-exports. */
  stopped: boolean
}

/**
 * Split a specifier such as `@scope/name/sub` into its package name and subpath.
 * @param specifier - what the model asked for.
 * @returns the package name and the subpath ('' for none).
 */
export function splitSpecifier(specifier: string): { name: string; subpath: string } {
  const parts = specifier.split('/')
  const count = specifier.startsWith('@') ? 2 : 1
  return { name: parts.slice(0, count).join('/'), subpath: parts.slice(count).join('/') }
}

/**
 * The `@types` package name for a package (`@scope/name` becomes `@types/scope__name`).
 * @param name - the package name.
 * @returns the `@types` package name.
 */
export function typesPackageName(name: string): string {
  return `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`
}

/**
 * The declaration file an `exports` map gives for a subpath, following the usual conditions.
 * @param exportsField - the package.json `exports` value.
 * @param subpath - the subpath, '' for the main entry.
 * @returns the declaration path as written (such as `./lib/index.d.ts`), or undefined.
 */
export function typesFromExports(exportsField: unknown, subpath: string): string | undefined {
  const key = subpath === '' ? '.' : `./${subpath}`
  let target: unknown = exportsField
  if (isRecord(exportsField) && Object.keys(exportsField).some(name => name.startsWith('.'))) target = exportsField[key]
  else if (subpath !== '') return undefined
  return pickTypes(target)
}

function pickTypes(target: unknown): string | undefined {
  if (typeof target === 'string') return /\.d\.[mc]?ts$/.test(target) ? target : undefined
  if (Array.isArray(target)) {
    for (const item of target) {
      const found = pickTypes(item)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (!isRecord(target)) return undefined
  if (typeof target.types === 'string') return target.types
  for (const condition of ['import', 'require', 'node', 'default']) {
    const found = pickTypes(target[condition])
    if (found !== undefined) return found
  }
  return undefined
}

function scriptFromExports(exportsField: unknown, subpath: string): string | undefined {
  const key = subpath === '' ? '.' : `./${subpath}`
  let target: unknown = exportsField
  if (isRecord(exportsField) && Object.keys(exportsField).some(name => name.startsWith('.'))) target = exportsField[key]
  else if (subpath !== '') return undefined
  for (let step = 0; step < 4 && isRecord(target); step++) target = target.import ?? target.default ?? target.require ?? target.node
  return typeof target === 'string' ? target : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseJson(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : undefined
  } catch {
    // A package.json that does not parse counts as missing.
    return undefined
  }
}

/**
 * The folders to look for `node_modules` in: the start folder and each parent up to the root.
 * @param start - the start folder relative to the root ('' for the root).
 * @returns the folders, nearest first.
 */
export function folderChain(start: string): string[] {
  const chain: string[] = []
  let folder = normalizePath(start)
  for (;;) {
    chain.push(folder)
    if (folder === '') return chain
    folder = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : ''
  }
}

type FoundPackage = { folder: string; manifest: Record<string, unknown> }

async function findPackage(files: Files, start: string, name: string): Promise<FoundPackage | undefined> {
  for (const folder of folderChain(start)) {
    const packageFolder = `${folder === '' ? '' : `${folder}/`}node_modules/${name}`
    const manifest = parseJson(await files.read(`${packageFolder}/package.json`))
    if (manifest !== undefined) return { folder: packageFolder, manifest }
  }
  return undefined
}

async function firstExisting(files: Files, paths: string[]): Promise<{ path: string; text: string } | undefined> {
  for (const path of paths) {
    const text = await files.read(path)
    if (text !== undefined) return { path, text }
  }
  return undefined
}

function declarationPaths(folder: string, manifest: Record<string, unknown>, subpath: string): string[] {
  const paths: string[] = []
  const add = (relative: string | undefined): void => {
    if (relative !== undefined) paths.push(normalizePath(`${folder}/${relative}`))
  }
  add(typesFromExports(manifest.exports, subpath))
  if (subpath === '') {
    add(typeof manifest.types === 'string' ? manifest.types : undefined)
    add(typeof manifest.typings === 'string' ? manifest.typings : undefined)
    add(typeof manifest.main === 'string' ? manifest.main.replace(/\.[mc]?js$/, '.d.ts') : undefined)
    add('index.d.ts')
  } else {
    add(`${subpath}.d.ts`)
    add(`${subpath}/index.d.ts`)
  }
  return paths
}

function scriptPaths(folder: string, manifest: Record<string, unknown>, subpath: string): string[] {
  const paths: string[] = []
  const fromExports = scriptFromExports(manifest.exports, subpath)
  if (fromExports !== undefined) paths.push(normalizePath(`${folder}/${fromExports}`))
  if (subpath === '') {
    if (typeof manifest.module === 'string') paths.push(normalizePath(`${folder}/${manifest.module}`))
    if (typeof manifest.main === 'string') paths.push(normalizePath(`${folder}/${manifest.main}`))
    paths.push(`${folder}/index.js`)
  } else {
    paths.push(`${folder}/${subpath}.js`, `${folder}/${subpath}/index.js`)
  }
  return paths
}

/**
 * Collect the exports of an entry file, following relative re-exports through other files.
 * @param files - the file reader.
 * @param entry - the entry file and its text.
 * @param limits - lookup limits.
 * @returns the exports, the foreign modules re-exported wholesale, and whether the file limit stopped the walk.
 */
export async function collectExports(
  files: Files, entry: { path: string; text: string }, limits: LookupLimits,
): Promise<{ exports: FoundExport[]; foreign: string[]; stopped: boolean }> {
  const exports: FoundExport[] = []
  const foreign: string[] = []
  const texts = new Map<string, string>([[entry.path, entry.text]])
  const wholesale = new Set<string>()
  let stopped = false
  const open = async (fromFile: string, specifier: string, whole: boolean): Promise<{ path: string; text: string } | undefined> => {
    if (!specifier.startsWith('.')) {
      if (whole && !foreign.includes(specifier)) foreign.push(specifier)
      return undefined
    }
    const candidates = declarationCandidates(fromFile, specifier)
    for (const path of candidates) {
      const text = texts.get(path)
      if (text !== undefined) return { path, text }
    }
    if (texts.size >= limits.maxFiles) {
      stopped = true
      return undefined
    }
    const found = await firstExisting(files, candidates)
    if (found !== undefined) texts.set(found.path, found.text)
    return found
  }
  const visit = async (file: { path: string; text: string }, chain: string[], only?: Map<string, string>): Promise<Set<string>> => {
    const produced = new Set<string>()
    for (const declaration of exportedDeclarations(file.text, limits.maxSignatureChars)) {
      if (only !== undefined && !only.has(declaration.name)) continue
      const name = only?.get(declaration.name) ?? declaration.name
      produced.add(declaration.name)
      exports.push({ ...declaration, name, file: file.path })
    }
    for (const reExport of moduleReExports(file.text)) {
      if (reExport.namespace !== undefined) {
        if (only === undefined || only.has(reExport.namespace)) {
          produced.add(reExport.namespace)
          exports.push({ name: only?.get(reExport.namespace) ?? reExport.namespace, kind: 'namespace', signature: `* as ${reExport.namespace} from '${reExport.from}'`, start: 0, file: file.path })
        }
        continue
      }
      const items = reExport.names
        ?.filter(({ as }) => only === undefined || only.has(as))
        .map(({ name, as }) => ({ inTarget: name, inFile: as, output: only?.get(as) ?? as }))
      if (items?.length === 0) continue
      const wanted = items === undefined ? only : new Map(items.map(item => [item.inTarget, item.output]))
      const next = await open(file.path, reExport.from, items === undefined)
      let found = new Set<string>()
      if (next !== undefined && !chain.includes(next.path) && !(wanted === undefined && wholesale.has(next.path))) {
        if (wanted === undefined) wholesale.add(next.path)
        found = await visit(next, [...chain, next.path], wanted)
      }
      if (items === undefined) {
        for (const name of found) produced.add(name)
        continue
      }
      for (const item of items) {
        produced.add(item.inFile)
        if (found.has(item.inTarget)) continue
        const named = item.inTarget === item.inFile ? item.inTarget : `${item.inTarget} as ${item.inFile}`
        exports.push({ name: item.output, kind: 'export', signature: `${named} from '${reExport.from}'`, start: 0, file: file.path })
      }
    }
    return produced
  }
  await visit(entry, [entry.path])
  return { exports, foreign, stopped }
}

/**
 * Look up an installed Node package: its version, its declaration entry, and what it exports.
 * @param files - the file reader, rooted at the workspace.
 * @param specifier - the package name, optionally with a subpath (`zod`, `@scope/pkg/sub`).
 * @param start - the folder to start the `node_modules` search from, relative to the root.
 * @param limits - lookup limits.
 * @returns what was found, or undefined when the package is not installed.
 */
export async function lookupNodePackage(
  files: Files, specifier: string, start: string, limits: LookupLimits,
): Promise<NodePackage | undefined> {
  const { name, subpath } = splitSpecifier(specifier)
  const found = await findPackage(files, start, name)
  if (found === undefined) return undefined
  const result: NodePackage = { name, subpath, folder: found.folder, typed: false, exports: [], foreign: [], stopped: false }
  if (typeof found.manifest.version === 'string') result.version = found.manifest.version
  let entry = await firstExisting(files, declarationPaths(found.folder, found.manifest, subpath))
  if (entry === undefined) {
    const types = await findPackage(files, start, typesPackageName(name))
    if (types !== undefined) {
      entry = await firstExisting(files, declarationPaths(types.folder, types.manifest, subpath))
      if (entry !== undefined) {
        result.typesPackage = typesPackageName(name)
        if (typeof types.manifest.version === 'string') result.typesVersion = types.manifest.version
      }
    }
  }
  if (entry !== undefined) {
    result.typed = true
    result.entry = entry.path
    Object.assign(result, await collectExports(files, entry, limits))
    return result
  }
  const script = await firstExisting(files, scriptPaths(found.folder, found.manifest, subpath))
  if (script === undefined) return result
  result.entry = script.path
  const collected = await collectExports(files, script, limits)
  Object.assign(result, collected)
  if (collected.exports.length === 0) {
    result.exports = commonJsExports(script.text).map(exported => ({ name: exported, kind: 'export', signature: `exports.${exported}`, start: 0, file: script.path }))
  }
  return result
}

/**
 * One line for an export in the list the model reads.
 * @param declaration - the export.
 * @param maxChars - the most characters in the line.
 * @returns the line.
 */
export function exportLine(declaration: Declaration, maxChars: number): string {
  return oneLine(declaration.signature.replace(/^(?:export\s+)?(?:declare\s+)?/, ''), maxChars)
}
