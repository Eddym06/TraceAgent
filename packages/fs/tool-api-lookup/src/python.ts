/**
 * Finding an installed Python distribution in the workspace's virtual environments, its version from
 * the `.dist-info` folder, and the public names its module exports, read from `.pyi` or `.py` files.
 * @module @eddym06/traceagent-tool-api-lookup/python
 */

import { normalizePath, oneLine } from './declarations.ts'
import type { Declaration } from './declarations.ts'
import type { FoundExport, LookupLimits } from './node.ts'

/** Reads files and lists folders by slash path relative to the lookup root. */
export interface PythonFiles {
  /** The text of a file, or undefined. */
  read(path: string): Promise<string | undefined>
  /** The names in a folder, or undefined when it cannot be listed. */
  list(path: string): Promise<string[] | undefined>
}

/** What a Python lookup found. */
export interface PythonPackage {
  /** The name asked for. */
  name: string
  /** The module that was read, dotted. */
  module: string
  /** The installed version, from the `.dist-info` folder. */
  version?: string
  /** The `site-packages` folder it was found in, relative to the lookup root. */
  sitePackages: string
  /** The file the exports were read from. */
  entry?: string
  /** True when the entry is a `.pyi` stub. */
  typed: boolean
  /** The exports, `__all__` order when the module has one. */
  exports: FoundExport[]
  /** True when the file limit stopped the walk through re-exports. */
  stopped: boolean
}

const DEFINITION = /^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/gm
const ASSIGNMENT = /^([A-Za-z_]\w*)\s*(?::[^=\n]*)?=/gm
const IMPORT_FROM = /^from\s+(\.+[\w.]*)\s+import\s+(\([^)]*\)|[^\n]+)/gm

/**
 * Normalize a distribution or module name the way pip compares them.
 * @param name - the name.
 * @returns lower case with runs of `-`, `_` and `.` as one `_`.
 */
export function normalizeDistribution(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '_')
}

/**
 * The `site-packages` folders of the virtual environments in the workspace root.
 * @param files - the file reader.
 * @param envFolders - the folder names that hold virtual environments.
 * @returns the `site-packages` folders, relative to the root.
 */
export async function sitePackagesFolders(files: PythonFiles, envFolders: readonly string[]): Promise<string[]> {
  const found: string[] = []
  for (const env of envFolders) {
    // The folder's own spelling (`lib` on POSIX, `Lib` on Windows), so a case-insensitive file
    // system neither finds it twice nor reports it under the other name.
    const libs = (await files.list(env))?.filter(name => name.toLowerCase() === 'lib') ?? []
    for (const lib of libs) {
      const names = await files.list(`${env}/${lib}`)
      if (names === undefined) continue
      if (names.includes('site-packages')) found.push(`${env}/${lib}/site-packages`)
      for (const name of names.filter(entry => entry.startsWith('python')).sort()) {
        const inner = await files.list(`${env}/${lib}/${name}`)
        if (inner?.includes('site-packages') === true) found.push(`${env}/${lib}/${name}/site-packages`)
      }
    }
  }
  return found
}

/**
 * The top-level definitions of a Python file: `def`, `class`, and assignments, each with its head
 * on one line.
 * @param text - the file text.
 * @param maxChars - the most characters in one signature.
 * @returns the definitions in file order.
 */
export function pythonDefinitions(text: string, maxChars: number): Declaration[] {
  const found: Declaration[] = []
  for (const match of text.matchAll(DEFINITION)) {
    let depth = 0
    let end = match.index
    for (; end < text.length; end++) {
      const char = text[end] as string
      if (char === '(' || char === '[') depth++
      else if (char === ')' || char === ']') depth--
      else if (char === ':' && depth === 0) break
    }
    const kind = match[1] === 'def' ? 'function' : 'class'
    found.push({ name: match[2] as string, kind, signature: oneLine(text.slice(match.index, end), maxChars), start: match.index })
  }
  for (const match of text.matchAll(ASSIGNMENT)) {
    const line = text.slice(match.index, text.indexOf('\n', match.index) === -1 ? text.length : text.indexOf('\n', match.index))
    found.push({ name: match[1] as string, kind: 'variable', signature: oneLine(line, maxChars), start: match.index })
  }
  return found.sort((a, b) => a.start - b.start)
}

/**
 * The names a module lists in `__all__`, when it lists them literally.
 * @param text - the file text.
 * @returns the names, or undefined when there is no literal `__all__`.
 */
export function pythonAll(text: string): string[] | undefined {
  const match = /^__all__\s*(?::[^=\n]*)?=\s*[[(]([^\])]*)[\])]/m.exec(text)
  if (match === null) return undefined
  return [...(match[1] as string).matchAll(/['"]([^'"]+)['"]/g)].map(item => item[1] as string)
}

/**
 * The relative `from . import` lines of a module, with the names each one brings in.
 * @param text - the file text.
 * @returns each module (as written, such as `.core`) with its names and the names they are bound to.
 */
export function pythonRelativeImports(text: string): Array<{ from: string; names: Array<{ name: string; as: string }> }> {
  const found: Array<{ from: string; names: Array<{ name: string; as: string }> }> = []
  for (const match of text.matchAll(IMPORT_FROM)) {
    const names = (match[2] as string).replace(/[()]/g, '').replace(/#[^\n]*/g, '').split(',').map(part => part.trim()).filter(part => part.length > 0 && part !== '*').map((part) => {
      const alias = /^(\w+)\s+as\s+(\w+)$/.exec(part)
      return alias === null ? { name: part, as: part } : { name: alias[1] as string, as: alias[2] as string }
    })
    found.push({ from: match[1] as string, names })
  }
  return found
}

/**
 * The files a relative Python import can point to, stub first.
 * @param fromFile - the importing file, relative to the lookup root.
 * @param module - the module as written, such as `.core` or `..util.text`.
 * @returns candidate paths.
 */
export function pythonCandidates(fromFile: string, module: string): string[] {
  const dots = (/^\.+/.exec(module) as RegExpExecArray)[0].length
  let folder = fromFile.slice(0, fromFile.lastIndexOf('/'))
  for (let step = 1; step < dots; step++) folder = folder.slice(0, Math.max(0, folder.lastIndexOf('/')))
  const rest = module.slice(dots).replaceAll('.', '/')
  const base = normalizePath(rest === '' ? folder : `${folder}/${rest}`)
  return rest === '' ? [`${base}/__init__.pyi`, `${base}/__init__.py`] : [`${base}.pyi`, `${base}/__init__.pyi`, `${base}.py`, `${base}/__init__.py`]
}

/**
 * The block of a top-level Python definition: its line and every more-indented line after it,
 * with decorators right above it, capped to some lines.
 * @param text - the file text.
 * @param declaration - a definition found in that text.
 * @param maxLines - the most lines returned.
 * @returns the block, with a last line saying how many lines were cut.
 */
export function pythonBlock(text: string, declaration: Declaration, maxLines: number): string {
  const lines = text.slice(declaration.start).split('\n')
  const block = [lines[0] as string]
  for (const line of lines.slice(1)) {
    if (line.trim() !== '' && !/^\s/.test(line) && !/^[)\]]/.test(line)) break
    block.push(line)
  }
  const above = text.slice(0, declaration.start).split('\n').slice(0, -1)
  const decorators: string[] = []
  while (above.length > 0 && (above[above.length - 1] as string).startsWith('@')) decorators.unshift(above.pop() as string)
  const all = [...decorators, ...block].join('\n').trimEnd().split('\n')
  if (all.length <= maxLines) return all.join('\n')
  return [...all.slice(0, maxLines), `… ${String(all.length - maxLines)} more lines`].join('\n')
}

async function firstExisting(files: PythonFiles, paths: string[]): Promise<{ path: string; text: string } | undefined> {
  for (const path of paths) {
    const text = await files.read(path)
    if (text !== undefined) return { path, text }
  }
  return undefined
}

/**
 * Look up an installed Python distribution or module in the workspace's virtual environments.
 * @param files - the file reader, rooted at the workspace.
 * @param name - a distribution name (`Pillow`) or a module name, dotted for a submodule (`PIL.Image`).
 * @param envFolders - the folder names that hold virtual environments.
 * @param limits - lookup limits.
 * @returns what was found, or undefined when it is not installed in any of them.
 */
export async function lookupPythonPackage(
  files: PythonFiles, name: string, envFolders: readonly string[], limits: LookupLimits,
): Promise<PythonPackage | undefined> {
  const [head, ...rest] = name.split('.')
  for (const site of await sitePackagesFolders(files, envFolders)) {
    const names = await files.list(site) ?? []
    const wanted = normalizeDistribution(head as string)
    const distInfo = names.find(entry => entry.endsWith('.dist-info') && normalizeDistribution(entry.slice(0, entry.indexOf('-'))) === wanted)
    let topLevel = (head as string).replaceAll('-', '_')
    if (distInfo !== undefined) {
      const listed = (await files.read(`${site}/${distInfo}/top_level.txt`))?.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0)
      if (listed !== undefined && !names.includes(topLevel) && !names.includes(`${topLevel}.py`)) topLevel = listed
    }
    const path = [topLevel, ...rest].join('/')
    const entry = await firstExisting(files, [`${site}/${path}/__init__.pyi`, `${site}/${path}.pyi`, `${site}/${path}/__init__.py`, `${site}/${path}.py`])
    if (entry === undefined && distInfo === undefined) continue
    const result: PythonPackage = { name, module: [topLevel, ...rest].join('.'), sitePackages: site, typed: false, exports: [], stopped: false }
    if (distInfo !== undefined) result.version = distInfo.slice(distInfo.indexOf('-') + 1, -'.dist-info'.length)
    if (entry === undefined) return result
    result.entry = entry.path
    result.typed = entry.path.endsWith('.pyi')
    Object.assign(result, await collectPythonExports(files, entry, limits))
    return result
  }
  return undefined
}

/**
 * The public names of a module: its `__all__` when it has one, otherwise its top-level definitions
 * and the names it imports from its own submodules, without names that start with `_`.
 * @param files - the file reader.
 * @param entry - the module file and its text.
 * @param limits - lookup limits.
 * @returns the exports and whether the file limit stopped the walk.
 */
export async function collectPythonExports(
  files: PythonFiles, entry: { path: string; text: string }, limits: LookupLimits,
): Promise<{ exports: FoundExport[]; stopped: boolean }> {
  const all = pythonAll(entry.text)
  const own = pythonDefinitions(entry.text, limits.maxSignatureChars).filter(declaration => declaration.name !== '__all__')
  const exports: FoundExport[] = own.filter(declaration => all === undefined ? !declaration.name.startsWith('_') && declaration.kind !== 'variable' : all.includes(declaration.name)).map(declaration => ({ ...declaration, file: entry.path }))
  let read = 1
  let stopped = false
  for (const imported of pythonRelativeImports(entry.text)) {
    const names = imported.names.filter(({ as }) => (all === undefined ? !as.startsWith('_') : all.includes(as)) && !exports.some(found => found.name === as))
    if (names.length === 0) continue
    let source: { path: string; text: string } | undefined
    if (read >= limits.maxFiles) stopped = true
    else {
      source = await firstExisting(files, pythonCandidates(entry.path, imported.from))
      if (source !== undefined) read++
    }
    const definitions = source === undefined ? [] : pythonDefinitions(source.text, limits.maxSignatureChars)
    for (const { name, as } of names) {
      const definition = definitions.find(item => item.name === name)
      exports.push(definition === undefined || source === undefined
        ? { name: as, kind: 'import', signature: `from ${imported.from} import ${name === as ? name : `${name} as ${as}`}`, start: 0, file: entry.path }
        : { ...definition, name: as, file: source.path })
    }
  }
  if (all !== undefined) {
    for (const name of all) {
      if (!exports.some(found => found.name === name)) exports.push({ name, kind: 'name', signature: name, start: 0, file: entry.path })
    }
    const order = new Map(all.map((name, index) => [name, index]))
    exports.sort((a, b) => (order.get(a.name) as number) - (order.get(b.name) as number))
  }
  return { exports, stopped }
}
