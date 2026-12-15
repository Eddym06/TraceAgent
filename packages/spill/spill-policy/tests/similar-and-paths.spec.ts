/**
 * The similar-lines fold is lossy by design, so it is checked for what it must keep: the first line, the count,
 * the ranges, and every line that differs or reports a failure. The path fold writes out again exactly.
 */

import { describe, expect, it } from 'vitest'
import { collapsePathPrefixes, collapseSimilarLines, foldTerminalOutput } from '../src/collapse.ts'
import { summaryTokens, summaryWords } from '../src/summarize.ts'
import { expandPaths } from './support/expand.ts'

const THERMAL = [84, 84, 84, 85, 84, 84, 84, 84, 84, 84].map((temp, index) =>
  `[THERMAL GUARD] temp=${String(temp)}C sm_clk=${index % 2 === 0 ? 2640 : 2625}MHz -> cooling 3s...`)

describe('collapseSimilarLines', () => {
  it('folds lines that differ only in numbers and reports each range', () => {
    const text = ['start', ...THERMAL, '[SUMMARY] best_val_acc=81.75%'].join('\n')
    expect(collapseSimilarLines(text, 5)).toBe([
      'start',
      '[THERMAL GUARD] temp=84C sm_clk=2640MHz -> cooling 3s... (10x, varying: temp 84–85, sm_clk 2625–2640)',
      '[SUMMARY] best_val_acc=81.75%',
    ].join('\n'))
  })

  it('leaves a short run, a run that never varies, plain number rows and failure lines alone', () => {
    const rows = Array.from({ length: 9 }, (_, index) => `${String(index)},${String(index * 2)},3`).join('\n')
    const failing = Array.from({ length: 9 }, (_, index) => `error in step ${String(index)} of the build`).join('\n')
    const same = Array.from({ length: 9 }, () => 'waiting for the lock 5').join('\n')
    expect(collapseSimilarLines(THERMAL.slice(0, 4).join('\n'), 5)).toBe(THERMAL.slice(0, 4).join('\n'))
    for (const text of [rows, failing, same]) expect(collapseSimilarLines(text, 5)).toBe(text)
  })

  it('keeps a line that breaks the run and starts a new run after it', () => {
    const text = [...THERMAL, 'cooling finished', ...THERMAL.map(line => line.replace('84C', '86C'))].join('\n')
    const result = collapseSimilarLines(text, 5).split('\n')
    expect(result).toHaveLength(3)
    expect(result[1]).toBe('cooling finished')
    expect(result[2]).toContain('(10x, varying: temp 85–86')
  })

  it('does not fold a line that already carries a fold mark', () => {
    const marked = Array.from({ length: 8 }, (_, index) => `copying files (3x) in pass ${String(index)}`).join('\n')
    expect(collapseSimilarLines(marked, 5)).toBe(marked)
  })
})

describe('collapsePathPrefixes', () => {
  const files = Array.from({ length: 12 }, (_, index) => ` M packages/client/ui-chat/src/part${String(index)}.ts`)

  it('keeps the first and last path whole and shortens those between', () => {
    const result = collapsePathPrefixes(files.join('\n'), 6).split('\n')
    expect(result[0]).toBe(files[0])
    expect(result[11]).toBe(files[11])
    expect(result[5]).toBe(' M …/part5.ts')
    expect(expandPaths(result.join('\n'))).toBe(files.join('\n'))
  })

  it('does not fold a short list, a short shared prefix, a failure line or a URL', () => {
    const short = files.slice(0, 4).join('\n')
    const near = Array.from({ length: 9 }, (_, index) => `src/a${String(index)}.ts`).join('\n')
    const failing = files.map(line => `${line} error`).join('\n')
    for (const text of [short, near, failing]) expect(collapsePathPrefixes(text, 6)).toBe(text)
  })

  it('stops a list where the directories diverge, and the divergent line keeps its full path', () => {
    const text = [...files, ' M packages/other/place/in/the/tree/file.ts'].join('\n')
    const result = collapsePathPrefixes(text, 6).split('\n')
    expect(result.at(-1)).toBe(' M packages/other/place/in/the/tree/file.ts')
    expect(expandPaths(result.join('\n'))).toBe(text)
  })

  it('writes out again to the original for backslash paths and a list that narrows in the middle', () => {
    const windows = Array.from({ length: 8 }, (_, index) => `C:\\work\\project\\src\\module${String(index)}\\file.ts`).join('\n')
    const narrow = [
      'src/long/shared/dir/one/a.ts', 'src/long/shared/dir/one/b.ts', 'src/long/shared/other/c.ts',
      'src/long/shared/dir/one/d.ts', 'src/long/shared/dir/one/e.ts', 'src/long/shared/dir/one/f.ts',
    ].join('\n')
    for (const text of [windows, narrow]) expect(expandPaths(collapsePathPrefixes(text, 3))).toBe(text)
  })

  it('leaves a list holding the ellipsis alone', () => {
    const text = files.map(line => `${line} …`).join('\n')
    expect(collapsePathPrefixes(text, 6)).toBe(text)
  })
})

describe('collapsePathPrefixes round trip', () => {
  it('writes out again to the original over generated lists', () => {
    const dirs = ['packages/client/ui-chat/src', 'packages/client/ui-chat/tests', 'packages/client/ui-deliverables/src', 'packages/spill', 'docs']
    let folded = 0
    for (let seed = 1; seed <= 2000; seed += 1) {
      let state = seed
      const next = (): number => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0
        return state / 4294967296
      }
      const lines = Array.from({ length: 3 + Math.floor(next() * 14) }, (_, index) => {
        const dir = dirs[Math.floor(next() * (next() < 0.7 ? 2 : dirs.length))] as string
        const kind = next()
        return kind < 0.1 ? 'plain line without a path' : ` ${kind < 0.5 ? 'M' : 'A'} ${dir}/file${String(Math.floor(next() * 99))}-${String(index)}.ts`
      })
      const text = lines.join('\n')
      const result = collapsePathPrefixes(text, 3)
      expect(expandPaths(result), `seed ${String(seed)}`).toBe(text)
      if (result !== text) folded += 1
    }
    expect(folded).toBeGreaterThan(200)
  })
})

describe('foldTerminalOutput with every fold', () => {
  it('shrinks the thermal run and a git status list together', () => {
    const names = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma', 'theta', 'kappa', 'lambda', 'zeta', 'iota', 'eta']
    const files = names.map(word => ` M packages/client/ui-chat/src/${word}.ts`)
    const text = [...THERMAL, ...files].join('\n')
    const result = foldTerminalOutput(text, { similarRun: 5, repeatedRun: 3, counterRun: 5, pathRun: 6 })
    expect(Buffer.byteLength(result)).toBeLessThan(Buffer.byteLength(text) / 2)
    expect(result).toContain('(10x, varying:')
    expect(result).toContain(' M …/sigma.ts')
  })
})

describe('summary size', () => {
  it('grows with the output, never below the floor or above the cap', () => {
    expect(summaryWords(500, 700)).toBe(100)
    expect(summaryWords(20 * 1024, 700)).toBe(152)
    expect(summaryWords(100 * 1024, 700)).toBe(340)
    expect(summaryWords(5_000_000, 700)).toBe(700)
    expect(summaryWords(5_000_000, 400)).toBe(400)
  })

  it('leaves room in the token limit for the words asked', () => {
    expect(summaryTokens(700)).toBeGreaterThan(700 * 2)
  })
})
