import { describe, expect, it } from 'vitest'
import {
  diagnosticsOnLine,
  negotiatePositionEncoding,
  normalizeCodeActions,
  normalizeHover,
  normalizeLocations,
  normalizeWorkspaceEdit,
  normalizeWorkspaceSymbols,
  requestMethod,
  supportsCodeActionResolve,
  supportsOperation,
  supportsTransientOpen,
} from '@eddym06/traceagent-lsp-stdio'
import type { WireServerCapabilities } from '@eddym06/traceagent-lsp-stdio/src/protocol.ts'

const RANGE = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } }

describe('requestMethod', () => {
  it('maps each operation to its textDocument request', () => {
    expect(requestMethod('goToDefinition')).toBe('textDocument/definition')
    expect(requestMethod('findReferences')).toBe('textDocument/references')
    expect(requestMethod('goToImplementation')).toBe('textDocument/implementation')
    expect(requestMethod('hover')).toBe('textDocument/hover')
    expect(requestMethod('findWorkspaceSymbols')).toBe('workspace/symbol')
    expect(requestMethod('rename')).toBe('textDocument/rename')
    expect(requestMethod('getCodeActions')).toBe('textDocument/codeAction')
  })

  it('reads the workspace symbol and rename capabilities', () => {
    const caps: WireServerCapabilities = { workspaceSymbolProvider: true, renameProvider: { prepareProvider: true } }
    expect(supportsOperation(caps, 'findWorkspaceSymbols')).toBe(true)
    expect(supportsOperation(caps, 'rename')).toBe(true)
    expect(supportsOperation({}, 'rename')).toBe(false)
  })
})

describe('normalizeWorkspaceSymbols', () => {
  it('reads both the flat and the lazy-range forms, keeping a container name', () => {
    expect(normalizeWorkspaceSymbols([
      { name: 'Foo', kind: 5, location: { uri: 'file:///a.ts', range: RANGE }, containerName: 'mod' },
      { name: 'bar', kind: 12, location: { uri: 'file:///b.ts' }, containerName: '' },
    ])).toEqual([
      { name: 'Foo', kind: 'class', uri: 'file:///a.ts', range: RANGE, containerName: 'mod' },
      { name: 'bar', kind: 'function', uri: 'file:///b.ts' },
    ])
  })

  it('reads null as no match', () => {
    expect(normalizeWorkspaceSymbols(null)).toEqual([])
  })

  it('rejects a payload that is not a symbol list or a record without a name or document', () => {
    expect(() => normalizeWorkspaceSymbols({})).toThrow(/not an array of symbols/)
    expect(() => normalizeWorkspaceSymbols([{ kind: 5, location: { uri: 'file:///a.ts' } }])).toThrow(/without a name/)
    expect(() => normalizeWorkspaceSymbols([null])).toThrow(/without a name/)
    expect(() => normalizeWorkspaceSymbols([{ name: 'x', kind: 5 }])).toThrow(/without a document/)
  })
})

describe('normalizeWorkspaceEdit', () => {
  const edit = { range: RANGE, newText: 'renamed' }

  it('reads the changes map', () => {
    expect(normalizeWorkspaceEdit({ changes: { 'file:///a.ts': [edit], 'file:///b.ts': [edit, edit] } })).toEqual([
      { uri: 'file:///a.ts', edits: [edit] },
      { uri: 'file:///b.ts', edits: [edit, edit] },
    ])
  })

  it('reads documentChanges and merges edits for one document in server order', () => {
    const second = { range: { start: { line: 4, character: 0 }, end: { line: 4, character: 1 } }, newText: 'z' }
    expect(normalizeWorkspaceEdit({
      documentChanges: [
        { textDocument: { uri: 'file:///a.ts', version: 1 }, edits: [edit] },
        { textDocument: { uri: 'file:///a.ts', version: null }, edits: [second] },
      ],
      changes: { 'file:///ignored.ts': [edit] },
    })).toEqual([{ uri: 'file:///a.ts', edits: [edit, second] }])
  })

  it('reads null or an edit with no changes as nothing to rename', () => {
    expect(normalizeWorkspaceEdit(null)).toEqual([])
    expect(normalizeWorkspaceEdit({})).toEqual([])
  })

  it('rejects edits this host cannot apply exactly', () => {
    expect(() => normalizeWorkspaceEdit('x')).toThrow(/not a workspace edit/)
    expect(() => normalizeWorkspaceEdit([])).toThrow(/not a workspace edit/)
    expect(() => normalizeWorkspaceEdit({ documentChanges: {} })).toThrow(/documentChanges that is not an array/)
    expect(() => normalizeWorkspaceEdit({ documentChanges: [{ kind: 'rename', oldUri: 'file:///a', newUri: 'file:///b' }] })).toThrow(/create, move, or delete/)
    expect(() => normalizeWorkspaceEdit({ documentChanges: [null] })).toThrow(/without a document/)
    expect(() => normalizeWorkspaceEdit({ documentChanges: [{ textDocument: { uri: 'file:///a.ts' } }] })).toThrow(/without an edit list/)
    expect(() => normalizeWorkspaceEdit({ changes: null })).toThrow(/not a map of documents/)
    expect(() => normalizeWorkspaceEdit({ changes: { '': [edit] } })).toThrow(/without a document/)
    expect(() => normalizeWorkspaceEdit({ changes: { 'file:///a.ts': [{ range: RANGE }] } })).toThrow(/without a range or replacement/)
    expect(() => normalizeWorkspaceEdit({ changes: { 'file:///a.ts': [null] } })).toThrow(/without a range or replacement/)
  })
})

describe('supportsOperation', () => {
  it('reads the provider slot for each operation (boolean and options forms)', () => {
    const caps: WireServerCapabilities = {
      definitionProvider: true,
      referencesProvider: { workDoneProgress: true },
      implementationProvider: false,
    }
    expect(supportsOperation(caps, 'goToDefinition')).toBe(true)
    expect(supportsOperation(caps, 'findReferences')).toBe(true)
    expect(supportsOperation(caps, 'goToImplementation')).toBe(false)
    expect(supportsOperation(caps, 'hover')).toBe(false)
  })
})

describe('supportsTransientOpen', () => {
  it('accepts legacy Full and Incremental enums, rejects None and absent', () => {
    expect(supportsTransientOpen(1)).toBe(true)
    expect(supportsTransientOpen(2)).toBe(true)
    expect(supportsTransientOpen(0)).toBe(false)
    expect(supportsTransientOpen(undefined)).toBe(false)
  })

  it('accepts options with openClose:true and rejects openClose:false', () => {
    expect(supportsTransientOpen({ openClose: true })).toBe(true)
    expect(supportsTransientOpen({ openClose: false, change: 2 })).toBe(false)
  })

  it('requires an explicit openClose for the options form (no change-enum fallback)', () => {
    expect(supportsTransientOpen({ change: 1 })).toBe(false)
    expect(supportsTransientOpen({ change: 2 })).toBe(false)
    expect(supportsTransientOpen({})).toBe(false)
  })
})

describe('negotiatePositionEncoding', () => {
  it('defaults an omitted encoding to utf-16', () => {
    expect(negotiatePositionEncoding(undefined)).toBe('utf-16')
    expect(negotiatePositionEncoding('utf-16')).toBe('utf-16')
  })

  it('rejects any other encoding', () => {
    expect(() => negotiatePositionEncoding('utf-8')).toThrow(/unsupported position encoding/)
  })
})

describe('normalizeLocations', () => {
  it('returns empty only for the protocol no-result value null', () => {
    expect(normalizeLocations(null)).toEqual([])
    expect(() => normalizeLocations(undefined)).toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
  })

  it('maps a single Location', () => {
    expect(normalizeLocations({ uri: 'file:///a', range: RANGE })).toEqual([{ uri: 'file:///a', range: RANGE }])
  })

  it('maps an array of Locations', () => {
    const result = normalizeLocations([{ uri: 'file:///a', range: RANGE }, { uri: 'file:///b', range: RANGE }])
    expect(result.map(l => l.uri)).toEqual(['file:///a', 'file:///b'])
  })

  it('maps a LocationLink from targetUri + targetSelectionRange', () => {
    const link = { targetUri: 'file:///c', targetSelectionRange: RANGE, targetRange: RANGE }
    expect(normalizeLocations([link])).toEqual([{ uri: 'file:///c', range: RANGE }])
  })

  it('rejects a non-object entry', () => {
    expect(() => normalizeLocations([42])).toThrow(/non-object/)
  })

  it('rejects an entry that is neither a Location nor a LocationLink', () => {
    expect(() => normalizeLocations([{ nope: true }])).toThrow(/neither a Location nor a LocationLink/)
  })

  it('rejects a Location whose range is not an object', () => {
    expect(() => normalizeLocations([{ uri: 'file:///a', range: 'nope' }])).toThrow(/neither a Location/)
  })

  it('rejects a Location whose range positions are malformed', () => {
    expect(() => normalizeLocations([{ uri: 'file:///a', range: { start: null, end: null } }])).toThrow(/neither a Location/)
  })

  it('rejects negative and fractional position coordinates', () => {
    expect(() => normalizeLocations([{ uri: 'file:///a', range: { start: { line: -1, character: 0 }, end: RANGE.end } }]))
      .toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
    expect(() => normalizeLocations([{ uri: 'file:///a', range: { start: RANGE.start, end: { line: 1.5, character: 5 } } }]))
      .toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
  })
})

describe('normalizeHover', () => {
  it('returns null for null', () => {
    expect(normalizeHover(null)).toBeNull()
  })

  it('rejects a missing hover result', () => {
    expect(() => normalizeHover(undefined)).toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
  })

  it('reads MarkupContent value and keeps a range', () => {
    expect(normalizeHover({ contents: { kind: 'markdown', value: '# H' }, range: RANGE }))
      .toEqual({ contents: '# H', range: RANGE })
  })

  it('keeps a bare string MarkedString verbatim', () => {
    expect(normalizeHover({ contents: 'plain text' })).toEqual({ contents: 'plain text' })
  })

  it('renders a language-tagged MarkedString object as a fenced code block', () => {
    expect(normalizeHover({ contents: { language: 'ts', value: 'const x = 1' } }))
      .toEqual({ contents: '```ts\nconst x = 1\n```' })
  })

  it('joins a MarkedString array with one blank line', () => {
    expect(normalizeHover({ contents: ['a', { language: 'ts', value: 'b' }] }))
      .toEqual({ contents: 'a\n\n```ts\nb\n```' })
  })

  it('drops an empty-contents hover to null', () => {
    expect(normalizeHover({ contents: { kind: 'plaintext', value: '' } })).toBeNull()
  })

  it('rejects a MarkupContent with a non-string value', () => {
    expect(() => normalizeHover({ contents: { kind: 'markdown', value: 42 } }))
      .toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
  })

  it('rejects a non-object payload', () => {
    expect(() => normalizeHover(42)).toThrow(/was not an object/)
  })

  it('rejects malformed contents', () => {
    expect(() => normalizeHover({ contents: { weird: true } })).toThrow(/were not MarkupContent/)
    expect(() => normalizeHover({ contents: 42 })).toThrow(/were not MarkupContent/)
  })

  it('rejects a malformed MarkedString array member', () => {
    expect(() => normalizeHover({ contents: ['ok', { language: 'ts', value: 42 }] }))
      .toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
    expect(() => normalizeHover({ contents: [null] }))
      .toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
  })

  it('rejects a hover with no contents field', () => {
    expect(() => normalizeHover({ range: RANGE })).toThrow(/no contents/)
  })

  it('rejects a malformed range instead of silently dropping it', () => {
    expect(() => normalizeHover({ contents: 'x', range: { start: { line: 1 } } }))
      .toThrow(expect.objectContaining({ code: 'LSP_MALFORMED_RESPONSE' }))
  })
})

describe('code actions', () => {
  const edit = { range: RANGE, newText: 'x' }
  it('normalizes actions, legacy commands, disabled actions, and lazy edits', () => {
    expect(normalizeCodeActions(null)).toEqual([])
    const actions = normalizeCodeActions([
      { title: 'Fix it', kind: 'quickfix', isPreferred: true, edit: { changes: { 'file:///a.ts': [edit] } } },
      { title: 'Run thing', command: 'thing.run' },
      { title: 'Extract', kind: 'refactor.extract', data: { id: 1 } },
      { title: 'Both', kind: '', edit: { changes: {} }, command: { title: 'c', command: 'x' } },
      { title: 'Off', disabled: { reason: 'Select an expression' } },
      { title: 'Off too', disabled: {} },
    ]).map(entry => entry.action)
    expect(actions).toEqual([
      { title: 'Fix it', kind: 'quickfix', preferred: true, changes: [{ uri: 'file:///a.ts', edits: [{ range: RANGE, newText: 'x' }] }], command: false },
      { title: 'Run thing', preferred: false, command: true },
      { title: 'Extract', kind: 'refactor.extract', preferred: false, command: false },
      { title: 'Both', preferred: false, changes: [], command: true },
      { title: 'Off', preferred: false, command: false, disabled: 'Select an expression' },
      { title: 'Off too', preferred: false, command: false, disabled: 'disabled' },
    ])
  })

  it('rejects malformed answers and names the operation in edit errors', () => {
    expect(() => normalizeCodeActions({})).toThrow(/not an array of actions/)
    expect(() => normalizeCodeActions([null])).toThrow(/without a title/)
    expect(() => normalizeCodeActions([{ title: 'x', edit: [] }])).toThrow(/getCodeActions received a result that is not a workspace edit/)
    expect(() => normalizeCodeActions([{ title: 'x', edit: { changes: { 'file:///a': [{}] } } }])).toThrow(/getCodeActions received a text edit/)
  })

  it('reads resolve support and keeps the diagnostics on a line', () => {
    expect(supportsCodeActionResolve({ codeActionProvider: { resolveProvider: true } })).toBe(true)
    expect(supportsCodeActionResolve({ codeActionProvider: true })).toBe(false)
    expect(supportsCodeActionResolve({})).toBe(false)
    expect(supportsOperation({ codeActionProvider: true }, 'getCodeActions')).toBe(true)
    const on = { range: { start: { line: 1, character: 0 }, end: { line: 3, character: 0 } }, message: 'a' }
    const off = { range: { start: { line: 5, character: 0 }, end: { line: 5, character: 1 } }, message: 'b' }
    expect(diagnosticsOnLine({ kind: 'full', items: [on, off, null, { message: 'no range' }] }, 2)).toEqual([on])
    expect(diagnosticsOnLine([on, off], 5)).toEqual([off])
    expect(diagnosticsOnLine({ kind: 'unchanged' }, 1)).toEqual([])
    expect(diagnosticsOnLine(null, 1)).toEqual([])
  })
})
