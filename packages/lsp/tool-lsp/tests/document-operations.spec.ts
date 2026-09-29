/**
 * Pure-function coverage for the two document operations: the outline/diagnostics formatters, the
 * symbol flattener, and the provider-side normalizers that turn protocol payloads into the seam's
 * closed result arms.
 */

import { describe, expect, it } from 'vitest'
import {
  flattenSymbols,
  formatDiagnostics,
  formatSymbols,
  parseLspArgs,
} from '@eddym06/traceagent-tool-lsp'
import {
  normalizeDiagnostics,
  normalizeDocumentSymbols,
  requestMethod,
  supportsOperation,
} from '@eddym06/traceagent-lsp-stdio/src/translate.ts'
import type { LspDocumentSymbol } from '@eddym06/traceagent-lsp'

const range = (line: number, character: number) => ({
  start: { line, character },
  end: { line, character: character + 1 },
})

describe('document-operation request mapping', () => {
  it('maps each new operation to its protocol method', () => {
    expect(requestMethod('getDiagnostics')).toBe('textDocument/diagnostic')
    expect(requestMethod('getFileOutline')).toBe('textDocument/documentSymbol')
  })

  it('reads the matching server capability for each new operation', () => {
    expect(supportsOperation({ diagnosticProvider: true }, 'getDiagnostics')).toBe(true)
    expect(supportsOperation({}, 'getDiagnostics')).toBe(false)
    expect(supportsOperation({ documentSymbolProvider: { hierarchical: true } }, 'getFileOutline')).toBe(true)
    expect(supportsOperation({ documentSymbolProvider: false }, 'getFileOutline')).toBe(false)
  })
})

describe('diagnostic normalization', () => {
  it('reads a full report and names each severity', () => {
    const diagnostics = normalizeDiagnostics({
      kind: 'full',
      items: [
        { range: range(0, 1), severity: 1, message: 'broken', source: 'ts', code: 2304 },
        { range: range(1, 0), severity: 2, message: 'suspicious' },
        { range: range(2, 0), severity: 3, message: 'note' },
        { range: range(3, 0), severity: 4, message: 'aside', code: 'X1' },
      ],
    })
    expect(diagnostics.map(entry => entry.severity)).toEqual(['error', 'warning', 'information', 'hint'])
    expect(diagnostics[0]).toMatchObject({ message: 'broken', source: 'ts', code: '2304' })
    // An absent severity is the loud choice rather than a silent downgrade.
    expect(normalizeDiagnostics({ items: [{ range: range(0, 0), message: 'x' }] })[0]?.severity).toBe('error')
  })

  it('reports an unchanged report as an empty list and accepts a bare array', () => {
    expect(normalizeDiagnostics({ kind: 'unchanged' })).toEqual([])
    expect(normalizeDiagnostics([{ range: range(0, 0), message: 'x', severity: 2 }])).toHaveLength(1)
  })

  it('rejects a payload that is neither a report nor an array, and one without a message', () => {
    expect(() => normalizeDiagnostics(42)).toThrow(/neither a report nor a diagnostic array/)
    expect(() => normalizeDiagnostics({ items: [{ range: range(0, 0) }] }))
      .toThrow(/diagnostic without a message/)
    expect(() => normalizeDiagnostics({ items: [{ message: 'no range' }] }))
      .toThrow(/without a range/)
  })
})

describe('document symbol normalization', () => {
  it('reads the hierarchical form and preserves the nesting', () => {
    const symbols = normalizeDocumentSymbols([{
      name: 'outer',
      kind: 12,
      range: range(0, 0),
      selectionRange: range(0, 9),
      detail: '(): void',
      children: [{ name: 'inner', kind: 13, range: range(1, 2), selectionRange: range(1, 6) }],
    }])
    expect(symbols[0]).toMatchObject({ name: 'outer', kind: 'function', detail: '(): void' })
    expect(symbols[0]?.children[0]).toMatchObject({ name: 'inner', kind: 'variable' })
  })

  it('reads the flat SymbolInformation form as leaves and defaults unknowns', () => {
    const symbols = normalizeDocumentSymbols([{
      name: 'flat',
      kind: 999,
      location: { uri: 'file:///a.ts', range: range(3, 1) },
    }])
    expect(symbols[0]).toMatchObject({ name: 'flat', kind: 'other', children: [] })
    // The flat form carries no selectionRange, so the symbol's own range stands in.
    expect(symbols[0]?.selectionRange).toEqual(range(3, 1))
  })

  it('rejects a non-array payload and a symbol without a name', () => {
    expect(() => normalizeDocumentSymbols({})).toThrow(/not an array of symbols/)
    expect(() => normalizeDocumentSymbols([{ kind: 12, range: range(0, 0) }]))
      .toThrow(/symbol without a name/)
  })
})

describe('outline flattening and rendering', () => {
  const tree: LspDocumentSymbol[] = [{
    name: 'outer',
    kind: 'function',
    range: range(0, 0),
    selectionRange: range(0, 9),
    detail: '(): void',
    children: [{ name: 'inner', kind: 'variable', range: range(1, 2), selectionRange: range(1, 6), children: [] }],
  }]

  it('tags each entry with its depth and one-based position', () => {
    expect(flattenSymbols(tree)).toEqual([
      { name: 'outer', kind: 'function', line: 1, character: 10, depth: 0, detail: '(): void' },
      { name: 'inner', kind: 'variable', line: 2, character: 7, depth: 1 },
    ])
  })

  it('renders the indentation, the detail, and an omission marker', () => {
    expect(formatSymbols(flattenSymbols(tree), 200, 16_000))
      .toBe('function outer (1:10) — (): void\n  variable inner (2:7)')
    expect(formatSymbols([], 200, 16_000)).toBe('No symbols.')
    expect(formatSymbols(flattenSymbols(tree), 1, 16_000)).toContain('… 1 more symbol omitted (limit 1).')
    // With a budget smaller than the notice itself, the notice is what survives, sliced to fit.
    expect(formatSymbols(flattenSymbols(tree), 1, 24)).toContain('truncated')
  })

  it('renders diagnostics with their origin and an empty-state line', () => {
    expect(formatDiagnostics([], 16_000)).toBe('No diagnostics.')
    expect(formatDiagnostics([
      { range: range(0, 4), severity: 'error', message: 'broken', source: 'ts', code: '2304' },
      { range: range(1, 0), severity: 'warning', message: 'hmm' },
    ], 16_000)).toBe('1:5 error broken [ts(2304)]\n2:1 warning hmm')
    expect(formatDiagnostics(
      [{ range: range(0, 0), severity: 'error', message: 'x'.repeat(50) }],
      24,
    )).toContain('truncated')
  })
})

describe('document-operation arguments', () => {
  it('accepts a document query with no cursor and rejects an unknown operation', () => {
    expect(parseLspArgs({ operation: 'getFileOutline', file_path: 'a.ts' }))
      .toEqual({ operation: 'getFileOutline', filePath: 'a.ts' })
    expect(() => parseLspArgs({ operation: 'rename', file_path: 'a.ts' }))
      .toThrow(/operation must be one of/)
    expect(() => parseLspArgs({ operation: 'getDiagnostics', file_path: '' }))
      .toThrow(/file_path/)
  })
})
