/**
 * Coverage for the impact walk and its tool: locating the symbol under a cursor, the bounded
 * breadth-first traversal over a scripted graph, the rendering, and the registered tool driven
 * through the real seam with a stub provider.
 */

import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import Lsp, { LspProviderId } from '@eddym06/traceagent-lsp'
import type { LspDocumentSymbol, LspPosition, LspProvider, LspQueryResult, LspRange } from '@eddym06/traceagent-lsp'
import * as ToolLsp from '@eddym06/traceagent-tool-lsp'
import { collectImpact, enclosingSymbol, formatImpact, parseImpactArgs } from '@eddym06/traceagent-tool-lsp'
import type { ImpactGraph } from '@eddym06/traceagent-tool-lsp'

const pos = (line: number, character: number): LspPosition => ({ line, character })

const range = (line: number, character: number, endLine = line, endChar = character + 1): LspRange => ({
  start: pos(line, character),
  end: pos(endLine, endChar),
})

/** A named symbol: where its identifier sits, and the extent the walk locates positions within. */
function symbol(
  name: string,
  identifier: [number, number],
  extent: [[number, number], [number, number]],
  children: readonly LspDocumentSymbol[] = [],
  kind: LspDocumentSymbol['kind'] = 'function',
): LspDocumentSymbol {
  return {
    name,
    kind,
    range: { start: pos(...extent[0]), end: pos(...extent[1]) },
    selectionRange: range(identifier[0], identifier[1]),
    children,
  }
}

/** A key into the scripted reference table: one document and one cursor. */
const at = (file: string, line: number, character: number): string => `${file}\u0000${String(line)}:${String(character)}`

/** A reference site: the document that mentions a symbol, and where in it. */
interface Site {
  readonly file: string
  readonly range: LspRange
}

/** What the scripted graph answers, plus the queries it was asked. */
interface ScriptedGraph extends ImpactGraph {
  readonly asked: string[]
}

/**
 * Build a graph from lookup tables.
 * @param config.outlines - document path to its symbol tree; a missing entry throws.
 * @param config.references - `at(file, line, character)` to the sites that mention that symbol.
 * @param config.failReferences - cursor keys whose reference query fails.
 */
function scriptedGraph(config: {
  outlines: Record<string, LspDocumentSymbol[]>
  references: Record<string, Site[]>
  failReferences?: readonly string[]
}): ScriptedGraph {
  const asked: string[] = []
  return {
    asked,
    outline(filePath) {
      asked.push(`outline ${filePath}`)
      const tree = config.outlines[filePath]
      if (tree === undefined) throw new Error(`no outline scripted for ${filePath}`)
      return Promise.resolve(tree)
    },
    references(filePath, position) {
      const key = at(filePath, position.line, position.character)
      asked.push(`references ${key}`)
      if (config.failReferences?.includes(key) === true) throw new Error(`references refused at ${key}`)
      return Promise.resolve(config.references[key] ?? [])
    },
  }
}

describe('locating the symbol under a cursor', () => {
  it('returns the innermost symbol containing the position', () => {
    const tree = [
      symbol('Outer', [0, 6], [[0, 0], [20, 0]], [
        symbol('inner', [3, 4], [[3, 0], [3, 20]]),
      ], 'class'),
    ]
    // Inside `inner`, so the nested symbol wins over the container it sits in.
    expect(enclosingSymbol(tree, pos(3, 6))?.name).toBe('inner')
    // Inside `Outer` but outside `inner`.
    expect(enclosingSymbol(tree, pos(1, 0))?.name).toBe('Outer')
  })

  it('answers null when no symbol contains the position', () => {
    expect(enclosingSymbol([symbol('a', [5, 0], [[5, 0], [5, 10]])], pos(0, 0))).toBeNull()
    expect(enclosingSymbol([], pos(0, 0))).toBeNull()
  })

  it('treats the end of an extent as outside it', () => {
    // Half-open: a symbol ending at 5:10 does not own 5:10, so adjacent symbols cannot both claim it.
    expect(enclosingSymbol([symbol('a', [0, 0], [[0, 0], [5, 10]])], pos(5, 10))).toBeNull()
  })
})

describe('the impact walk', () => {
  const outlines = {
    'a.ts': [symbol('foo', [0, 0], [[0, 0], [0, 9]])],
    'b.ts': [symbol('bar', [3, 4], [[3, 0], [3, 20]])],
    'c.ts': [symbol('baz', [7, 1], [[7, 0], [7, 18]])],
  }

  it('walks transitively and orders by distance', async () => {
    const graph = scriptedGraph({
      outlines,
      references: {
        [at('a.ts', 0, 0)]: [{ file: 'b.ts', range: range(3, 5) }],
        [at('b.ts', 3, 4)]: [{ file: 'c.ts', range: range(7, 2) }],
      },
    })
    const result = await collectImpact(graph, 'a.ts', pos(0, 2), 100)

    expect(result.symbols.map(entry => [entry.name, entry.depth])).toEqual([['bar', 1], ['baz', 2]])
    expect(result.truncated).toBe(false)
    expect(result.unread).toEqual([])
    expect(result.symbols[0]?.file).toBe('b.ts')
    expect(result.symbols[0]?.reference).toEqual(range(3, 5))
  })

  it('queries references at the identifier, not at the raw cursor', async () => {
    // A cursor anywhere inside the body still asks about the declared symbol, which is what a
    // language server needs to resolve references at all.
    const graph = scriptedGraph({ outlines, references: {} })
    await collectImpact(graph, 'a.ts', pos(0, 7), 100)

    expect(graph.asked).toContain(`references ${at('a.ts', 0, 0)}`)
  })

  it('reports a symbol reached twice only once', async () => {
    const graph = scriptedGraph({
      outlines,
      references: {
        [at('a.ts', 0, 0)]: [
          { file: 'b.ts', range: range(3, 5) },
          { file: 'c.ts', range: range(7, 2) },
        ],
        [at('b.ts', 3, 4)]: [{ file: 'c.ts', range: range(7, 2) }],
      },
    })
    const result = await collectImpact(graph, 'a.ts', pos(0, 2), 100)

    expect(result.symbols.map(entry => entry.name)).toEqual(['bar', 'baz'])
  })

  it('terminates on a cycle back to the queried symbol', async () => {
    const graph = scriptedGraph({
      outlines,
      references: {
        [at('a.ts', 0, 0)]: [{ file: 'b.ts', range: range(3, 5) }],
        [at('b.ts', 3, 4)]: [{ file: 'a.ts', range: range(0, 1) }],
      },
    })
    const result = await collectImpact(graph, 'a.ts', pos(0, 2), 100)

    // `foo` is the queried symbol, so the edge back to it is not reported again.
    expect(result.symbols.map(entry => entry.name)).toEqual(['bar'])
  })

  it('reports truncation rather than a silently short answer', async () => {
    const graph = scriptedGraph({
      outlines,
      references: {
        [at('a.ts', 0, 0)]: [
          { file: 'b.ts', range: range(3, 5) },
          { file: 'c.ts', range: range(7, 2) },
        ],
      },
    })
    const result = await collectImpact(graph, 'a.ts', pos(0, 2), 1)

    expect(result.symbols).toHaveLength(1)
    expect(result.truncated).toBe(true)
  })

  it('records a refused reference query and keeps the rest of the walk', async () => {
    const graph = scriptedGraph({
      outlines,
      references: {
        [at('a.ts', 0, 0)]: [{ file: 'b.ts', range: range(3, 5) }],
        [at('b.ts', 3, 4)]: [{ file: 'c.ts', range: range(7, 2) }],
      },
      failReferences: [at('b.ts', 3, 4)],
    })
    const result = await collectImpact(graph, 'a.ts', pos(0, 2), 100)

    expect(result.symbols.map(entry => entry.name)).toEqual(['bar'])
    expect(result.unread).toEqual(['b.ts'])
  })

  it('records an unreadable outline once and does not duplicate it', async () => {
    const graph = scriptedGraph({
      outlines: { 'a.ts': outlines['a.ts'], 'c.ts': outlines['c.ts'] },
      references: {
        [at('a.ts', 0, 0)]: [
          { file: 'b.ts', range: range(3, 5) },
          { file: 'c.ts', range: range(7, 2) },
        ],
      },
    })
    const result = await collectImpact(graph, 'a.ts', pos(0, 2), 100)

    expect(result.symbols.map(entry => entry.name)).toEqual(['baz'])
    expect(result.unread).toEqual(['b.ts'])
  })

  it('still reports direct impact when the cursor sits in no named symbol', async () => {
    const graph = scriptedGraph({
      outlines: { 'a.ts': [], 'b.ts': outlines['b.ts'] },
      references: { [at('a.ts', 9, 0)]: [{ file: 'b.ts', range: range(3, 5) }] },
    })
    const result = await collectImpact(graph, 'a.ts', pos(9, 0), 100)

    expect(result.symbols.map(entry => entry.name)).toEqual(['bar'])
  })

  it('skips a reference that lands outside every symbol', async () => {
    // An import at the top of a file is impact, but it names no symbol to continue the walk from.
    const graph = scriptedGraph({
      outlines,
      references: { [at('a.ts', 0, 0)]: [{ file: 'b.ts', range: range(30, 0) }] },
    })
    const result = await collectImpact(graph, 'a.ts', pos(0, 2), 100)

    expect(result.symbols).toEqual([])
  })
})

describe('impact argument validation', () => {
  it('converts one-based coordinates to the zero-based seam position', () => {
    expect(parseImpactArgs({ file_path: 'a.ts', line: 4, character: 7 })).toEqual({
      filePath: 'a.ts',
      position: { line: 3, character: 6 },
    })
  })

  it('rejects an empty file and non-positive coordinates', () => {
    expect(() => parseImpactArgs({ file_path: '  ', line: 1, character: 1 })).toThrow(/file_path/)
    expect(() => parseImpactArgs({ file_path: 'a.ts', line: 0, character: 1 })).toThrow(/line/)
    expect(() => parseImpactArgs({ file_path: 'a.ts', line: 1, character: 0 })).toThrow(/character/)
  })
})

describe('impact rendering', () => {
  const entry = {
    path: 'src/a.ts',
    line: 10,
    character: 5,
    name: 'caller',
    kind: 'function',
    depth: 1,
    reference: 'src/b.ts:3:1',
  }

  it('renders one line per symbol carrying depth and the mentioning site', () => {
    expect(formatImpact([entry], false, [], 16_000))
      .toBe('src/a.ts:10:5 function caller (depth 1, referenced at src/b.ts:3:1)')
  })

  it('states an empty walk distinctly from a failed one', () => {
    expect(formatImpact([], false, [], 16_000)).toMatch(/reaches nothing else/)
  })

  it('announces truncation and unread documents', () => {
    expect(formatImpact([entry], true, [], 16_000)).toContain('partial')
    const unread = formatImpact([entry], false, ['src/c.ts'], 16_000)
    expect(unread).toContain('src/c.ts')
    expect(unread).toContain('incomplete')
  })

  it('keeps the cap and its notice inside the limit', () => {
    expect(formatImpact([entry], true, [], 40).length).toBeLessThanOrEqual(40)
  })
})

// --------------------------------------------------------------------------
// The registered tool, driven through the real seam with a stub provider.
// --------------------------------------------------------------------------
const workspaceRoot = resolve('/virtual/workspace')
const uri = (file: string): string => pathToFileURL(resolve(workspaceRoot, file)).href

/** A provider answering the two operations the walk composes, from these fixtures. */
function stubProvider(): LspProvider & { readonly seen: string[] } {
  const seen: string[] = []
  return {
    id: LspProviderId('impact-stub'),
    extensionToLanguage: { '.ts': 'typescript' },
    seen,
    query(request): Promise<LspQueryResult> {
      seen.push(`${request.operation} ${request.filePath}`)
      if (request.operation === 'getFileOutline') {
        const tree = {
          'a.ts': [symbol('foo', [0, 0], [[0, 0], [0, 9]])],
          'b.ts': [symbol('bar', [3, 4], [[3, 0], [3, 20]])],
        }[request.filePath]
        return Promise.resolve({ kind: 'symbols', symbols: tree ?? [] })
      }
      if (request.operation === 'findReferences') {
        const sites = request.filePath === 'a.ts' || request.filePath === uri('a.ts')
          ? [{ uri: uri('b.ts'), range: range(3, 5) }]
          : []
        return Promise.resolve({
          kind: 'locations',
          locations: sites,
          resolvedWorkspaceUri: pathToFileURL(workspaceRoot).href,
        })
      }
      return Promise.resolve({ kind: 'locations', locations: [], resolvedWorkspaceUri: pathToFileURL(workspaceRoot).href })
    },
  }
}

let seq = 0
const signal = new AbortController().signal

/** Execute the `impact` tool the way the loop does. */
function callImpact(ctx: Context, args: unknown, cwd: string | null = workspaceRoot) {
  return ctx.tools.execute({
    signal,
    callId: `i-${++seq}` as never,
    name: 'impact',
    arguments: args,
    ...cwd !== null ? { agent: { session: { header: { cwd } } } as never } : {},
  })
}

async function mount(): Promise<{ ctx: Context; provider: LspProvider & { readonly seen: string[] } }> {
  const ctx = new Context()
  const provider = stubProvider()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(Lsp)
  ;(ctx.lsp as Lsp).registerProvider(provider)
  await ctx.plugin(ToolLsp)
  return { ctx, provider }
}

describe('the impact tool', () => {
  it('registers the tool and mentions the walk in the prompt guidance', async () => {
    const { ctx } = await mount()
    expect(ctx.tools.get('impact')).toBeDefined()
    expect(ToolLsp.LSP_PROMPT_TEXT).toContain('impact')
  })

  it('walks through the seam and reports workspace-relative paths', async () => {
    const { ctx } = await mount()
    const result = await callImpact(ctx, { file_path: 'a.ts', line: 1, character: 3 })

    expect(result.isError).toBe(false)
    // The reference carries an absolute file URI; the tool reports the path a model can use.
    expect(result).toMatchObject({
      value: {
        symbols: [{
          path: 'b.ts',
          line: 4,
          character: 5,
          name: 'bar',
          kind: 'function',
          depth: 1,
          reference: 'b.ts:4:6',
        }],
        truncated: false,
        unread: [],
      },
    })
  })

  it('renders the walk as one line per reached symbol', async () => {
    const { ctx } = await mount()
    const result = await callImpact(ctx, { file_path: 'a.ts', line: 1, character: 3 })

    expect(result.content[0]).toEqual({
      type: 'text',
      text: 'b.ts:4:5 function bar (depth 1, referenced at b.ts:4:6)',
    })
  })

  it('fails with LSP_WORKSPACE_REQUIRED when the session has no cwd', async () => {
    const { ctx } = await mount()
    const result = await callImpact(ctx, { file_path: 'a.ts', line: 1, character: 1 }, null)

    expect(result.isError).toBe(true)
    expect(result.error?.info?.code).toBe('LSP_WORKSPACE_REQUIRED')
  })

  it('rejects a non-positive cursor without querying the provider', async () => {
    const { ctx, provider } = await mount()
    const result = await callImpact(ctx, { file_path: 'a.ts', line: 0, character: 1 })

    expect(result.isError).toBe(true)
    expect(provider.seen).toEqual([])
  })
})
