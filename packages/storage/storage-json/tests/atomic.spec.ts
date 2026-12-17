/**
 * writeAtomic's rename retry: Windows refuses to replace a target that another
 * handle still holds open (EPERM/EACCES/EBUSY). On Windows those codes are
 * retried until the handle closes; any other error, a code that never clears,
 * or the same code on POSIX is returned.
 */

import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const failures: string[] = []

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: vi.fn(async (from: string, to: string) => {
      const code = failures.shift()
      if (code !== undefined) throw Object.assign(new Error(`${code}: rename`), { code })
      return actual.rename(from, to)
    }),
  }
})

const { writeAtomic } = await import('../src/atomic.ts')

const roots: string[] = []
async function target(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-atomic-'))
  roots.push(root)
  return join(root, 'record.json')
}

afterEach(async () => {
  failures.length = 0
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('writeAtomic rename retry', () => {
  it('replaces the target once a held-open handle lets go', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const path = await target()
    failures.push('EPERM', 'EACCES', 'EBUSY')
    await writeAtomic(path, 'new')
    expect(await readFile(path, 'utf8')).toBe('new')
  })

  it('returns a transient code that never clears, and leaves no temp file behind', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const path = await target()
    failures.push(...Array.from({ length: 9 }, () => 'EPERM'))
    await expect(writeAtomic(path, 'new')).rejects.toMatchObject({ code: 'EPERM' })
    expect(failures).toEqual([])
    expect(await readdir(join(path, '..'))).toEqual([])
  })

  it('returns any other rename error at once', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const path = await target()
    failures.push('EXDEV', 'EPERM')
    await expect(writeAtomic(path, 'new')).rejects.toMatchObject({ code: 'EXDEV' })
    expect(failures).toEqual(['EPERM'])
  })

  it('returns EPERM at once on POSIX, where it is a real permission error', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const path = await target()
    failures.push('EPERM', 'EPERM')
    await expect(writeAtomic(path, 'new')).rejects.toMatchObject({ code: 'EPERM' })
    expect(failures).toEqual(['EPERM'])
  })

  it('treats an error without a code as permanent', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const path = await target()
    const { rename } = await import('node:fs/promises')
    vi.mocked(rename).mockRejectedValueOnce(new Error('no code'))
    await expect(writeAtomic(path, 'new')).rejects.toThrow('no code')
  })
})
