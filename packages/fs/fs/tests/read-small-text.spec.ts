import { describe, expect, it } from 'vitest'
import { FsTargetKey, FsVersion, readSmallText, type FsInfo, type FsTarget } from '@eddym06/traceagent-fs'

const entries = new Map<string, FsInfo & { text?: string }>([
  ['/w/a.txt', { version: FsVersion('1'), type: 'file', size: 5, text: 'hello' }],
  ['/w/unsized.txt', { version: FsVersion('1'), type: 'file', text: 'no size' }],
  ['/w/big.txt', { version: FsVersion('1'), type: 'file', size: 50, text: 'x'.repeat(50) }],
  ['/w/dir', { version: FsVersion('1'), type: 'directory' }],
  ['/w/broken.txt', { version: FsVersion('1'), type: 'file', size: 1 }],
])

const fs = {
  resolve: async (path: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget> => {
    if (path.includes('\0')) throw new Error('bad path')
    const full = path.startsWith('/') ? path : `${opts?.cwd ?? ''}/${path}`
    return { targetKey: FsTargetKey(full), displayPath: full }
  },
  stat: async (target: FsTarget): Promise<FsInfo | undefined> => entries.get(String(target.targetKey)),
  readText: async (target: FsTarget): Promise<string> => {
    const text = entries.get(String(target.targetKey))?.text
    if (text === undefined) throw new Error('unreadable')
    return text
  },
}

describe('readSmallText', () => {
  it('reads a small regular file, relative or absolute', async () => {
    await expect(readSmallText(fs, 'a.txt', { cwd: '/w', maxBytes: 10 })).resolves.toBe('hello')
    await expect(readSmallText(fs, '/w/a.txt', { cwd: '/elsewhere', maxBytes: 10, signal: new AbortController().signal }))
      .resolves.toBe('hello')
    await expect(readSmallText(fs, 'unsized.txt', { cwd: '/w', maxBytes: 1 })).resolves.toBe('no size')
  })

  it('gives undefined for a missing, oversized, unreadable, or unresolvable path, or a folder', async () => {
    for (const path of ['missing.txt', 'big.txt', 'dir', 'broken.txt', 'bad\0path']) {
      await expect(readSmallText(fs, path, { cwd: '/w', maxBytes: 10 })).resolves.toBeUndefined()
    }
  })
})
