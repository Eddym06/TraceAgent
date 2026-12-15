/**
 * Folding terminal output must never change what the output says. Counter and repeat folds are checked by
 * writing the result out again and comparing it with the original over thousands of generated outputs;
 * the carriage-return fold is checked against a model of what a terminal shows.
 */

import { describe, expect, it } from 'vitest'
import { collapseCarriageReturns, collapseCounterRuns, collapseRepeatedLines, foldTerminalOutput } from '../src/collapse.ts'
import { expandCounters, expandRepeats } from './support/expand.ts'

/** A small seeded generator, so a failing case can be replayed from its seed. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ['compiling', 'cache', 'worker', 'step', 'copied', 'queue', 'module', 'retry later', 'ok', 'resolving']
const FAILURE_LINES = ['error in file', 'FAIL case', 'fatal: step', 'Exception at item', 'permission denied for']

/** Generate one output made of runs that fold, runs that nearly fold, repeats, and plain lines. */
function generate(next: () => number): string {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T
  const between = (low: number, high: number): number => low + Math.floor(next() * (high - low + 1))
  const ending = next() < 0.3 ? '\r' : ''
  const lines: string[] = []
  const pieces = between(1, 14)
  for (let piece = 0; piece < pieces; piece += 1) {
    const kind = next()
    const word = pick(WORDS)
    if (kind < 0.35) {
      // A counting run: sometimes padded with zeros, sometimes crossing a digit boundary, sometimes with a fixed total.
      const width = pick([1, 1, 3, 4])
      const first = pick([0, 1, 7, 95, 998, 1200])
      const count = between(1, 40)
      const total = next() < 0.5 ? `/${String(between(40, 99))}` : ''
      for (let step = 0; step < count; step += 1) {
        lines.push(`[INFO] ${word} ${String(first + step).padStart(width, '0')}${total} done${ending}`)
      }
    } else if (kind < 0.5) {
      // A run that almost counts: a gap, a countdown, or a changed tail.
      const count = between(5, 12)
      const flaw = pick(['gap', 'down', 'tail'])
      for (let step = 0; step < count; step += 1) {
        const value = flaw === 'down' ? 50 - step : flaw === 'gap' && step === 3 ? step + 2 : step
        lines.push(`${word} ${String(value)} ${flaw === 'tail' && step === count - 1 ? 'different' : 'same'}${ending}`)
      }
    } else if (kind < 0.62) {
      // Counting lines that report a failure stay as they are.
      const count = between(5, 10)
      for (let step = 0; step < count; step += 1) lines.push(`${pick(FAILURE_LINES)} ${String(step)}${ending}`)
    } else if (kind < 0.8) {
      const repeats = between(1, 8)
      for (let step = 0; step < repeats; step += 1) lines.push(`${word} identical${ending}`)
    } else if (kind < 0.9) {
      lines.push('')
    } else {
      lines.push(`${word} ${String(between(0, 99999))} ${String(between(0, 99999))}${ending}`)
    }
    if (lines.at(-1) === '') lines.push(`${word} after blank`)
  }
  return lines.join('\n')
}

const CASES = 3000
const FAILURE = /error|fail|fatal|exception|panic|denied/i

describe('counter and repeat folds', () => {
  it('write out again to exactly the original over generated outputs', () => {
    let folded = 0
    for (let seed = 1; seed <= CASES; seed += 1) {
      const text = generate(random(seed))
      const result = foldTerminalOutput(text, { repeatedRun: 3, counterRun: 5 })
      expect(expandCounters(expandRepeats(result)), `seed ${String(seed)}`).toBe(text)
      expect(result.length, `seed ${String(seed)}`).toBeLessThanOrEqual(text.length)
      if (result !== text) folded += 1
    }
    // The generator must exercise the folds, or the property proves nothing.
    expect(folded).toBeGreaterThan(CASES / 2)
  })

  it('never touches a line that reports a failure', () => {
    for (let seed = 1; seed <= CASES; seed += 1) {
      const text = generate(random(seed))
      const failures = (value: string): string[] => value.split('\n').filter(line => FAILURE.test(line))
      expect(failures(collapseCounterRuns(text, 5)), `seed ${String(seed)}`).toEqual(failures(text))
    }
  })

  it('is stable: folding folded output changes nothing more', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const once = foldTerminalOutput(generate(random(seed)), { repeatedRun: 3, counterRun: 5 })
      expect(foldTerminalOutput(once, { repeatedRun: 3, counterRun: 5 }), `seed ${String(seed)}`).toBe(once)
    }
  })
})

describe('collapseCounterRuns', () => {
  const lines = (count: number, make: (step: number) => string): string => Array.from({ length: count }, (_, step) => make(step)).join('\n')

  it('folds the cleanup lines of a build', () => {
    expect(collapseCounterRuns(lines(40, step => `[INFO] limpiando archivos temporales ${String(step + 1)}/40`), 5))
      .toBe('[INFO] limpiando archivos temporales (1..40)/40')
  })

  it('keeps zero padding and crosses digit boundaries', () => {
    expect(collapseCounterRuns(lines(6, step => `item ${String(step + 97).padStart(4, '0')}`), 5)).toBe('item (0097..0102)')
    expect(collapseCounterRuns(lines(6, step => `item ${String(step + 97)}`), 5)).toBe('item (97..102)')
  })

  it('leaves short runs, countdowns, gaps, and lines that differ elsewhere as they are', () => {
    const short = lines(4, step => `n ${String(step)}`)
    const down = lines(6, step => `n ${String(10 - step)}`)
    const gap = 'n 1\nn 2\nn 3\nn 5\nn 6\nn 7'
    const other = lines(6, step => `n ${String(step)} ${String(step * 3)}`)
    for (const text of [short, down, gap, other]) expect(collapseCounterRuns(text, 5)).toBe(text)
  })

  it('does not fold lines that report a failure, or that already hold the marker', () => {
    const failing = lines(6, step => `error in file ${String(step)}`)
    const marked = lines(6, step => `step (1..9) ${String(step)}`)
    expect(collapseCounterRuns(failing, 5)).toBe(failing)
    expect(collapseCounterRuns(marked, 5)).toBe(marked)
  })

  it('stops the run at the first line that breaks the count', () => {
    expect(collapseCounterRuns([...Array.from({ length: 6 }, (_, step) => `n ${String(step + 1)}`), 'n 40'].join('\n'), 5))
      .toBe('n (1..6)\nn 40')
  })
})

describe('collapseCarriageReturns', () => {
  /** What a terminal shows for one line: each later character overwrites the one in its column. */
  function render(line: string): string {
    const cells: string[] = []
    let column = 0
    for (const character of line) {
      if (character === '\r') column = 0
      else {
        cells[column] = character
        column += 1
      }
    }
    return cells.join('')
  }

  it('keeps the last frame of a redrawn progress bar', () => {
    expect(collapseCarriageReturns('Downloading  10%\rDownloading  55%\rDownloading 100%\nnext'))
      .toBe('Downloading 100%\nnext')
  })

  it('shows what the terminal would show, over generated redraws', () => {
    for (let seed = 1; seed <= CASES; seed += 1) {
      const next = random(seed)
      const frames = Array.from({ length: 1 + Math.floor(next() * 6) }, () => 'x'.repeat(Math.floor(next() * 20)) + String(Math.floor(next() * 100)))
      const line = frames.join('\r')
      expect(render(collapseCarriageReturns(line)), `seed ${String(seed)}`).toBe(render(line))
    }
  })

  it('leaves Windows line endings, escape sequences, and partly covered redraws alone', () => {
    for (const text of ['a\r\nb\r\n', 'x\r\u001B[2Ky', 'a long first frame\rshort']) {
      expect(collapseCarriageReturns(text)).toBe(text)
    }
  })
})

describe('repeat fold', () => {
  it('still folds identical lines as before', () => {
    expect(collapseRepeatedLines('a\na\na\na\nb', 3)).toBe('a (4x)\nb')
  })
})
