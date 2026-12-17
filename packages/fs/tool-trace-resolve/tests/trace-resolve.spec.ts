import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as TraceResolve from '../src/index.ts'
import {
  relativeDisplay,
  cleanPath, decodeVlq, excerpt, folderOf, inlineMap, isLibraryFrame, joinPath, lineMappings, originalPosition, parseFrames,
  parseSourceMap, pathCandidates, renderFrames, resolveFrames, sourceMapReference, validateTraceResolveArgs,
} from '../src/index.ts'
import type { SourceMap } from '../src/index.ts'

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1
  let out = ''
  do {
    let digit = rest & 31
    rest >>>= 5
    if (rest > 0) digit |= 32
    out += BASE64[digit] as string
  } while (rest > 0)
  return out
}

/** Encode absolute segments [genColumn, source, line, column, name?] per generated line. */
function encode(lines: number[][][]): string {
  let source = 0
  let line = 0
  let column = 0
  let name = 0
  return lines.map((segments) => {
    let generated = 0
    return segments.map((segment) => {
      const parts = [vlq((segment[0] as number) - generated)]
      generated = segment[0] as number
      if (segment.length >= 4) {
        parts.push(vlq((segment[1] as number) - source), vlq((segment[2] as number) - line), vlq((segment[3] as number) - column))
        source = segment[1] as number
        line = segment[2] as number
        column = segment[3] as number
      }
      if (segment.length === 5) {
        parts.push(vlq((segment[4] as number) - name))
        name = segment[4] as number
      }
      return parts.join('')
    }).join(',')
  }).join(';')
}

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-trace-resolve-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

async function setup(root: string, config: TraceResolve.Config = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(TraceResolve, config)
  return ctx
}

let counter = 0
async function resolve(ctx: Context, args: unknown, who?: unknown): Promise<ToolExecutionResult & { text: string }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`trace-${String(++counter)}`), name: 'trace_resolve', arguments: args, signal: new AbortController().signal,
    ...who === undefined ? {} : { agent: who as never },
  })
  return { ...result, text: result.content.map(block => (block.type === 'text' ? block.text : '')).join('') }
}

const SOURCE = ['export function run(input: string) {', '  const value = parse(input)', '  if (!value) {', '    throw new Error(\'empty\')', '  }', '  return value', '}'].join('\n')
const MAP: SourceMap = {
  sources: ['../src/app.ts'],
  names: ['Error'],
  mappings: encode([[[0, 0, 0, 0]], [[0, 0, 1, 2], [10, 0, 3, 4, 0]]]),
}

describe('parseFrames', () => {
  it('reads Node, browser, Python, and test-runner frames', () => {
    const frames = parseFrames([
      'Error: empty',
      '    at run (/work/dist/app.js:2:11)',
      '    at async Server.handle (file:///C:/work/dist/server.js:9:3)',
      '    at /work/dist/boot.js:4:1',
      '    at new Thing (src/thing.ts:7)',
      '    at Array.map (<anonymous>)',
      '    at <anonymous> (src/anon.ts:1:1)',
      'click@http://localhost:5173/assets/index.js?v=3:10:20',
      '@webpack:///src/widget.tsx:5:6',
      '  File "/srv/app/main.py", line 12, in handler',
      '  File "<frozen runpy>", line 88',
      ' ❯ src/app.test.ts:30:7',
      '      ^^^^^',
    ].join('\n'))
    expect(frames).toEqual([
      { raw: 'at run (/work/dist/app.js:2:11)', fn: 'run', file: '/work/dist/app.js', line: 2, column: 11 },
      { raw: 'at async Server.handle (file:///C:/work/dist/server.js:9:3)', fn: 'Server.handle', file: 'C:/work/dist/server.js', line: 9, column: 3 },
      { raw: 'at /work/dist/boot.js:4:1', file: '/work/dist/boot.js', line: 4, column: 1 },
      { raw: 'at new Thing (src/thing.ts:7)', fn: 'new Thing', file: 'src/thing.ts', line: 7 },
      { raw: 'at <anonymous> (src/anon.ts:1:1)', file: 'src/anon.ts', line: 1, column: 1 },
      { raw: 'click@http://localhost:5173/assets/index.js?v=3:10:20', fn: 'click', file: 'assets/index.js', line: 10, column: 20 },
      { raw: '@webpack:///src/widget.tsx:5:6', file: 'src/widget.tsx', line: 5, column: 6 },
      { raw: 'File "/srv/app/main.py", line 12, in handler', fn: 'handler', file: '/srv/app/main.py', line: 12 },
      { raw: 'File "<frozen runpy>", line 88', file: '<frozen runpy>', line: 88 },
      { raw: '❯ src/app.test.ts:30:7', file: 'src/app.test.ts', line: 30, column: 7 },
    ])
  })

  it('cleans the wrappers a trace puts around a path', () => {
    expect(cleanPath('file:///home/a%20b/x.js')).toBe('/home/a b/x.js')
    expect(cleanPath('webpack://my-app/./src/a.ts')).toBe('./src/a.ts')
    expect(cleanPath('vite:///src/a.ts')).toBe('src/a.ts')
    expect(cleanPath('https://cdn.example.com/static/js/main.js#top')).toBe('static/js/main.js')
    expect(cleanPath('C:\\work\\a.ts')).toBe('C:/work/a.ts')
  })

  it('tells dependency and runtime frames from project frames', () => {
    expect(isLibraryFrame('/w/node_modules/express/lib/router.js')).toBe(true)
    expect(isLibraryFrame('node:internal/process/task_queues')).toBe(true)
    expect(isLibraryFrame('internal/modules/cjs/loader.js')).toBe(true)
    expect(isLibraryFrame('<frozen runpy>')).toBe(true)
    expect(isLibraryFrame('/usr/lib/python3.12/site-packages/flask/app.py')).toBe(true)
    expect(isLibraryFrame('/usr/lib/python3.12/runpy.py')).toBe(true)
    expect(isLibraryFrame('src/app.ts')).toBe(false)
  })
})

describe('source maps', () => {
  it('decodes VLQ numbers and refuses other characters', () => {
    expect(decodeVlq('AAgBC')).toEqual([0, 0, 16, 1])
    expect(decodeVlq('D')).toEqual([-1])
    expect(() => decodeVlq('A!')).toThrow('invalid character ! in source map mappings')
  })

  it('decodes one generated line, carrying the running fields across lines', () => {
    const mappings = encode([[[0, 0, 0, 0], [4]], [], [[8, 1, 5, 2, 3], [2, 1, 6, 0]]])
    expect(lineMappings(mappings, 0)).toEqual([{ column: 0, source: 0, line: 0, sourceColumn: 0 }, { column: 4 }])
    expect(lineMappings(mappings, 1)).toEqual([])
    expect(lineMappings(mappings, 2)).toEqual([
      { column: 2, source: 1, line: 6, sourceColumn: 0 }, { column: 8, source: 1, line: 5, sourceColumn: 2, name: 3 },
    ])
    expect(lineMappings(mappings, 9)).toEqual([])
    expect(lineMappings('A,,A', 0)).toEqual([{ column: 0 }, { column: 0 }])
    expect(lineMappings('g', 0)).toEqual([{ column: 0 }])
  })

  it('maps a generated position to its source, name, and text', () => {
    const map: SourceMap = { ...MAP, sourceRoot: 'root', sourcesContent: [SOURCE] }
    expect(originalPosition(map, 2, 11)).toEqual({ source: 'root/../src/app.ts', line: 4, column: 5, name: 'Error', content: SOURCE })
    expect(originalPosition(map, 2, 5)).toEqual({ source: 'root/../src/app.ts', line: 2, column: 3, content: SOURCE })
    expect(originalPosition({ ...MAP, sourceRoot: '' }, 2, undefined)).toEqual({ source: '../src/app.ts', line: 2, column: 3 })
    expect(originalPosition({ mappings: encode([[[5, 0, 0, 0]]]), sources: ['/abs/a.ts'] }, 1, 1)?.source).toBe('/abs/a.ts')
    expect(originalPosition({ mappings: encode([[[0, 0, 0, 0]]]), sources: ['webpack://x/a.ts'], sourceRoot: 'r/' }, 1, 1)?.source).toBe('webpack://x/a.ts')
    expect(originalPosition({ mappings: encode([[[0, 0, 0, 0, 2]]]), sources: ['a.ts'], names: [] }, 1, 1)).toEqual({ source: 'a.ts', line: 1, column: 1 })
  })

  it('has no position where the map has no source', () => {
    expect(originalPosition({ mappings: 'A' }, 1, 1)).toBeUndefined()
    expect(originalPosition({ mappings: encode([[[0, 0, 0, 0]]]), sources: [null] }, 1, 1)).toBeUndefined()
    expect(originalPosition({ mappings: encode([[[0, 1, 0, 0]]]), sources: ['a.ts'] }, 1, 1)).toBeUndefined()
    expect(originalPosition({}, 1, 1)).toBeUndefined()
  })

  it('reads index maps by section', () => {
    const inner: SourceMap = { sources: ['b.ts'], mappings: encode([[[0, 0, 0, 0], [6, 0, 0, 9]]]) }
    const index: SourceMap = { sections: [{ offset: { line: 0, column: 0 }, map: MAP }, { offset: { line: 4, column: 10 }, map: inner }] }
    expect(originalPosition(index, 5, 17)).toEqual({ source: 'b.ts', line: 1, column: 10 })
    expect(originalPosition(index, 5, 3)).toBeUndefined()
    expect(originalPosition(index, 2, 11)?.source).toBe('../src/app.ts')
    expect(originalPosition(index, 5, undefined)?.source).toBe('b.ts')
    expect(originalPosition({ sections: [{ offset: { line: 3, column: 0 }, map: MAP }] }, 1, 1)).toBeUndefined()
  })

  it('finds the map a generated file names and reads inline ones', () => {
    expect(sourceMapReference('a()\n//# sourceMappingURL=one.js.map\n//# sourceMappingURL=two.js.map\n')).toBe('two.js.map')
    expect(sourceMapReference('a{}\n/*# sourceMappingURL=style.css.map */')).toBe('style.css.map')
    expect(sourceMapReference('a()')).toBeUndefined()
    const json = JSON.stringify(MAP)
    expect(inlineMap(`data:application/json;charset=utf-8;base64,${Buffer.from(json).toString('base64')}`)).toBe(json)
    expect(inlineMap(`data:application/json,${encodeURIComponent(json)}`)).toBe(json)
    expect(inlineMap('app.js.map')).toBeUndefined()
  })

  it('parses only text that is a source map', () => {
    expect(parseSourceMap(JSON.stringify(MAP))).toEqual(MAP)
    expect(parseSourceMap(`)]}'\n${JSON.stringify(MAP)}`)).toEqual(MAP)
    expect(parseSourceMap(JSON.stringify({ sections: [] }))).toEqual({ sections: [] })
    expect(parseSourceMap('{"version":3}')).toBeUndefined()
    expect(parseSourceMap('null')).toBeUndefined()
    expect(parseSourceMap('{nope')).toBeUndefined()
  })
})

describe('paths and excerpts', () => {
  it('joins and splits paths', () => {
    expect(joinPath('dist/js', '../src/./a.ts')).toBe('dist/src/a.ts')
    expect(joinPath('dist', '/abs/a.ts')).toBe('/abs/a.ts')
    expect(joinPath('x', 'C:/w/a.ts')).toBe('C:/w/a.ts')
    expect(joinPath('', '../../a.ts')).toBe('../../a.ts')
    expect(joinPath('/r', '../../a.ts')).toBe('/a.ts')
    expect(folderOf('dist/app.js')).toBe('dist')
    expect(folderOf('app.js')).toBe('')
  })

  it('tries shorter and shorter tails of a foreign path', () => {
    expect(pathCandidates('/home/runner/work/app/src/a.ts', 3)).toEqual([
      '/home/runner/work/app/src/a.ts', 'home/runner/work/app/src/a.ts', 'runner/work/app/src/a.ts', 'work/app/src/a.ts', 'app/src/a.ts',
    ])
    expect(pathCandidates('C:/w/src/a.ts', 9)).toEqual(['C:/w/src/a.ts', 'w/src/a.ts', 'src/a.ts', 'a.ts'])
    expect(pathCandidates('src/a.ts', 9)).toEqual(['src/a.ts', 'a.ts'])
  })

  it('numbers the lines around a line and marks it', () => {
    expect(excerpt(SOURCE, 4, 1, 200)).toEqual(['  3 |   if (!value) {', '> 4 |     throw new Error(\'empty\')', '  5 |   }'])
    expect(excerpt('x'.repeat(30), 1, 2, 20)).toEqual([`> 1 | ${'x'.repeat(20)} …`])
    expect(excerpt('a\n\nb', 2, 0, 20)).toEqual(['> 2 |'])
    expect(excerpt(SOURCE, 99, 1, 200)).toEqual([])
    expect(excerpt(SOURCE, 0, 1, 200)).toEqual([])
  })

  it('checks the arguments', () => {
    expect(() =>{  validateTraceResolveArgs({ trace: ' ' }, 20) }).toThrow('trace must be the stack trace text')
    expect(() =>{  validateTraceResolveArgs({ trace: 'x', context: 21 }, 20) }).toThrow('context must be a whole number from 0 to 20')
    expect(() =>{  validateTraceResolveArgs({ trace: 'x', context: 1.5 }, 20) }).toThrow('context must be')
    expect(() =>{  validateTraceResolveArgs({ trace: 'x', context: -1 }, 20) }).toThrow('context must be')
    expect(() =>{  validateTraceResolveArgs({ trace: 'x', all: 'yes' as never }, 20) }).toThrow('all must be true or false')
    expect(() =>{  validateTraceResolveArgs({ trace: 'x', context: 0, all: true }, 20) }).not.toThrow()
  })
})

describe('resolveFrames and renderFrames', () => {
  const display = (path: string): string => path
  it('notes a source map it cannot use, an unmapped position, and an inline map without sources', async () => {
    const files = {
      'dist/a.js': 'a()\n//# sourceMappingURL=a.js.map',
      'dist/a.js.map': '{broken',
      'dist/b.js': 'b()\n//# sourceMappingURL=gone.map',
      'dist/c.js': `c()\n//# sourceMappingURL=data:application/json;base64,${Buffer.from('{}').toString('base64')}`,
      'dist/d.js': 'd()',
      'dist/d.js.map': JSON.stringify({ sources: ['d.ts'], mappings: '' }),
    } as Record<string, string>
    const resolved = await resolveFrames(
      parseFrames('at (dist/a.js:1:1)\nat (dist/b.js:1:1)\nat (dist/c.js:1:1)\nat (dist/d.js:1:1)\nat (dist/a.js:1:1)'),
      { read: async path => files[path], display },
      4,
    )
    expect(resolved.map(item => item.note)).toEqual([
      'its source map dist/a.js.map could not be read', 'its source map dist/gone.map is missing',
      'its source map (inline) could not be read', 'its source map has no source for this position',
      'its source map dist/a.js.map could not be read',
    ])
  })

  it('folds repeated frames, counts hidden ones, and stops at the most frames', () => {
    const frame = (file: string, raw = file) => ({ frame: { raw, file, line: 1 }, found: file, text: 'x' })
    const rendered = renderFrames(
      [frame('a.ts'), frame('a.ts'), frame('node_modules/x/i.js'), frame('b.ts'), frame('c.ts')],
      { display },
      { context: 0, maxLineChars: 50, maxFrames: 2, all: false },
    )
    expect(rendered.text).toBe([
      '5 frames; 1 in node_modules or runtime internals hidden (pass all: true to show them).', '',
      '1. a.ts:1 (repeated 2 times)', '> 1 | x', '', '2. b.ts:1', '> 1 | x', '', '… 1 more frames not shown.',
    ].join('\n'))
    expect(rendered.shown).toBe(3)
    expect(renderFrames([], { display }, { context: 0, maxLineChars: 50, maxFrames: 2, all: false }).text).toBe('0 frames.')
    expect(renderFrames([{ ...frame('d.js'), note: 'its source map d.js.map is missing' }], { display }, { context: 0, maxLineChars: 50, maxFrames: 2, all: false }).text)
      .toBe('1 frame.\n\n1. d.js:1 (its source map d.js.map is missing)\n> 1 | x')
  })
})

describe('relativeDisplay', () => {
  it('strips any spelling of the root, without case on Windows drives', () => {
    const display = relativeDisplay(['C:\\Users\\runneradmin\\Temp\\w', 'C:/Users/RUNNER~1/Temp/w/', '.', '/srv/w'])
    expect(display('C:/Users/RUNNER~1/Temp/w/src/app.ts')).toBe('src/app.ts')
    expect(display('c:/users/RunnerAdmin/temp/w/src/app.ts')).toBe('src/app.ts')
    expect(display('/srv/w/lib/a.js')).toBe('lib/a.js')
    expect(display('/SRV/w/lib/a.js')).toBe('/SRV/w/lib/a.js')
    expect(display('C:/Users/RUNNER~1/Temp/other/a.ts')).toBe('C:/Users/RUNNER~1/Temp/other/a.ts')
    expect(display('./src/app.ts')).toBe('./src/app.ts')
  })
})

describe('trace_resolve tool', () => {
  it('registers its guidance and maps a built frame back to the source', async () => {
    const root = await project({
      'src/app.ts': SOURCE,
      'dist/app.js': 'function run(n){\nconst v=parse(n);if(!v)throw new Error("empty");return v}\n//# sourceMappingURL=app.js.map',
      'dist/app.js.map': JSON.stringify(MAP),
      'node_modules/lib/index.js': 'module.exports = 1',
    })
    const ctx = await setup(root)
    expect((await ctx.systemPrompt.assemble()).sections.find(section => section.name === 'tool:trace_resolve')?.text).toContain('## trace_resolve')
    const trace = `Error: empty\n    at run (${root}/dist/app.js:2:11)\n    at call (${root}/node_modules/lib/index.js:1:1)`
    const result = await resolve(ctx, { trace, context: 1 })
    expect(result.text).toBe([
      '2 frames; 1 in node_modules or runtime internals hidden (pass all: true to show them).', '',
      '1. src/app.ts:4:5 in run (mapped from dist/app.js:2:11)',
      '  3 |   if (!value) {', '> 4 |     throw new Error(\'empty\')', '  5 |   }',
    ].join('\n'))
    expect(result.value).toMatchObject({ frames: 2, shown: 1, mapped: 1 })
    const all = await resolve(ctx, { trace, context: 0, all: true })
    expect(all.text).toContain('2. node_modules/lib/index.js:1:1 in call\n> 1 | module.exports = 1')
  })

  it('finds a path from another machine, shows a file with no map, and says what it could not find', async () => {
    const root = await project({ 'src/util.ts': 'a\nb\nc', 'big.js': 'x'.repeat(50) })
    const ctx = await setup(root, { maxFileBytes: 20, maxPathTrim: 6 })
    const result = await resolve(ctx, {
      trace: 'at f (/home/runner/work/app/src/util.ts:2:1)\nat g (/elsewhere/missing.ts:1:1)\nat (bad\u0000name.ts:1:1)\nat h (src/util.ts:9:1)\nat (big.js:1:1)',
      context: 0,
    })
    expect(result.text).toBe([
      '5 frames.', '',
      '1. src/util.ts:2:1 in f', '> 2 | b', '',
      '2. /elsewhere/missing.ts:1:1 in g: not found in this workspace.', '',
      '3. bad\u0000name.ts:1:1: not found in this workspace.', '',
      '4. src/util.ts:9:1 in h', '   (the file has fewer than 9 lines; it may have changed since the trace)', '',
      '5. big.js:1:1: not found in this workspace.',
    ].join('\n'))
  })

  it('uses the source text a map carries when the source is not in the workspace', async () => {
    const inline = Buffer.from(JSON.stringify({ ...MAP, sourcesContent: [SOURCE] })).toString('base64')
    const bare = Buffer.from(JSON.stringify(MAP)).toString('base64')
    const root = await project({
      'out/a.js': `x\n//# sourceMappingURL=data:application/json;base64,${inline}`,
      'out/b.js': `x\n//# sourceMappingURL=data:application/json;base64,${bare}`,
      'node_modules/dep/c.js': 'c',
      'top.js': `x\n//# sourceMappingURL=data:application/json;base64,${bare}`,
    })
    const ctx = await setup(root)
    const result = await resolve(ctx, { trace: 'at (out/a.js:2:11)\nat (out/b.js:2:11)\nat (node_modules/dep/c.js:1:1)\nat (top.js:2:11)', context: 0 })
    expect(result.text).toBe([
      '4 frames; 1 in node_modules or runtime internals hidden (pass all: true to show them).', '',
      '1. src/app.ts:4:5 (mapped from out/a.js:2:11)', '> 4 |     throw new Error(\'empty\')', '',
      '2. src/app.ts:4:5 (mapped from out/b.js:2:11)', '   (the source is neither in the workspace nor in the source map)', '',
      '3. ../src/app.ts:4:5 (mapped from top.js:2:11)', '   (the source is neither in the workspace nor in the source map)',
    ].join('\n'))
  })

  it('shows dependency frames when no frame is in the project, from the session folder', async () => {
    const root = await project({ 'pkg/node_modules/dep/i.js': 'one\ntwo' })
    const ctx = await setup(root)
    const who = { id: 's1', session: { id: 's1', header: { cwd: join(root, 'pkg') } } }
    const result = await resolve(ctx, { trace: 'at (node_modules/dep/i.js:2:1)' }, who)
    expect(result.text).toBe('1 frame; none in your own code, so all are shown.\n\n1. node_modules/dep/i.js:2:1\n  1 | one\n> 2 | two')
  })

  it('refuses a text with no frames and presents its first frame', async () => {
    const root = await project({})
    const ctx = await setup(root)
    const refused = await resolve(ctx, { trace: 'Error: boom' })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('No stack frames found')
    const registered: Array<{ presentCall?: (args: unknown) => unknown }> = []
    const tools = { register: (tool: never) => registered.push(tool) }
    const fake = { systemPrompt: { section: () => undefined, getSectionOrder: () => 0 }, tools }
    TraceResolve.apply(fake as never, {})
    expect(registered[0]?.presentCall?.({ trace: 'at (src/a.ts:3:1)' })).toEqual({ card: 'generic', title: 'trace_resolve: src/a.ts:3', kind: 'read' })
    expect(registered[0]?.presentCall?.({ trace: 'Error: boom' })).toEqual({ card: 'generic', title: 'trace_resolve', kind: 'read' })
  })
})
