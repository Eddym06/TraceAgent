import { describe, expect, it } from 'vitest'
import { findDocumentSymbols, symbolLineSpan } from '../src/index.ts'
import type { LspDocumentSymbol } from '../src/index.ts'

const range = (startLine: number, endLine: number, endCharacter = 1) => ({
  start: { line: startLine, character: 0 },
  end: { line: endLine, character: endCharacter },
})

const symbol = (
  name: string, startLine: number, endLine: number, children: LspDocumentSymbol[] = [], endCharacter = 1,
): LspDocumentSymbol => ({
  name,
  kind: 'function',
  range: range(startLine, endLine, endCharacter),
  selectionRange: range(startLine, startLine),
  children,
})

const outline = [
  symbol('Parser', 0, 20, [symbol('parse', 2, 8), symbol('reset', 10, 12)]),
  symbol('parse', 22, 30),
  symbol('Lexer', 32, 40, [symbol('parse', 34, 36)]),
]

describe('findDocumentSymbols', () => {
  it('matches a plain name at any depth, in document order', () => {
    expect(findDocumentSymbols(outline, 'parse').map(item => item.range.start.line)).toEqual([2, 22, 34])
  })

  it('matches a dotted name only inside its parent', () => {
    expect(findDocumentSymbols(outline, 'Parser.parse').map(item => item.range.start.line)).toEqual([2])
    expect(findDocumentSymbols(outline, 'Parser.missing')).toEqual([])
    expect(findDocumentSymbols(outline, 'nothing')).toEqual([])
  })
})

describe('symbolLineSpan', () => {
  it('covers the start and end lines', () => {
    expect(symbolLineSpan(symbol('a', 3, 7))).toEqual({ first: 3, last: 7 })
  })

  it('leaves out a final line the range only touches at column zero', () => {
    expect(symbolLineSpan(symbol('a', 3, 8, [], 0))).toEqual({ first: 3, last: 7 })
    expect(symbolLineSpan(symbol('a', 3, 3, [], 0))).toEqual({ first: 3, last: 3 })
  })
})
