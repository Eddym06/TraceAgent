/**
 * Cross-file checks of the post-edit diagnostics guard that need no language server: relative
 * imports that no longer resolve, and exports an edit removed or reshaped while other files in the
 * same package still import them. It reads module structure with the TypeScript parser and
 * resolves only relative specifiers; package-name imports are left to the language server.
 * @module @eddym06/traceagent-edit-diagnostics/graph
 */

import { basename, dirname, extname, join, normalize } from 'node:path'
import type { Ts } from './parsers.ts'
import type { Issue } from './types.ts'

/** One import or re-export of another module. */
export interface ImportRef {
  readonly specifier: string
  /** One-based line of the statement. */
  readonly line: number
  /** Names taken from the module (`import { a as b }` lists `a`). */
  readonly names: readonly string[]
  /** Local binding of each entry of `names`, in the same order. */
  readonly locals: readonly string[]
  readonly hasDefault: boolean
  /** Local name of the default import. */
  readonly defaultLocal?: string
  /** Local name of a `import * as ns` binding. */
  readonly namespace?: string
}

/** The structure of one module that the cross-file checks compare. */
export interface ModuleShape {
  /** Export name to a normalized text that changes when the export's signature changes. */
  readonly exports: ReadonlyMap<string, string>
  readonly imports: readonly ImportRef[]
  /** The module re-exports everything of another module, so its export list is open. */
  readonly opaque: boolean
}

/** A file in the same package that imports the edited module. */
export interface Importer {
  readonly path: string
  readonly text: string
  /** Imports in this file that resolve to the edited module. */
  readonly refs: readonly ImportRef[]
}

/** File-system access the checks need; the plugin backs it with `ctx.fs`. */
export interface FsPort {
  /** Children of a directory: name, type, and absolute path. */
  readonly list: (directory: string) => Promise<readonly { name: string; type: 'file' | 'directory' | 'other'; path: string; size?: number }[]>
  /** Text of a file, or undefined when it is missing or too large. */
  readonly read: (path: string) => Promise<string | undefined>
  /** Whether a regular file exists. */
  readonly isFile: (path: string) => Promise<boolean>
}

const SCRIPT_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const IGNORED_DIRECTORIES = new Set([
  'node_modules', '.git', 'lib', 'dist', 'build', 'out', 'coverage', '.next', '.turbo', '.cache', '.ta', '.venv', '__pycache__',
])
/** TypeScript sources a compiled specifier may stand for under `moduleResolution: NodeNext`. */
const SOURCE_FOR_COMPILED: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
  '.jsx': ['.tsx'],
}

function compact(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? normalize(a).toLowerCase() === normalize(b).toLowerCase() : normalize(a) === normalize(b)
}

function scriptKind(ts: Ts, path: string): import('typescript').ScriptKind {
  const extension = extname(path).toLowerCase()
  if (extension === '.tsx') return ts.ScriptKind.TSX
  if (extension === '.jsx') return ts.ScriptKind.JSX
  return extension === '.js' || extension === '.mjs' || extension === '.cjs' ? ts.ScriptKind.JS : ts.ScriptKind.TS
}

function signatureText(sf: import('typescript').SourceFile, node: import('typescript').Node): string {
  const body = (node as { body?: import('typescript').Node }).body
  return compact(sf.text.slice(node.getStart(sf), body === undefined ? node.getEnd() : body.getStart(sf)))
}

function hasModifier(ts: Ts, node: import('typescript').Node, kind: import('typescript').SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some(modifier => modifier.kind === kind) ?? false)
}

function classShape(sf: import('typescript').SourceFile, node: import('typescript').ClassDeclaration): string {
  const head = compact(sf.text.slice(node.getStart(sf), node.members.pos))
  return `${head}|${node.members.map(member => signatureText(sf, member)).join(';')}`
}

function variableShape(
  ts: Ts,
  sf: import('typescript').SourceFile,
  declaration: import('typescript').VariableDeclaration,
): string {
  const initializer = declaration.initializer
  if (initializer !== undefined && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
    return compact(sf.text.slice(declaration.getStart(sf), initializer.body.getStart(sf)))
  }
  if (declaration.type !== undefined) return compact(`${declaration.name.getText(sf)}: ${declaration.type.getText(sf)}`)
  return compact(declaration.getText(sf))
}

/**
 * Read the imports and exports of a module.
 * @param ts - TypeScript compiler API.
 * @param path - file path; its extension selects the script kind.
 * @param text - module source.
 * @returns the module's shape.
 */
export function analyzeModule(ts: Ts, path: string, text: string): ModuleShape {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, false, scriptKind(ts, path))
  const exports = new Map<string, string>()
  const imports: ImportRef[] = []
  let opaque = false
  const lineOf = (node: import('typescript').Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause
      const bindings = clause?.namedBindings
      const named = bindings !== undefined && ts.isNamedImports(bindings) ? bindings : undefined
      imports.push({
        specifier: statement.moduleSpecifier.text,
        line: lineOf(statement),
        names: named === undefined ? [] : named.elements.map(element => (element.propertyName ?? element.name).text),
        locals: named === undefined ? [] : named.elements.map(element => element.name.text),
        hasDefault: clause?.name !== undefined,
        ...clause?.name === undefined ? {} : { defaultLocal: clause.name.text },
        ...bindings !== undefined && ts.isNamespaceImport(bindings) ? { namespace: bindings.name.text } : {},
      })
    } else if (ts.isExportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier
      const from = specifier !== undefined && ts.isStringLiteral(specifier) ? specifier.text : undefined
      const clause = statement.exportClause
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          const local = (element.propertyName ?? element.name).text
          exports.set(element.name.text, from === undefined ? `local:${local}` : `from:${from}:${local}`)
        }
        if (from !== undefined) {
          const names = clause.elements.map(element => (element.propertyName ?? element.name).text)
          imports.push({ specifier: from, line: lineOf(statement), names, locals: names, hasDefault: false })
        }
      } else if (from !== undefined) {
        if (clause !== undefined && ts.isNamespaceExport(clause)) exports.set(clause.name.text, `ns:${from}`)
        else opaque = true
        imports.push({ specifier: from, line: lineOf(statement), names: [], locals: [], hasDefault: false })
      }
    } else if (ts.isExportAssignment(statement)) {
      exports.set('default', 'default')
    } else if (hasModifier(ts, statement, ts.SyntaxKind.ExportKeyword)) {
      const isDefault = hasModifier(ts, statement, ts.SyntaxKind.DefaultKeyword)
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) exports.set(declaration.name.text, variableShape(ts, sf, declaration))
        }
      } else if (ts.isFunctionDeclaration(statement)) {
        exports.set(isDefault ? 'default' : (statement.name?.text ?? 'default'), signatureText(sf, statement))
      } else if (ts.isClassDeclaration(statement)) {
        exports.set(isDefault ? 'default' : (statement.name?.text ?? 'default'), classShape(sf, statement))
      } else if (
        ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
        || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)
      ) {
        exports.set(isDefault ? 'default' : statement.name.getText(sf), compact(statement.getText(sf)))
      }
    }
  }
  return { exports, imports, opaque }
}

/**
 * Compare the exports of a module before and after an edit.
 * @param before - shape before the edit.
 * @param after - shape after the edit.
 * @returns the names that disappeared and the names whose signature text changed.
 */
export function exportChanges(before: ModuleShape, after: ModuleShape): { removed: string[]; changed: string[] } {
  const removed: string[] = []
  const changed: string[] = []
  for (const [name, shape] of before.exports) {
    const next = after.exports.get(name)
    if (next === undefined) {
      if (!after.opaque) removed.push(name)
    } else if (next !== shape) {
      changed.push(name)
    }
  }
  return { removed, changed }
}

function candidatesFor(base: string): string[] {
  const extension = extname(base).toLowerCase()
  const swapped = (SOURCE_FOR_COMPILED[extension] ?? []).map(next => base.slice(0, -extension.length) + next)
  return [
    base,
    ...swapped,
    ...SCRIPT_EXTENSIONS.map(next => base + next),
    `${base}.json`,
    ...SCRIPT_EXTENSIONS.map(next => join(base, `index${next}`)),
  ]
}

/**
 * Resolve a relative specifier to an existing file.
 * @param specifier - the import specifier; only `.` and `..` prefixed ones resolve.
 * @param fromDirectory - directory of the importing file.
 * @param isFile - whether a path is an existing regular file.
 * @returns the file path, or undefined when the specifier is not relative or no candidate exists.
 */
export async function resolveRelative(
  specifier: string,
  fromDirectory: string,
  isFile: (path: string) => Promise<boolean>,
): Promise<string | undefined> {
  if (!specifier.startsWith('./') && !specifier.startsWith('../') && specifier !== '.' && specifier !== '..') return undefined
  for (const candidate of candidatesFor(join(fromDirectory, specifier))) {
    if (await isFile(candidate)) return candidate
  }
  return undefined
}

/**
 * Relative imports an edit added that do not resolve to a file.
 * @param path - the edited file.
 * @param before - shape before the edit.
 * @param after - shape after the edit.
 * @param isFile - whether a path is an existing regular file.
 * @returns one issue per unresolved new import.
 */
export async function unresolvedImports(
  path: string,
  before: ModuleShape,
  after: ModuleShape,
  isFile: (path: string) => Promise<boolean>,
): Promise<Issue[]> {
  const known = new Set(before.imports.map(ref => ref.specifier))
  const issues: Issue[] = []
  for (const ref of after.imports) {
    if (known.has(ref.specifier)) continue
    if (!ref.specifier.startsWith('.')) continue
    if (await resolveRelative(ref.specifier, dirname(path), isFile) === undefined) {
      issues.push({ path, line: ref.line, column: 1, message: `import '${ref.specifier}' does not resolve to a file` })
    }
  }
  return issues
}

/**
 * Find the directory that owns a file: the nearest ancestor with a `package.json` or `tsconfig.json`.
 * @param path - the file.
 * @param boundary - directory the search stops at (the workspace root).
 * @param isFile - whether a path is an existing regular file.
 * @returns the owning directory, or the file's own directory when none is found below the boundary.
 */
export async function packageRoot(path: string, boundary: string, isFile: (path: string) => Promise<boolean>): Promise<string> {
  let directory = dirname(path)
  for (;;) {
    if (await isFile(join(directory, 'package.json')) || await isFile(join(directory, 'tsconfig.json'))) return directory
    const parent = dirname(directory)
    if (parent === directory || samePath(directory, boundary)) return dirname(path)
    directory = parent
  }
}

/** Limits of one importer scan. */
export interface ScanLimits {
  /** Most script files listed before the scan stops. */
  readonly maxFiles: number
  /** Time after which the scan stops, in milliseconds. */
  readonly budgetMs: number
  /** Largest file read, in bytes. */
  readonly maxFileBytes: number
}

/**
 * List the script files under a directory, depth first, skipping dependency and build output.
 * @param port - file-system access.
 * @param root - directory to scan.
 * @param limits - file and time limits.
 * @returns script file paths found before a limit was reached.
 */
export async function listScripts(port: FsPort, root: string, limits: ScanLimits): Promise<string[]> {
  const deadline = Date.now() + limits.budgetMs
  const files: string[] = []
  const pending = [root]
  while (pending.length > 0 && files.length < limits.maxFiles && Date.now() < deadline) {
    const directory = pending.pop() as string
    let entries
    try {
      entries = await port.list(directory)
    } catch {
      // A directory that vanished or cannot be listed contributes no files to the scan.
      continue
    }
    for (const entry of entries) {
      if (entry.type === 'directory') {
        if (!IGNORED_DIRECTORIES.has(entry.name) && !entry.name.startsWith('.')) pending.push(entry.path)
      } else if (entry.type === 'file' && SCRIPT_EXTENSIONS.includes(extname(entry.name).toLowerCase())) {
        if ((entry.size ?? 0) <= limits.maxFileBytes) files.push(entry.path)
      }
    }
  }
  return files.slice(0, limits.maxFiles)
}

/**
 * Find files in `files` that import `target` through a relative specifier.
 * @param ts - TypeScript compiler API.
 * @param port - file-system access.
 * @param files - candidate script files, usually from {@link listScripts}.
 * @param target - the edited module.
 * @param limits - time limit; the scan stops reading when it passes.
 * @returns the importers with the imports that resolve to the target.
 */
export async function findImporters(
  ts: Ts,
  port: FsPort,
  files: readonly string[],
  target: string,
  limits: ScanLimits,
): Promise<Importer[]> {
  const deadline = Date.now() + limits.budgetMs
  const known = new Set(files.map(file => normalize(file).toLowerCase()))
  const stem = basename(target, extname(target)) === 'index' ? basename(dirname(target)) : basename(target, extname(target))
  const found: Importer[] = []
  const exists = (path: string): Promise<boolean> => Promise.resolve(known.has(normalize(path).toLowerCase()))
  const queue = files.filter(file => !samePath(file, target))
  const worker = async (): Promise<void> => {
    for (let file = queue.pop(); file !== undefined && Date.now() < deadline; file = queue.pop()) {
      const text = await port.read(file)
      if (text === undefined || !text.includes(stem)) continue
      const refs: ImportRef[] = []
      for (const ref of analyzeModule(ts, file, text).imports) {
        const resolved = await resolveRelative(ref.specifier, dirname(file), exists)
        if (resolved !== undefined && samePath(resolved, target)) refs.push(ref)
      }
      if (refs.length > 0) found.push({ path: file, text, refs })
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return found.sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * Report importers that still import or use a name the edit removed.
 * @param importers - files that import the edited module.
 * @param removed - export names the edit removed.
 * @returns one issue per stale import line or namespace use.
 */
export function staleUses(importers: readonly Importer[], removed: readonly string[]): Issue[] {
  const issues: Issue[] = []
  for (const importer of importers) {
    const lines = importer.text.split('\n')
    for (const ref of importer.refs) {
      for (const name of removed) {
        const named = name === 'default' ? ref.hasDefault : ref.names.includes(name)
        if (named) {
          const what = name === 'default' ? 'the default export' : `'${name}'`
          issues.push({ path: importer.path, line: ref.line, column: 1, message: `imports ${what} from '${ref.specifier}', which no longer exports it` })
        } else if (ref.namespace !== undefined && name !== 'default') {
          const use = new RegExp(String.raw`\b${ref.namespace}\.${name}\b`)
          lines.forEach((text, index) => {
            if (use.test(text)) {
              issues.push({ path: importer.path, line: index + 1, column: 1, message: `uses ${ref.namespace}.${name}, which '${ref.specifier}' no longer exports` })
            }
          })
        }
      }
    }
  }
  return issues
}

/**
 * The local identifiers an importer uses for the changed exports, so a language-server error can be
 * matched to the lines that use them.
 * @param importer - a file that imports the edited module.
 * @param changed - export names whose signature changed.
 * @returns local identifiers (including namespace bindings), empty when the importer takes none of them.
 */
export function localNamesUsedBy(importer: Importer, changed: readonly string[]): string[] {
  const used = new Set<string>()
  for (const ref of importer.refs) {
    if (ref.namespace !== undefined) used.add(ref.namespace)
    for (const name of changed) {
      if (name === 'default') {
        if (ref.defaultLocal !== undefined) used.add(ref.defaultLocal)
        continue
      }
      const at = ref.names.indexOf(name)
      if (at >= 0) used.add(ref.locals[at] ?? name)
    }
  }
  return [...used]
}
