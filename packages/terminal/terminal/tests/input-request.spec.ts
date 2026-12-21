import { describe, expect, it } from 'vitest'
import { INPUT_REQUEST_LINE_MAX, inputRequestOf, renderInputRequest } from '../src/index.ts'

describe('input request presenter', () => {
  it('describes only a program-owned stdin_read', () => {
    expect(inputRequestOf({ waitReason: 'stdin_read', inputOwner: 'program' }, 'step 1\nContinue? [y/N] '))
      .toEqual({ line: 'Continue? [y/N]' })
    expect(inputRequestOf({ waitReason: 'stdin_read', inputOwner: 'shell' }, 'Continue?')).toBeUndefined()
    expect(inputRequestOf({ waitReason: 'stdin_read' }, 'Continue?')).toBeUndefined()
    expect(inputRequestOf({ waitReason: 'inferred_idle', inputOwner: 'program' }, 'Continue?')).toBeUndefined()
  })

  it('quotes the last non-blank line without controls and bounds it by code points', () => {
    expect(inputRequestOf({ waitReason: 'stdin_read', inputOwner: 'program' }, 'Password:\x07\r\n\r\n  \n'))
      .toEqual({ line: 'Password:' })
    expect(inputRequestOf({ waitReason: 'stdin_read', inputOwner: 'program' }, '\n \n')).toEqual({ line: '' })
    const long = '名'.repeat(INPUT_REQUEST_LINE_MAX + 5)
    const line = inputRequestOf({ waitReason: 'stdin_read', inputOwner: 'program' }, long)?.line ?? ''
    expect(Array.from(line)).toHaveLength(INPUT_REQUEST_LINE_MAX)
    expect(line.endsWith('…')).toBe(true)
    expect(inputRequestOf({ waitReason: 'stdin_read', inputOwner: 'program' }, '名'.repeat(INPUT_REQUEST_LINE_MAX)))
      .toEqual({ line: '名'.repeat(INPUT_REQUEST_LINE_MAX) })
  })

  it('renders one notice with the caller next step', () => {
    expect(renderInputRequest({ line: 'Say "yes"' }, 'Answer it.'))
      .toBe('[input requested] A program is waiting for terminal input. Its last line: "Say \\"yes\\"". Answer it.')
    expect(renderInputRequest({ line: '' }, 'Answer it.'))
      .toBe('[input requested] A program is waiting for terminal input and printed no prompt. Answer it.')
  })
})
