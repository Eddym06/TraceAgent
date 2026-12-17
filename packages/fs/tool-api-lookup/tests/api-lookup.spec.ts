import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as ApiLookup from '../src/index.ts'
import {
  collectExports, collectPythonExports, commonJsExports, declarationBlock, declarationCandidates, exportList, exportedDeclarations,
  folderChain,
  lookupPythonPackage, normalizeDistribution, normalizePath, oneLine, pythonAll, pythonBlock, pythonCandidates, pythonDefinitions,
  pythonRelativeImports, reExports, splitSpecifier, typesFromExports, typesPackageName, validateApiLookupArgs,
  importBindings, localDeclarations, matchingBrace, moduleReExports, namespaceMembers, withoutComments, nameList, signatureNames,
} from '../src/index.ts'
import type { Files } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-api-lookup-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

async function setup(root: string, config: ApiLookup.Config = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(ApiLookup, config)
  return ctx
}

let counter = 0
const agent = (id: string, cwd: string) => ({ id, session: { id, header: { cwd } } })

async function lookup(ctx: Context, args: unknown, who?: unknown): Promise<ToolExecutionResult & { text: string }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`api-${String(++counter)}`), name: 'api_lookup', arguments: args, signal: new AbortController().signal,
    ...who === undefined ? {} : { agent: who as never },
  })
  return { ...result, text: result.content.map(block => (block.type === 'text' ? block.text : '')).join('') }
}

const memory = (files: Record<string, string>): Files => ({ read: async path => files[path] })
const limits = { maxFiles: 10, maxSignatureChars: 200 }

const DTS = [
  '/** Parse a value. */',
  'export declare function parse(input: string): number;',
  'export declare function parse(input: string, radix: number): number;',
  'export interface Options {',
  '  strict?: boolean',
  '}',
  'export type Mode =',
  '  | "fast"',
  '  | "safe";',
  'export declare const VERSION: string;',
  'export declare class Parser extends Base {',
  '  run(): void',
  '}',
  'declare function helper(): void;',
  'export { helper, helper as aliasHelper, missing };',
  "export * from './more.js';",
  "export * as util from './util.js';",
  "export { Thing as Renamed, Other } from './things';",
  "export * from 'other-package';",
  '',
].join('\n')

describe('declarations', () => {
  it('lists exported declarations with one-line heads, bare exports and aliases', () => {
    const found = exportedDeclarations(DTS, 200)
    expect(found.map(item => `${item.kind} ${item.name}: ${item.signature}`)).toEqual([
      'function parse: export declare function parse(input: string): number',
      'function parse: export declare function parse(input: string, radix: number): number',
      'interface Options: export interface Options',
      'type Mode: export type Mode = | "fast" | "safe"',
      'const VERSION: export declare const VERSION: string',
      'class Parser: export declare class Parser extends Base',
      'function helper: declare function helper(): void',
      'function aliasHelper: declare function helper(): void',
      'export missing: missing',
    ])
    expect(exportedDeclarations('export { a as b }', 50)).toEqual([{ name: 'b', kind: 'export', signature: 'a as b', start: 0 }])
  })

  it('stops a JavaScript head before a function or value body', () => {
    const js = 'export function run(a) {\n  return a;\n}\nexport const config = {\n  a: 1,\n};\nexport const go = () => {\n  x();\n}\nexport async function* gen() {}\n'
    expect(exportedDeclarations(js, 200).map(item => item.signature)).toEqual(['export function run(a)', 'export const config =', 'export const go = () =>', 'export async function* gen()'])
    expect(exportedDeclarations('export type Shape = {\n  a: string;\n}\n', 200)[0]?.signature).toBe('export type Shape = { a: string; }')
    expect(exportedDeclarations('export declare const x', 200)[0]?.signature).toBe('export declare const x')
  })

  it('reads re-exports in file order and CommonJS export names', () => {
    expect(reExports(DTS)).toEqual([
      { from: '', names: [{ name: 'helper', as: 'helper' }, { name: 'helper', as: 'aliasHelper' }, { name: 'missing', as: 'missing' }] },
      { from: './more.js' },
      { from: './util.js', namespace: 'util' },
      { from: './things', names: [{ name: 'Thing', as: 'Renamed' }, { name: 'Other', as: 'Other' }] },
      { from: 'other-package' },
    ])
    expect(reExports('export { type A, }')).toEqual([{ from: '', names: [{ name: 'A', as: 'A' }] }])
    expect(commonJsExports('exports.a = 1\nmodule.exports.b = 2\nexports.a = 3\n')).toEqual(['a', 'b'])
  })

  it('returns a whole declaration with its JSDoc and caps long ones', () => {
    const [parse] = exportedDeclarations(DTS, 200)
    expect(declarationBlock(DTS, parse as ApiLookup.Declaration, 10)).toBe('/** Parse a value. */\nexport declare function parse(input: string): number;')
    const parser = exportedDeclarations(DTS, 200).find(item => item.name === 'Parser') as ApiLookup.Declaration
    expect(declarationBlock(DTS, parser, 10)).toBe('export declare class Parser extends Base {\n  run(): void\n}')
    expect(declarationBlock(DTS, parser, 1)).toBe('export declare class Parser extends Base {\n… 2 more lines')
    expect(declarationBlock('x */\nexport type A = 1', { name: 'A', kind: 'type', signature: '', start: 5 }, 5)).toBe('export type A = 1')
    expect(declarationBlock('export interface Open {', { name: 'Open', kind: 'interface', signature: '', start: 0 }, 5)).toBe('export interface Open {')
  })

  it('maps relative specifiers to declaration candidates and normalizes paths', () => {
    expect(declarationCandidates('pkg/lib/index.d.ts', './types.js')).toEqual(['pkg/lib/types.d.ts', 'pkg/lib/types.d.mts', 'pkg/lib/types.d.cts', 'pkg/lib/types/index.d.ts', 'pkg/lib/types.ts'])
    expect(declarationCandidates('index.d.ts', './a.d.ts')).toEqual(['a.d.ts'])
    expect(normalizePath('a/./b/../c//d')).toBe('a/c/d')
    expect(normalizePath('../x/..')).toBe('..')
    expect(oneLine('a\n   b', 3)).toBe('a b')
    expect(oneLine('abcdef', 4)).toBe('abc…')
  })
})

describe('bundled and export = declaration files', () => {
  const BUNDLED = [
    "import def, { a as Alpha, type B, c } from './chunk.js';",
    "import * as all from './all.js';",
    "import { Ext } from 'ext';",
    "import './side.js';",
    'declare namespace Inner {',
    '  export { Alpha };',
    '}',
    'export { Alpha, B as Beta, all, def, Ext, Inner };',
    '',
  ].join('\n')

  it('reads import bindings and turns bare exports of imports into re-exports', () => {
    expect([...importBindings(BUNDLED)]).toEqual([
      ['def', { from: './chunk.js', name: 'default' }], ['Alpha', { from: './chunk.js', name: 'a' }], ['B', { from: './chunk.js', name: 'B' }],
      ['c', { from: './chunk.js', name: 'c' }], ['all', { from: './all.js', name: '*' }], ['Ext', { from: 'ext', name: 'Ext' }],
    ])
    expect(moduleReExports(BUNDLED)).toEqual([
      { from: './chunk.js', names: [{ name: 'a', as: 'Alpha' }] }, { from: './chunk.js', names: [{ name: 'B', as: 'Beta' }] },
      { from: './all.js', namespace: 'all' }, { from: './chunk.js', names: [{ name: 'default', as: 'def' }] }, { from: 'ext', names: [{ name: 'Ext', as: 'Ext' }] },
    ])
    expect(exportedDeclarations(BUNDLED, 100).map(item => item.name)).toEqual(['Inner'])
  })

  it('follows a bundled entry into its chunks without calling a named import a wholesale re-export', async () => {
    const files = memory({ 'chunk.d.ts': 'declare const a: 1;\nexport { a };\nexport interface B {}\n' })
    const result = await collectExports(files, { path: 'index.d.ts', text: BUNDLED }, limits)
    expect(result.exports.map(item => `${item.kind} ${item.name}`)).toEqual(['namespace Inner', 'const Alpha', 'interface Beta', 'namespace all', 'export def', 'export Ext'])
    expect(result.foreign).toEqual([])
  })

  it('lists the members of a namespace exported with export =, skipping braces in comments and strings', () => {
    const text = [
      'declare namespace lib {',
      '    /** Uses { and } in a comment. */',
      '    function make(name: string): Thing;',
      "    const marker = '}';",
      '    // a } in a line comment',
      '    const tick = `}`;',
      '    const escaped = "\\"}";',
      '    namespace nested {',
      '        function deep(): void;',
      '    }',
      '    interface Thing {',
      '        name: string;',
      '    }',
      '}',
      'declare function lib(): void;',
      'export = lib;',
    ].join('\n')
    expect(exportedDeclarations(text, 100).map(item => `${item.kind} ${item.name}`)).toEqual([
      'function make', 'const marker', 'const tick', 'const escaped', 'namespace nested', 'interface Thing', 'function lib',
    ])
    const lib = localDeclarations(text, 100).find(item => item.kind === 'namespace') as ApiLookup.Declaration
    const thing = namespaceMembers(text, lib, 100).find(item => item.name === 'Thing') as ApiLookup.Declaration
    expect(declarationBlock(text, thing, 10)).toBe('interface Thing {\n        name: string;\n    }')
    expect(exportedDeclarations('export = missing;', 100)).toEqual([{ name: 'missing', kind: 'export', signature: 'export = missing', start: 0 }])
    expect(exportedDeclarations('declare namespace Empty {}\nexport = Empty;', 100)).toEqual([])
    expect(matchingBrace('{ /* unclosed', 0)).toBe(13)
    expect(matchingBrace('{ // unclosed', 0)).toBe(13)
    expect(matchingBrace('{ { }', 0)).toBe(5)
    expect(withoutComments('const a: /* x */ number // y\n')).toBe('const a:   number \n')
  })
})

describe('node lookup', () => {
  it('splits specifiers and names @types packages', () => {
    expect(splitSpecifier('@scope/name/sub/path')).toEqual({ name: '@scope/name', subpath: 'sub/path' })
    expect(splitSpecifier('zod')).toEqual({ name: 'zod', subpath: '' })
    expect(typesPackageName('@scope/name')).toBe('@types/scope__name')
    expect(typesPackageName('lodash')).toBe('@types/lodash')
    expect(folderChain('a/b')).toEqual(['a/b', 'a', ''])
  })

  it('picks declarations from exports maps', () => {
    expect(typesFromExports({ '.': { import: { types: './a.d.mts' }, require: './b.cjs' } }, '')).toBe('./a.d.mts')
    expect(typesFromExports({ './v4': [{ default: './v4.d.ts' }] }, 'v4')).toBe('./v4.d.ts')
    expect(typesFromExports({ './v4': ['./v4.js'] }, 'v4')).toBeUndefined()
    expect(typesFromExports({ types: './t.d.ts' }, '')).toBe('./t.d.ts')
    expect(typesFromExports({ types: './t.d.ts' }, 'sub')).toBeUndefined()
    expect(typesFromExports({ '.': 3 }, '')).toBeUndefined()
    expect(typesFromExports({ '.': { node: {} } }, '')).toBeUndefined()
  })

  it('follows re-exports through files, stops at the file limit, and names foreign modules', async () => {
    const files = memory({
      'e.d.ts': "export * from './a';\nexport * from './a';\nexport { b as bee } from './b';\nexport * from './gone';\nexport * as ns from './c';\nexport { z } from './gone2';\nexport { q } from './b';\nexport * from 'dep';\nexport * from 'dep';\n",
      'a.d.ts': "export declare const a: 1;\nexport * from './e';\n",
      'b.d.ts': 'export declare const b: 2;\nexport declare const other: 3;\nexport { inner } from "./inner";\n',
      'inner.d.ts': 'export declare const inner: 4;',
    })
    const result = await collectExports(files, { path: 'e.d.ts', text: (await files.read('e.d.ts')) as string }, limits)
    expect(result.exports.map(item => `${item.name}@${item.file}`)).toEqual(['a@a.d.ts', 'bee@b.d.ts', 'ns@e.d.ts', 'z@e.d.ts', 'q@e.d.ts'])
    expect(result.foreign).toEqual(['dep'])
    expect(result.stopped).toBe(false)
    const capped = await collectExports(files, { path: 'e.d.ts', text: (await files.read('e.d.ts')) as string }, { ...limits, maxFiles: 1 })
    expect(capped.stopped).toBe(true)
    const nested = memory({ 'z.d.ts': "export * as ns2 from './y';\nexport * as skip from './y';\nexport { kept, dropped } from './k';\n", 'k.d.ts': 'export declare const kept: 1;\n' })
    const narrowed = await collectExports(nested, { path: 'x.d.ts', text: "export { ns2, kept as k2 } from './z';\n" }, limits)
    expect(narrowed.exports.map(item => `${item.name}@${item.file}`)).toEqual(['ns2@z.d.ts', 'k2@k.d.ts'])
  })
})

describe('python', () => {
  const INIT = [
    '"""Package."""',
    'from .core import Session, request as send, _private',
    'from .gone import (',
    '    lost,  # comment',
    ')',
    'from . import helpers',
    'from .star import *',
    '__all__ = ["Session", "send", "lost", "get", "VERSION", "absent"]',
    'VERSION: str = "1"',
    '@decorator',
    'def get(url: str,',
    '        params: dict | None = None) -> Response:',
    '    """Get."""',
    '    return send("GET", url)',
    '',
    'class _Hidden:',
    '    pass',
    'def _private_fn(): pass',
  ].join('\n')

  it('reads definitions, __all__, relative imports and blocks', () => {
    const definitions = pythonDefinitions(INIT, 200)
    expect(definitions.map(item => `${item.kind} ${item.name}: ${item.signature}`)).toEqual([
      'variable __all__: __all__ = ["Session", "send", "lost", "get", "VERSION", "absent"]',
      'variable VERSION: VERSION: str = "1"',
      'function get: def get(url: str, params: dict | None = None) -> Response',
      'class _Hidden: class _Hidden',
      'function _private_fn: def _private_fn()',
    ])
    expect(pythonAll(INIT)).toEqual(['Session', 'send', 'lost', 'get', 'VERSION', 'absent'])
    expect(pythonAll('x = 1')).toBeUndefined()
    expect(pythonRelativeImports(INIT)).toEqual([
      { from: '.core', names: [{ name: 'Session', as: 'Session' }, { name: 'request', as: 'send' }, { name: '_private', as: '_private' }] },
      { from: '.gone', names: [{ name: 'lost', as: 'lost' }] },
      { from: '.', names: [{ name: 'helpers', as: 'helpers' }] },
      { from: '.star', names: [] },
    ])
    const get = definitions.find(item => item.name === 'get') as ApiLookup.Declaration
    expect(pythonBlock(INIT, get, 20)).toBe('@decorator\ndef get(url: str,\n        params: dict | None = None) -> Response:\n    """Get."""\n    return send("GET", url)')
    expect(pythonBlock(INIT, get, 2)).toBe('@decorator\ndef get(url: str,\n… 3 more lines')
    expect(pythonBlock('def f(\n    a,\n):\n    pass\nx = 1', pythonDefinitions('def f(\n    a,\n):\n    pass\nx = 1', 100)[0] as ApiLookup.Declaration, 10)).toBe('def f(\n    a,\n):\n    pass')
  })

  it('maps relative imports to candidate files', () => {
    expect(pythonCandidates('site/pkg/__init__.py', '.core')).toEqual(['site/pkg/core.pyi', 'site/pkg/core/__init__.pyi', 'site/pkg/core.py', 'site/pkg/core/__init__.py'])
    expect(pythonCandidates('site/pkg/sub/mod.py', '..util.text')).toEqual(['site/pkg/util/text.pyi', 'site/pkg/util/text/__init__.pyi', 'site/pkg/util/text.py', 'site/pkg/util/text/__init__.py'])
    expect(pythonCandidates('site/pkg/mod.py', '.')).toEqual(['site/pkg/__init__.pyi', 'site/pkg/__init__.py'])
    expect(normalizeDistribution('Typing.Extensions-x')).toBe('typing_extensions_x')
  })

  it('names an aliased import it cannot resolve and passes over a site folder it cannot list', async () => {
    const listings: Record<string, string[]> = { venv: ['lib'], 'venv/lib': ['site-packages'], env: ['lib', 'bin'] }
    const files = { read: async () => undefined, list: async (path: string) => listings[path] }
    const result = await collectPythonExports(files, { path: 'p/__init__.py', text: 'from .gone import lost as found\n' }, limits)
    expect(result.exports.map(item => item.signature)).toEqual(['from .gone import lost as found'])
    // venv/lib/site-packages cannot be listed, and env/lib is a file rather than a folder.
    expect(await lookupPythonPackage(files, 'x', ['venv', 'env'], limits)).toBeUndefined()
  })

  it('collects public names, in __all__ order when there is one, and stops at the file limit', async () => {
    const files = {
      read: async (path: string) => ({ 'pkg/core.py': 'class Session:\n    pass\ndef request(method, url): ...\n' } as Record<string, string>)[path],
      list: async () => undefined,
    }
    const result = await collectPythonExports(files, { path: 'pkg/__init__.py', text: INIT }, limits)
    expect(result.exports.map(item => `${item.kind} ${item.name}`)).toEqual(['class Session', 'function send', 'import lost', 'function get', 'variable VERSION', 'name absent'])
    const open = await collectPythonExports(files, { path: 'pkg/__init__.py', text: 'from .core import Session\nfrom .core import Session\ndef run(): ...\nX = 1\n' }, { ...limits, maxFiles: 1 })
    expect(open.exports.map(item => `${item.kind} ${item.name}`)).toEqual(['function run', 'import Session'])
    expect(open.stopped).toBe(true)
  })
})

describe('export list', () => {
  it('folds overloads, names aliases and counts the rest', () => {
    const exports = [
      { name: 'f', kind: 'function', signature: 'export declare function f(): void', start: 1, file: 'a' },
      { name: 'f', kind: 'function', signature: 'export declare function f(a: 1): void', start: 2, file: 'a' },
      { name: 'g', kind: 'function', signature: 'declare function h(): void', start: 3, file: 'a' },
      { name: 'k', kind: 'const', signature: 'export const k', start: 4, file: 'a' },
    ]
    expect(exportList(exports, 2, 200)).toEqual(['- function f(): void (+1 overloads)', '- function h(): void (exported as g)', '… 1 more; pass symbol to see one in full.'])
  })

  it('tells an alias by the declared name and reads name lists with comments', () => {
    expect(signatureNames('type TomlValue = TomlPrimitive | TomlTable', 'TomlPrimitive')).toBe(false)
    expect(signatureNames('export declare class A', 'A')).toBe(true)
    expect(signatureNames('(in file) $value', '$value')).toBe(true)
    expect(signatureNames('(in file) other', 'value')).toBe(false)
    expect(nameList('/** @deprecated use TomlValue */\n  TomlValue as TomlPrimitive, type B, // trailing\n C, 1bad, ')).toEqual([
      { name: 'TomlValue', local: 'TomlPrimitive' }, { name: 'B', local: 'B' }, { name: 'C', local: 'C' },
    ])
    expect(reExports('export type {\n  /** old */\n  A as B,\n} from "./x"')).toEqual([{ from: './x', names: [{ name: 'A', as: 'B' }] }])
  })
})

describe('api_lookup tool', () => {
  it('validates its arguments', () => {
    expect(() => { validateApiLookupArgs({ package: ' ' }) }).toThrow('package must name')
    expect(() => { validateApiLookupArgs({ package: 'a', symbol: '' }) }).toThrow('symbol must')
    expect(() => { validateApiLookupArgs({ package: 'a', filter: '' }) }).toThrow('filter must')
    expect(() => { validateApiLookupArgs({ package: 'a', path: '/abs' }) }).toThrow('path must')
    expect(() => { validateApiLookupArgs({ package: 'a', path: 'C:\\x' }) }).toThrow('path must')
    expect(() => { validateApiLookupArgs({ package: 'a', path: 'a/../../b' }) }).toThrow('path must')
    expect(() => { validateApiLookupArgs({ package: 'a', language: 'go' as never }) }).toThrow('language must')
    expect(() => { validateApiLookupArgs({ package: 'a', path: 'apps/web', language: 'node' }) }).not.toThrow()
  })

  it('registers its section and lists a typed package found from a nested folder', async () => {
    const root = await project({
      'node_modules/lib/package.json': '{"name":"lib","version":"2.1.0","exports":{".":{"types":"./dist/index.d.ts"},"./sub":{"types":"./dist/sub.d.ts"}}}',
      'node_modules/lib/dist/index.d.ts': `${DTS}export {};\n`,
      'node_modules/lib/dist/more.d.ts': 'export declare const more: boolean;\n',
      'node_modules/lib/dist/things.d.ts': 'export declare class Thing {}\n',
      'node_modules/lib/dist/sub.d.ts': 'export declare const sub: 1;\n',
      'apps/web/src/a.ts': '',
    })
    const ctx = await setup(root)
    expect((await ctx.systemPrompt.assemble()).sections.find(section => section.name === 'tool:api_lookup')?.text).toContain('## api_lookup')
    const result = await lookup(ctx, { package: 'lib', path: 'apps/web' })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('lib 2.1.0: Node package in node_modules/lib; read from node_modules/lib/dist/index.d.ts')
    expect(result.text).toContain('- function parse(input: string): number (+1 overloads)')
    expect(result.text).toContain('- class Thing (exported as Renamed)')
    expect(result.text).toContain('- Other from \'./things\'')
    expect(result.text).toContain('It also re-exports everything from: other-package.')
    expect(result.value).toMatchObject({ package: 'lib', language: 'node', version: '2.1.0', folder: 'node_modules/lib', entry: 'node_modules/lib/dist/index.d.ts' })
    const filtered = await lookup(ctx, { package: 'lib', filter: 'PARS' })
    expect(filtered.text).toContain('2 of 12 exports match "PARS":\n- function parse(input: string): number (+1 overloads)\n- class Parser extends Base\nIt also')
    const sub = await lookup(ctx, { package: 'lib/sub' })
    expect(sub.text).toContain('lib 2.1.0 (subpath sub): Node package in node_modules/lib; read from node_modules/lib/dist/sub.d.ts\n1 exports:\n- const sub: 1')
  })

  it('shows one symbol in full, names a re-export without a body, and suggests close names', async () => {
    const root = await project({
      'node_modules/lib/package.json': '{"version":"1.0.0","types":"index.d.ts"}',
      'node_modules/lib/index.d.ts': DTS,
    })
    const ctx = await setup(root)
    const parse = await lookup(ctx, { package: 'lib', symbol: 'parse' })
    expect(parse.text).toContain('From node_modules/lib/index.d.ts:\n```ts\n/** Parse a value. */\nexport declare function parse(input: string): number;\n```')
    expect(parse.text.match(/From /g)).toHaveLength(2)
    expect((await lookup(ctx, { package: 'lib', symbol: 'util' })).text).toContain("util: * as util from './util.js' (in node_modules/lib/index.d.ts; its declaration is in another module)")
    expect((await lookup(ctx, { package: 'lib', symbol: 'pars' })).text).toContain('pars is not among its 11 exports. Close names: parse, Parser.')
    expect((await lookup(ctx, { package: 'lib', symbol: 'qqq' })).text).toMatch(/qqq is not among its 11 exports\.$/)
    const real = ctx.fs.readText.bind(ctx.fs)
    let calls = 0
    vi.spyOn(ctx.fs, 'readText').mockImplementation(async (...args) => (++calls === 3 ? await Promise.reject(new Error('gone')) : await real(...args)))
    expect((await lookup(ctx, { package: 'lib', symbol: 'Options' })).text).not.toContain('From ')
  })

  it('falls back to @types, then to the JavaScript entry and CommonJS names', async () => {
    const root = await project({
      'node_modules/plain/package.json': '{"version":"3.0.0","main":"lib/main.js"}',
      'node_modules/plain/lib/main.js': 'exports.alpha = 1\nexports.beta = function () {}\n',
      'node_modules/@types/plain/package.json': '{"version":"3.0.1","types":"index.d.ts"}',
      'node_modules/@types/plain/index.d.ts': 'export declare function alpha(): number;\n',
      'node_modules/esm/package.json': '{"version":"1.0.0","exports":{".":{"import":"./esm.js"}}}',
      'node_modules/esm/esm.js': 'export function go(a) {\n  return a\n}\n',
      'node_modules/cjs/package.json': '{"main":"main.js"}',
      'node_modules/cjs/main.js': 'exports.one = 1\n',
      'node_modules/empty/package.json': '{"version":"0.0.1"}',
      'node_modules/@types/notypes/package.json': '{}',
      'node_modules/@types/notypes/index.d.ts': 'export declare const t: 1;',
      'node_modules/notypes/package.json': '{"version":"1"}',
      'node_modules/notypes/index.js': '',
      'node_modules/bad/package.json': 'not json',
      'node_modules/arr/package.json': '[]',
      'node_modules/sub/package.json': '{"version":"1"}',
      'node_modules/sub/feature/index.js': 'export const feature = 1\n',
      'node_modules/typings/package.json': '{"typings":"t.d.ts"}',
      'node_modules/typings/t.d.ts': 'export declare const typed: 1;',
      'node_modules/mod/package.json': '{"module":"m.js","main":"c.js"}',
      'node_modules/mod/m.js': 'export const viaModule = 1',
      'node_modules/req/package.json': '{"exports":{".":{"require":"./r.js"}}}',
      'node_modules/req/r.js': 'exports.viaRequire = 1',
      'node_modules/nodecond/package.json': '{"exports":{".":{"node":{"default":"./n.js"}}}}',
      'node_modules/nodecond/n.js': 'export const viaNode = 1',
      'node_modules/condsub/package.json': '{"exports":{"import":"./x.js"}}',
      'node_modules/condsub/s.js': 'export const viaSub = 1',
      'node_modules/halftypes/package.json': '{"main":"h.js"}',
      'node_modules/halftypes/h.js': 'export const half = 1',
      'node_modules/@types/halftypes/package.json': '{}',
    })
    const ctx = await setup(root)
    expect((await lookup(ctx, { package: 'plain' })).text).toContain('plain 3.0.0: Node package in node_modules/plain; read from node_modules/@types/plain/index.d.ts (declarations from @types/plain 3.0.1)')
    const esm = await lookup(ctx, { package: 'esm', symbol: 'go' })
    expect(esm.text).toContain('It ships no type declarations; the names come from its JavaScript entry.')
    expect(esm.text).toContain('```ts\nexport function go(a) {\n  return a\n}\n```')
    const cjs = await lookup(ctx, { package: 'cjs' })
    expect(cjs.text).toContain('cjs (no version stated): Node package in node_modules/cjs; read from node_modules/cjs/main.js')
    expect(cjs.text).toContain('- exports.one')
    expect(cjs.value).not.toHaveProperty('version')
    const empty = await lookup(ctx, { package: 'empty' })
    expect(empty.text).toBe('empty 0.0.1: Node package in node_modules/empty\nNo entry file was found to read its exports from.')
    expect(empty.value).not.toHaveProperty('entry')
    expect((await lookup(ctx, { package: 'notypes' })).text).toContain('(declarations from @types/notypes)')
    expect((await lookup(ctx, { package: 'sub/feature' })).text).toContain('read from node_modules/sub/feature/index.js')
    expect((await lookup(ctx, { package: 'typings' })).text).toContain('- const typed: 1')
    expect((await lookup(ctx, { package: 'mod' })).text).toContain('- const viaModule = 1')
    expect((await lookup(ctx, { package: 'req' })).text).toContain('- exports.viaRequire')
    expect((await lookup(ctx, { package: 'nodecond' })).text).toContain('- const viaNode = 1')
    expect((await lookup(ctx, { package: 'condsub/s' })).text).toContain('- const viaSub = 1')
    expect((await lookup(ctx, { package: 'halftypes' })).text).toContain('- const half = 1')
    expect((await lookup(ctx, { package: 'bad', language: 'node' })).text).toContain('bad is not installed here')
    expect((await lookup(ctx, { package: 'arr', language: 'node' })).text).toContain('arr is not installed here')
  })

  it('reports when the re-export walk stops and passes over files that are too large', async () => {
    const root = await project({
      'node_modules/deep/package.json': '{"types":"a.d.ts"}',
      'node_modules/deep/a.d.ts': "export * from './b';\n",
      'node_modules/deep/b.d.ts': "export * from './c';\n",
      'node_modules/deep/c.d.ts': 'export declare const c: 1;\n',
      'node_modules/huge/package.json': '{"types":"a.d.ts"}',
      'node_modules/huge/a.d.ts': `export declare const a: 1;${' '.repeat(300)}`,
    })
    const ctx = await setup(root, { maxFiles: 2, maxFileBytes: 200 })
    expect((await lookup(ctx, { package: 'deep' })).text).toContain('Stopped following re-exports after 2 files; some exports may be missing.')
    expect((await lookup(ctx, { package: 'huge' })).text).toContain('No entry file was found')
  })

  it('finds Python packages in virtual environments, by distribution or module name', async () => {
    const root = await project({
      '.venv/lib/python3.12/site-packages/requests-2.32.3.dist-info/top_level.txt': 'requests\n',
      '.venv/lib/python3.12/site-packages/requests/__init__.py': 'from .api import get\n__all__ = ["get"]\n',
      '.venv/lib/python3.12/site-packages/requests/api.py': 'def get(url, params=None, **kwargs):\n    return request("get", url)\n',
      '.venv/lib/python3.12/site-packages/Pillow-10.0.0.dist-info/top_level.txt': 'PIL\n',
      '.venv/lib/python3.12/site-packages/PIL/__init__.pyi': 'class Image: ...\n',
      '.venv/lib/python3.12/site-packages/PIL/Image.py': 'def open(fp, mode="r"):\n    ...\n',
      '.venv/lib/python3.12/site-packages/onlymeta-1.0.dist-info/METADATA': '',
      'services/api/venv/Lib/site-packages/flask-3.0.0.dist-info/top_level.txt': '',
      'services/api/venv/Lib/site-packages/flask/__init__.py': 'def create_app(): ...\n',
      '.venv/lib/notpython/site-packages/x.py': '',
      '.venv/lib/python3.11/README.txt': '',
    })
    const ctx = await setup(root)
    const requests = await lookup(ctx, { package: 'requests', symbol: 'get' })
    expect(requests.text).toContain('requests 2.32.3: Python package in .venv/lib/python3.12/site-packages; read from .venv/lib/python3.12/site-packages/requests/__init__.py')
    expect(requests.text).toContain('It ships no .pyi stubs; the names come from its Python source.')
    expect(requests.text).toContain('```python\ndef get(url, params=None, **kwargs):\n    return request("get", url)\n```')
    const pillow = await lookup(ctx, { package: 'Pillow', language: 'python' })
    expect(pillow.text).toContain('Pillow 10.0.0 (module PIL): Python package in .venv/lib/python3.12/site-packages; read from .venv/lib/python3.12/site-packages/PIL/__init__.pyi\n1 exports:\n- class Image')
    expect((await lookup(ctx, { package: 'PIL.Image' })).text).toContain('- def open(fp, mode="r")')
    expect((await lookup(ctx, { package: 'onlymeta' })).text).toContain('onlymeta 1.0: Python package in .venv/lib/python3.12/site-packages\nNo entry file was found')
    expect((await lookup(ctx, { package: 'flask', path: 'services/api' })).text).toContain('flask 3.0.0: Python package in services/api/venv/Lib/site-packages')
    const missing = await lookup(ctx, { package: 'numpy', path: 'services/api' })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('numpy is not installed here: no node_modules/numpy from services/api up, and no virtual environment in services/api/.venv, services/api/venv, services/api/env, .venv, venv, env has it.')
  })

  it('reads from the session workspace and names unreadable folders as missing', async () => {
    const root = await project({ 'w/node_modules/@s/p/package.json': '{"version":"1.0.0"}', 'w/node_modules/@s/p/index.d.ts': 'export declare const p: 1;' })
    const ctx = await setup(root)
    const result = await lookup(ctx, { package: '@s/p/' }, agent('s1', join(root, 'w')))
    expect(result.text).toContain('@s/p 1.0.0: Node package in node_modules/@s/p')
    expect((await lookup(ctx, { package: '@s/q' }, agent('s1', join(root, 'w')))).text).toContain('no node_modules/@s/q from the workspace root up')
    expect((await lookup(ctx, { package: '@s/p' }, agent('s2', ''))).isError).toBe(true)
    vi.spyOn(ctx.fs, 'listDir').mockRejectedValue(new Error('denied'))
    expect((await lookup(ctx, { package: 'x', language: 'python' }, agent('s1', join(root, 'w')))).isError).toBe(true)
  })

  it('presents the call', () => {
    const registered: Array<{ presentCall?: (args: unknown) => unknown }> = []
    const tools = { register: (tool: never) => registered.push(tool) }
    const fake = { systemPrompt: { section: () => undefined, getSectionOrder: () => 0 }, tools }
    ApiLookup.apply(fake as never, {})
    expect(registered[0]?.presentCall?.({ package: 'zod', symbol: 'object' })).toEqual({ card: 'generic', title: 'api_lookup: zod object', kind: 'read' })
    expect(registered[0]?.presentCall?.({ package: 'zod' })).toEqual({ card: 'generic', title: 'api_lookup: zod', kind: 'read' })
  })
})
