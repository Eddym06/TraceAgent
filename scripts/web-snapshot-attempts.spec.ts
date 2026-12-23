import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { failedWebFiles, runWithSecondAttempt } from './web-snapshot-attempts.ts'

const root = join('/', 'repo')

describe('failed browser files', () => {
  it('lists only the failed files, relative to the root', () => {
    const report = JSON.stringify({
      testResults: [
        { name: join(root, 'apps', 'web', 'tests', 'a.e2e.ts'), status: 'passed' },
        { name: join(root, 'apps', 'web', 'tests', 'b.e2e.ts'), status: 'failed' },
      ],
    })
    expect(failedWebFiles(report, root)).toEqual(['apps/web/tests/b.e2e.ts'])
  })

  it('lists none when the run wrote no report', () => {
    expect(failedWebFiles(undefined, root)).toEqual([])
  })
})

describe('second attempt', () => {
  it('does not repeat a passing run', async () => {
    const again = vi.fn()
    expect(await runWithSecondAttempt(async () => ({ status: 0, failed: [] }), again))
      .toEqual({ status: 0, recovered: [] })
    expect(again).not.toHaveBeenCalled()
  })

  it('passes when the failed files pass again, and names them', async () => {
    const again = vi.fn(async () => ({ status: 0, failed: [] }))
    expect(await runWithSecondAttempt(async () => ({ status: 1, failed: ['a', 'b'] }), again))
      .toEqual({ status: 0, recovered: ['a', 'b'] })
    expect(again).toHaveBeenCalledExactlyOnceWith(['a', 'b'])
  })

  it('fails when a file fails twice', async () => {
    expect(await runWithSecondAttempt(
      async () => ({ status: 1, failed: ['a', 'b'] }),
      async () => ({ status: 1, failed: ['b'] }),
    )).toEqual({ status: 1, recovered: ['a'] })
  })

  it('claims no recovery when the second attempt crashes', async () => {
    expect(await runWithSecondAttempt(
      async () => ({ status: 1, failed: ['a'] }),
      async () => ({ status: 134, failed: [] }),
    )).toEqual({ status: 134, recovered: [] })
  })

  it('does not repeat a run that failed without a failed file', async () => {
    const again = vi.fn()
    expect(await runWithSecondAttempt(async () => ({ status: 1, failed: [] }), again))
      .toEqual({ status: 1, recovered: [] })
    expect(again).not.toHaveBeenCalled()
  })
})
