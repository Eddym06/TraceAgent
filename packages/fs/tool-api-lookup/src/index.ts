/**
 * Model-facing `api_lookup`: the version of a dependency installed in the workspace and the
 * signatures it exports, read from its type declarations in `node_modules` (or from a Python
 * virtual environment), so the agent writes against the API it has rather than one it remembers.
 * @module @eddym06/traceagent-tool-api-lookup
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'
import type { FsTarget } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import { declarationBlock, normalizePath, oneLine } from './declarations.ts'
import { exportLine, lookupNodePackage } from './node.ts'
import type { FoundExport, LookupLimits, NodePackage } from './node.ts'
import { lookupPythonPackage, pythonBlock } from './python.ts'
import type { PythonFiles, PythonPackage } from './python.ts'

export {
  commonJsExports, declarationBlock, declarationCandidates, exportedDeclarations, importBindings, localDeclarations, matchingBrace,
  moduleReExports, nameList, namespaceMembers,
  normalizePath, oneLine, reExports, withoutComments,
} from './declarations.ts'
export type { Declaration, ReExport } from './declarations.ts'
export { collectExports, exportLine, folderChain, lookupNodePackage, splitSpecifier, typesFromExports, typesPackageName } from './node.ts'
export type { Files, FoundExport, LookupLimits, NodePackage } from './node.ts'
export {
  collectPythonExports, lookupPythonPackage, normalizeDistribution, pythonAll, pythonBlock, pythonCandidates, pythonDefinitions,
  pythonRelativeImports, sitePackagesFolders,
} from './python.ts'
export type { PythonFiles, PythonPackage } from './python.ts'

export const name = 'tool-api-lookup'
export const inject = ['tools', 'systemPrompt', 'fs']

/** Configuration for `api_lookup`. */
export interface Config {
  /** Most exports listed; the rest are counted. */
  maxExports?: number
  /** Most files read while following re-exports from the entry. */
  maxFiles?: number
  /** Most characters in one listed signature. */
  maxSignatureChars?: number
  /** Most lines of one declaration shown when a symbol is asked for. */
  maxSymbolLines?: number
  /** Largest file read, in bytes; larger declaration files are passed over. */
  maxFileBytes?: number
  /** Folder names, at the workspace root or the start folder, that hold Python virtual environments. */
  pythonEnvFolders?: string[]
}

export const Config: z<Config> = z.object({
  maxExports: z.natural().min(1).default(150),
  maxFiles: z.natural().min(1).default(40),
  maxSignatureChars: z.natural().min(20).default(200),
  maxSymbolLines: z.natural().min(1).default(120),
  maxFileBytes: z.natural().min(1).default(4_000_000),
  pythonEnvFolders: z.array(z.string()).default(['.venv', 'venv', 'env']),
})

/** The arguments the model passes. */
export interface ApiLookupArgs {
  readonly package: string
  readonly symbol?: string
  readonly filter?: string
  readonly path?: string
  readonly language?: 'node' | 'python'
}

/** The result value. */
export interface ApiLookupValue {
  package: string
  language: 'node' | 'python'
  version?: string
  folder: string
  entry?: string
  exports: number
  text: string
}

/** The system prompt section that tells the model when to call `api_lookup`. */
export const SECTION = [
  '## api_lookup',
  'Before you write code against a library API you are not sure of, call api_lookup with the package name (a subpath such as zod/v4 works)',
  'to get the version installed in this workspace and the signatures it exports, read from its type declarations in node_modules',
  'or from a Python virtual environment. Pass symbol to see one export in full with its doc comment, or filter to list only matching names.',
  'Trust what it returns over what you remember of the library: the installed version decides the API.',
].join(' ')

/**
 * Check the arguments before anything is read.
 * @param args - the call arguments.
 */
export function validateApiLookupArgs(args: ApiLookupArgs): void {
  if (typeof args.package !== 'string' || args.package.trim().length === 0) throw new Error('package must name a dependency, such as zod or requests')
  if (args.symbol !== undefined && (typeof args.symbol !== 'string' || args.symbol.length === 0)) throw new Error('symbol must be an exported name')
  if (args.filter !== undefined && (typeof args.filter !== 'string' || args.filter.length === 0)) throw new Error('filter must be part of a name')
  if (args.path !== undefined && (typeof args.path !== 'string' || args.path.startsWith('/') || /^[A-Za-z]:/.test(args.path) || normalizePath(args.path.replaceAll('\\', '/')).startsWith('..'))) {
    throw new Error('path must be a folder inside the workspace, relative to its root')
  }
  if (args.language !== undefined && !['node', 'python'].includes(args.language)) throw new Error('language must be node or python')
}

function closeNames(exports: FoundExport[], symbol: string): string[] {
  const wanted = symbol.toLowerCase()
  const names = [...new Set(exports.map(item => item.name))]
  return names.filter(item => item.toLowerCase().includes(wanted) || wanted.includes(item.toLowerCase())).slice(0, 10)
}

/**
 * Whether a signature declares the name it is exported under: its own declared name when it has one,
 * otherwise any whole-word use of the name.
 * @param signature - the export's one-line signature.
 * @param name - the name it is exported under.
 * @returns true when the signature shows that name.
 */
export function signatureNames(signature: string, name: string): boolean {
  const declared = DECLARED.exec(signature)
  if (declared !== null) return declared[1] === name
  return new RegExp(`(?:^|[^\\w$])${name.replaceAll('$', '\\$')}(?:[^\\w$]|$)`).test(signature)
}

const DECLARED = new RegExp(String.raw`^(?:export\s+)?(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?`
  + String.raw`(?:function\*?|class|interface|type|const|let|var|enum|namespace|module|def)\s+([\w$]+)`)

/**
 * The list of exports as the model reads it: one line per name, overloads folded into a count.
 * @param exports - the exports.
 * @param maxExports - the most names listed.
 * @param maxChars - the most characters in one line.
 * @returns the lines.
 */
export function exportList(exports: FoundExport[], maxExports: number, maxChars: number): string[] {
  const byName = new Map<string, FoundExport[]>()
  for (const item of exports) byName.set(item.name, [...byName.get(item.name) ?? [], item])
  const lines: string[] = []
  for (const [, group] of byName) {
    if (lines.length === maxExports) break
    const first = group[0] as FoundExport
    const overloads = group.length > 1 && group.every(item => item.kind === 'function') ? ` (+${String(group.length - 1)} overloads)` : ''
    const named = signatureNames(first.signature, first.name)
    lines.push(`- ${exportLine(first, maxChars)}${overloads}${named ? '' : ` (exported as ${first.name})`}`)
  }
  if (byName.size > lines.length) lines.push(`… ${String(byName.size - lines.length)} more; pass symbol to see one in full.`)
  return lines
}

type Found = { language: 'node'; found: NodePackage } | { language: 'python'; found: PythonPackage }

function header(result: Found): string {
  const { found } = result
  const version = found.version === undefined ? ' (no version stated)' : ` ${found.version}`
  if (result.language === 'node') {
    const node = result.found
    const where = node.entry === undefined ? '' : `; read from ${node.entry}`
    const types = node.typesPackage === undefined ? '' : ` (declarations from ${node.typesPackage}${node.typesVersion === undefined ? '' : ` ${node.typesVersion}`})`
    const subpath = node.subpath === '' ? '' : ` (subpath ${node.subpath})`
    return `${node.name}${version}${subpath}: Node package in ${node.folder}${where}${types}`
  }
  const python = result.found
  const module = python.module === python.name ? '' : ` (module ${python.module})`
  return `${python.name}${version}${module}: Python package in ${python.sitePackages}${python.entry === undefined ? '' : `; read from ${python.entry}`}`
}

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>
  const limits: LookupLimits = { maxFiles: settings.maxFiles, maxSignatureChars: settings.maxSignatureChars }

  ctx.systemPrompt.section({
    name: 'tool:api_lookup',
    order: ctx.systemPrompt.getSectionOrder('TOOL_API_LOOKUP'),
    text: SECTION,
  })

  const workspaceRoot = async (exec: ToolExecution): Promise<FsTarget> => {
    const sessionCwd = exec.agent?.session.header.cwd
    const sessionId = exec.agent?.session.id
    const isolated = sessionId === undefined
      ? undefined
      : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, sessionCwd)
    return await ctx.fs.resolve(isolated ?? (sessionCwd === undefined || sessionCwd.length === 0 ? '.' : sessionCwd), { signal: exec.signal })
  }

  ctx.tools.register(defineTool({
    name: 'api_lookup',
    description: 'The installed version of a dependency and the signatures it exports, read from its type declarations (node_modules or a Python virtual environment). Pass symbol for one export in full.',
    parameters: {
      package: { type: 'string', required: true, description: 'The dependency: a Node package (zod, @scope/name, zod/v4) or a Python distribution or module (requests, PIL.Image).' },
      symbol: { type: 'string', description: 'One exported name to show in full, with its doc comment.' },
      filter: { type: 'string', description: 'List only the exports whose names contain this text (any case), for packages with many exports.' },
      path: { type: 'string', description: 'A folder inside the workspace to look from (for a package of a monorepo); default the workspace root.' },
      language: { type: 'string', enum: ['node', 'python'], description: 'Look only for a Node or only for a Python package; by default Node is tried first.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          package: { type: 'string', required: true },
          language: { type: 'string', required: true },
          version: { type: 'string' },
          folder: { type: 'string', required: true },
          entry: { type: 'string' },
          exports: { type: 'integer', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { package: dependency, symbol } = args as ApiLookupArgs
      return { card: 'generic', title: `api_lookup: ${dependency}${symbol === undefined ? '' : ` ${symbol}`}`, kind: 'read' }
    },
    async execute(args: ApiLookupArgs, exec) {
      validateApiLookupArgs(args)
      const fs = ctx.fs
      const root = await workspaceRoot(exec)
      const base = fs.processPath(root)
      const start = args.path === undefined ? '' : normalizePath(args.path.replaceAll('\\', '/'))
      const files: PythonFiles = {
        read: async (path) => {
          try {
            const target = await fs.resolve(path, { cwd: base, signal: exec.signal })
            const info = await fs.stat(target, exec.signal)
            if (info?.type !== 'file' || (info.size !== undefined && info.size > settings.maxFileBytes)) return undefined
            return await fs.readText(target, exec.signal)
          } catch {
            // A file that cannot be read counts as missing; the lookup tries the next place.
            return undefined
          }
        },
        list: async (path) => {
          try {
            return (await fs.listDir(await fs.resolve(path, { cwd: base, signal: exec.signal }), exec.signal)).map(entry => entry.name)
          } catch {
            // A folder that cannot be listed counts as missing.
            return undefined
          }
        },
      }
      const dependency = args.package.trim()
      const envFolders = start === '' ? settings.pythonEnvFolders : [...settings.pythonEnvFolders.map(env => `${start}/${env}`), ...settings.pythonEnvFolders]
      let result: Found | undefined
      for (const language of args.language === undefined ? ['node', 'python'] as const : [args.language]) {
        if (language === 'node') {
          const found = await lookupNodePackage(files, dependency, start, limits)
          if (found !== undefined) result = { language, found }
        } else {
          const found = await lookupPythonPackage(files, dependency, envFolders, limits)
          if (found !== undefined) result = { language, found }
        }
        if (result !== undefined) break
      }
      if (result === undefined) {
        throw new Error(`${dependency} is not installed here: no node_modules/${dependency.split('/').slice(0, dependency.startsWith('@') ? 2 : 1).join('/')} from ${start === '' ? 'the workspace root' : start} up, and no virtual environment in ${envFolders.join(', ')} has it. Install it first, or pass path for a package of a monorepo.`)
      }
      const { found } = result
      const lines = [header(result)]
      if (found.entry === undefined) lines.push('No entry file was found to read its exports from.')
      else if (!found.typed) lines.push(result.language === 'node' ? 'It ships no type declarations; the names come from its JavaScript entry.' : 'It ships no .pyi stubs; the names come from its Python source.')
      if (args.symbol === undefined) {
        if (found.entry !== undefined) {
          const total = new Set(found.exports.map(item => item.name)).size
          const wanted = args.filter?.toLowerCase()
          const listed = wanted === undefined ? found.exports : found.exports.filter(item => item.name.toLowerCase().includes(wanted))
          const count = new Set(listed.map(item => item.name)).size
          lines.push(wanted === undefined ? `${String(total)} exports:` : `${String(count)} of ${String(total)} exports match "${args.filter as string}":`)
          lines.push(...exportList(listed, settings.maxExports, settings.maxSignatureChars))
        }
        if (result.language === 'node' && result.found.foreign.length > 0) lines.push(`It also re-exports everything from: ${result.found.foreign.join(', ')}.`)
        if (found.stopped) lines.push(`Stopped following re-exports after ${String(settings.maxFiles)} files; some exports may be missing.`)
      } else {
        const symbol = args.symbol
        const matches = found.exports.filter(item => item.name === symbol)
        if (matches.length === 0) {
          const close = closeNames(found.exports, symbol)
          lines.push(`${symbol} is not among its ${String(new Set(found.exports.map(item => item.name)).size)} exports.${close.length === 0 ? '' : ` Close names: ${close.join(', ')}.`}`)
        }
        const texts = new Map<string, string | undefined>()
        for (const match of matches) {
          if (match.start === 0 && ['export', 'namespace', 'import', 'name'].includes(match.kind)) {
            lines.push(`${match.name}: ${oneLine(match.signature, settings.maxSignatureChars)} (in ${match.file}; its declaration is in another module)`)
            continue
          }
          if (!texts.has(match.file)) texts.set(match.file, await files.read(match.file))
          const text = texts.get(match.file)
          if (text === undefined) continue
          const block = result.language === 'node' ? declarationBlock(text, match, settings.maxSymbolLines) : pythonBlock(text, match, settings.maxSymbolLines)
          lines.push(`From ${match.file}:`, `\`\`\`${result.language === 'node' ? 'ts' : 'python'}`, block, '```')
        }
      }
      const value: ApiLookupValue = {
        package: dependency,
        language: result.language,
        folder: result.language === 'node' ? result.found.folder : result.found.sitePackages,
        exports: new Set(found.exports.map(item => item.name)).size,
        text: lines.join('\n'),
      }
      if (found.version !== undefined) value.version = found.version
      if (found.entry !== undefined) value.entry = found.entry
      return value
    },
  }))
}
