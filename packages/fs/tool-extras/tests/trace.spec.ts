import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { prepareTrace, readTrace, splitCommand, type TraceReport } from '../src/trace.ts'

const work = mkdtempSync(join(tmpdir(), 'ta-trace-'))
afterAll(() => { rmSync(work, { recursive: true, force: true }) })
const hasPython = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['--version']).status === 0

describe('splitCommand', () => {
  it('honours quotes', () => {
    expect(splitCommand('node "my app.js" --name \'a b\' x')).toEqual(['node', 'my app.js', '--name', 'a b', 'x'])
    expect(() => splitCommand('node "oops')).toThrow('unbalanced')
  })
})

describe('prepareTrace', () => {
  it('traces any other program natively and refuses module runs', () => {
    const prepared = prepareTrace('ruby "my app.rb" --x', join(work, 'runners'), join(work, 'out'), 'n1')
    expect(prepared.language).toBe('native')
    expect(prepared.report).toBe(join(work, 'out', 'n1.strace'))
    expect(prepared.command.startsWith('sh ')).toBe(true)
    expect(prepared.command).toContain('native-runner.sh')
    expect(prepared.command).toContain('n1.strace')
    expect(prepared.command.endsWith(' ruby "my app.rb" --x')).toBe(true)
    expect(readFileSync(join(work, 'runners', 'native-runner.sh'), 'utf8')).toContain('exec strace -f -ttt -T')
    expect(() => prepareTrace('python -m pytest', work)).toThrow('python <script.py>')
    expect(() => prepareTrace('', work)).toThrow('empty')
  })

  it('traces a Node program: counts the functions of its own files and records the failure', () => {
    writeFileSync(join(work, 'app.js'), 'function inner(n) { return n * 2 }\nfunction outer() { let t = 0; for (let i = 0; i < 5; i++) t += inner(i); return t }\nouter()\nprocess.exitCode = 3\n')
    const prepared = prepareTrace('node app.js', join(work, 'runners'), join(work, 'out'))
    spawnSync(prepared.command, { cwd: work, shell: true })
    const report = JSON.parse(readFileSync(prepared.report, 'utf8')) as TraceReport
    expect(report.exitCode).toBe(3)
    expect(report.functions.find(fn => fn.name === 'inner')?.calls).toBe(5)
    expect(report.functions.find(fn => fn.name === 'outer')?.calls).toBe(1)
    expect(readTrace(prepared.report)).toContain('5×  inner')
  })

  it.skipIf(!hasPython)('traces a Python program in call order', () => {
    writeFileSync(join(work, 'main.py'), 'def leaf():\n    return 1\n\ndef branch():\n    return leaf() + leaf()\n\nbranch()\nraise ValueError("boom")\n')
    const prepared = prepareTrace(`${process.platform === 'win32' ? 'python' : 'python3'} main.py`, join(work, 'runners'), join(work, 'out'))
    spawnSync(prepared.command, { cwd: work, shell: true })
    const report = JSON.parse(readFileSync(prepared.report, 'utf8')) as TraceReport
    expect(report.exitCode).toBe(1)
    expect(report.error?.message).toContain('boom')
    expect(report.order?.map(call => call.name).filter(name => name !== '<module>')).toEqual(['branch', 'leaf'])
    expect(report.functions.find(fn => fn.name === 'leaf')?.calls).toBe(2)
    expect(readTrace(prepared.report)).toContain('It ended with an error')
  })
})
