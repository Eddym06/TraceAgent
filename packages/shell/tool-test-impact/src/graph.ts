/**
 * The import graph of a workspace's JavaScript, TypeScript, and Python files, and the test files
 * that reach a set of changed files through it.
 * @module
 */

/** A language whose imports are followed. */
export type Language = 'node' | 'python'

const NODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const NODE_SOURCE_FOR: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'],
}

/** A package of the workspace: its folder and manifest. */
export interface WorkspacePackage {
  readonly name: string
  /** The folder, workspace-relative, '' for the root. */
  readonly dir: string
  readonly manifest: Readonly<Record<string, unknown>>
}

/** What resolution needs: every file of the workspace and its packages by name. */
export interface Workspace {
  readonly files: ReadonlySet<string>
  readonly packages: ReadonlyMap<string, WorkspacePackage>
}

/** Why a test file is affected. */
export type Reason =
  | { readonly kind: 'changed' }
  | { readonly kind: 'imports'; readonly chain: readonly string[] }
  | { readonly kind: 'conftest'; readonly file: string }
  | { readonly kind: 'names'; readonly file: string }

/**
 * The language of a file, by its extension.
 * @param path - a workspace-relative path.
 * @returns `node`, `python`, or undefined for other files.
 */
export function languageOf(path: string): Language | undefined {
  if (path.endsWith('.py')) return 'python'
  if (path.endsWith('.d.ts')) return undefined
  return NODE_EXTENSIONS.some(extension => path.endsWith(extension)) ? 'node' : undefined
}

/**
 * Whether a file is a test file by the usual naming: `*.test.*`, `*.spec.*`, or under `__tests__`
 * for Node; `test_*.py` or `*_test.py` for Python.
 * @param path - a workspace-relative path.
 * @returns true for a test file.
 */
export function isTestFile(path: string): boolean {
  const language = languageOf(path)
  if (language === 'node') return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path) || /(?:^|\/)__tests__\//.test(path)
  return language === 'python' && /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/.test(path)
}

/**
 * Normalize a slash path: drop `.` parts and fold `..` into the part before it.
 * @param path - the path.
 * @returns the path, or one that starts with `..` when it leaves the root.
 */
export function normalize(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}

function dirname(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash)
}

function join(dir: string, path: string): string {
  return normalize(dir === '' ? path : `${dir}/${path}`)
}

/**
 * The module specifiers a JavaScript or TypeScript file names: static and dynamic imports,
 * re-exports, `require`, and `vi.mock` or `jest.mock`.
 * @param text - the file's text.
 * @returns the specifiers, each once.
 */
export function nodeSpecifiers(text: string): string[] {
  const found = new Set<string>()
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+|\b(?:vi|jest)\.mock\s*\(\s*)(['"])([^'"\n]+)\1/g
  for (const match of text.matchAll(pattern)) found.add(match[2] as string)
  return [...found]
}

/** One Python import: the dotted module, how many leading dots, and the names imported from it. */
export interface PythonImport {
  readonly module: string
  readonly level: number
  readonly names: readonly string[]
}

/**
 * The imports of a Python file.
 * @param text - the file's text.
 * @returns `import a.b` and `from .a import b, c` statements, in order.
 */
export function pythonImports(text: string): PythonImport[] {
  const imports: PythonImport[] = []
  for (const match of text.matchAll(/^[ \t]*import[ \t]+([\w.]+(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[\w.]+(?:[ \t]+as[ \t]+\w+)?)*)/gm)) {
    for (const item of (match[1] as string).split(',')) imports.push({ module: item.trim().split(/\s+/)[0] as string, level: 0, names: [] })
  }
  for (const match of text.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#;]+)/gm)) {
    const names = (match[3] as string).replace(/[()]/g, ' ').split(',').map(item => item.trim().split(/\s+/)[0] as string).filter(item => /^\w+$/.test(item))
    imports.push({ module: match[2] as string, level: (match[1] as string).length, names })
  }
  return imports
}

/** The first of the candidate files for a path without its extension or with a JavaScript one. */
function nodeFile(base: string, files: ReadonlySet<string>): string | undefined {
  const candidates = [base]
  const extension = /\.[cm]?jsx?$/.exec(base)?.[0]
  if (extension !== undefined) {
    for (const source of NODE_SOURCE_FOR[extension] as readonly string[]) candidates.push(`${base.slice(0, -extension.length)}${source}`)
  }
  for (const each of NODE_EXTENSIONS) candidates.push(`${base}${each}`)
  for (const each of NODE_EXTENSIONS) candidates.push(`${base}/index${each}`)
  return candidates.find(candidate => languageOf(candidate) === 'node' && files.has(candidate))
}

/** Every string in a manifest's `exports` entry, in order. */
function exportTargets(entry: unknown): string[] {
  if (typeof entry === 'string') return [entry]
  if (entry === null || typeof entry !== 'object') return []
  return Object.values(entry).flatMap(exportTargets)
}

/** The source file a manifest target points at, or the file it builds from (`dist/x.js` → `src/x.ts`). */
function targetFile(pkg: WorkspacePackage, target: string, files: ReadonlySet<string>): string | undefined {
  const path = join(pkg.dir, target.replace(/\.d\.[cm]?ts$/, '.js'))
  return nodeFile(path, files) ?? nodeFile(path.replace(/(^|\/)(?:dist|lib|build|out)(?:\/types)?\//, '$1src/'), files)
}

function packageEntry(pkg: WorkspacePackage, subpath: string, files: ReadonlySet<string>): string[] {
  const exports = pkg.manifest.exports
  const key = subpath === '' ? '.' : `./${subpath}`
  const targets: string[] = []
  if (exports !== null && typeof exports === 'object' && !Array.isArray(exports)) {
    const map = exports as Record<string, unknown>
    if (key in map) targets.push(...exportTargets(map[key]))
    for (const [pattern, value] of Object.entries(map)) {
      const star = pattern.indexOf('*')
      if (star === -1 || !key.startsWith(pattern.slice(0, star)) || !key.endsWith(pattern.slice(star + 1))) continue
      const middle = key.slice(star, key.length - (pattern.length - star - 1))
      targets.push(...exportTargets(value).map(target => target.replaceAll('*', middle)))
    }
  } else if (subpath === '') {
    targets.push(...exportTargets(exports))
  }
  if (subpath === '') {
    for (const field of ['types', 'typings', 'module', 'main']) targets.push(...exportTargets(pkg.manifest[field]))
    targets.push('src/index', 'index')
  } else {
    targets.push(subpath, `src/${subpath}`)
  }
  for (const target of targets) {
    const file = targetFile(pkg, target, files)
    if (file !== undefined) return [file]
  }
  return []
}

/**
 * The workspace files a JavaScript or TypeScript import resolves to.
 * @param from - the importing file.
 * @param specifier - what it imports: a relative path, or a package of the workspace with an optional subpath.
 * @param workspace - the files and packages.
 * @returns the file, or nothing for a package that is not part of the workspace.
 */
export function resolveNode(from: string, specifier: string, workspace: Workspace): string[] {
  if (specifier.startsWith('.')) {
    const file = nodeFile(join(dirname(from), specifier), workspace.files)
    return file === undefined ? [] : [file]
  }
  const parts = specifier.split('/')
  const nameLength = specifier.startsWith('@') ? 2 : 1
  const pkg = workspace.packages.get(parts.slice(0, nameLength).join('/'))
  return pkg === undefined ? [] : packageEntry(pkg, parts.slice(nameLength).join('/'), workspace.files)
}

function pythonModule(root: string, module: string, files: ReadonlySet<string>): string[] {
  const path = join(root, module.replaceAll('.', '/'))
  return [`${path}.py`, `${path}/__init__.py`].filter(candidate => files.has(candidate))
}

/**
 * The workspace files a Python import resolves to: the module, its parent packages' `__init__.py`,
 * and the submodules among the imported names. Absolute imports are looked for from the workspace
 * root, `src/`, and the importing file's folder.
 * @param from - the importing file.
 * @param item - the import.
 * @param files - every file of the workspace.
 * @returns the files, each once.
 */
export function resolvePython(from: string, item: PythonImport, files: ReadonlySet<string>): string[] {
  let roots: string[]
  if (item.level > 0) {
    let base = dirname(from)
    for (let step = 1; step < item.level; step++) base = dirname(base)
    roots = [base]
  } else {
    roots = ['', 'src', dirname(from)]
  }
  const found = new Set<string>()
  for (const root of roots) {
    const parts = item.module === '' ? [] : item.module.split('.')
    for (let length = 1; length <= parts.length; length++) {
      for (const file of pythonModule(root, parts.slice(0, length).join('.'), files)) found.add(file)
    }
    if (item.module === '') for (const file of pythonModule(root, '__init__', files)) found.add(file)
    for (const name of item.names) {
      for (const file of pythonModule(root, [...parts, name].join('.'), files)) found.add(file)
    }
  }
  found.delete(from)
  return [...found]
}

/**
 * The files each file imports, for every JavaScript, TypeScript, and Python file read.
 * @param texts - the text of each code file, by workspace-relative path.
 * @param workspace - the files and packages.
 * @returns the edges, by importing file.
 */
export function importGraph(texts: ReadonlyMap<string, string>, workspace: Workspace): Map<string, string[]> {
  const graph = new Map<string, string[]>()
  for (const [path, text] of texts) {
    const targets = languageOf(path) === 'python'
      ? pythonImports(text).flatMap(item => resolvePython(path, item, workspace.files))
      : nodeSpecifiers(text).flatMap(specifier => resolveNode(path, specifier, workspace))
    graph.set(path, [...new Set(targets)].filter(target => target !== path))
  }
  return graph
}

/**
 * The test files the changes reach, each with the shortest reason.
 * @param changed - the changed files.
 * @param graph - the import edges, by importing file.
 * @param texts - the text of each code file, for tests that name a changed data file.
 * @returns the affected test files, sorted, with why.
 */
export function affectedTests(
  changed: readonly string[],
  graph: ReadonlyMap<string, readonly string[]>,
  texts: ReadonlyMap<string, string>,
): Map<string, Reason> {
  const importers = new Map<string, string[]>()
  for (const [from, targets] of graph) {
    for (const target of targets) importers.set(target, [...importers.get(target) ?? [], from])
  }
  const next = new Map<string, string>()
  const queue = changed.filter(file => languageOf(file) !== undefined)
  const seen = new Set(queue)
  for (let index = 0; index < queue.length; index++) {
    const file = queue[index] as string
    for (const importer of (importers.get(file) ?? []).sort()) {
      if (seen.has(importer)) continue
      seen.add(importer)
      next.set(importer, file)
      queue.push(importer)
    }
  }
  const reasons = new Map<string, Reason>()
  const tests = [...graph.keys()].filter(isTestFile).sort()
  for (const test of tests) {
    if (changed.includes(test)) {
      reasons.set(test, { kind: 'changed' })
      continue
    }
    if (next.has(test)) {
      const chain: string[] = []
      for (let file = next.get(test); file !== undefined; file = next.get(file)) chain.push(file)
      reasons.set(test, { kind: 'imports', chain })
      continue
    }
    const conftest = changed.find(file => /(?:^|\/)conftest\.py$/.test(file) && languageOf(test) === 'python' && test.startsWith(dirname(file) === '' ? '' : `${dirname(file)}/`))
    if (conftest !== undefined) {
      reasons.set(test, { kind: 'conftest', file: conftest })
      continue
    }
    const text = texts.get(test) as string
    const named = changed.find(file => languageOf(file) === undefined && text.includes(file.slice(file.lastIndexOf('/') + 1)))
    if (named !== undefined) reasons.set(test, { kind: 'names', file: named })
  }
  return reasons
}
