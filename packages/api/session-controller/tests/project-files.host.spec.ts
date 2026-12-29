/** Attribution, copy, and removal of the files a conversation takes to its project. */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { JournalTurnRecord } from '@eddym06/traceagent-workspace-change-journal'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  copyProjectFiles, projectFiles, projectFolderName, removeOriginals,
} from '../src/project-files.ts'

let base: string
let root: string
let target: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'ta-project-files-'))
  root = join(base, 'shared')
  target = join(base, 'project')
  await mkdir(root)
  await mkdir(target)
})
afterEach(async () => { await rm(base, { recursive: true, force: true }) })

async function write(path: string, text = path): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}

function turn(
  startedAt: number, created: readonly string[], edited: readonly string[] = [], rest: Partial<JournalTurnRecord> = {},
): JournalTurnRecord {
  return {
    version: 1, sessionId: 's', root, turn: startedAt, startedAt, sealed: true, limits: [],
    entries: [
      ...created.map(path => ({ path, existedBefore: false, size: 0 })),
      ...edited.map(path => ({ path, existedBefore: true, size: 1 })),
    ],
    ...rest,
  }
}

const journal = (turns: Readonly<Record<string, readonly JournalTurnRecord[]>>) => ({
  list: (sessionId: string) => Promise.resolve(turns[sessionId] ?? []),
})

describe('projectFolderName', () => {
  it('trims a usable name and refuses what some platform cannot store', () => {
    expect(projectFolderName('  Mi calculadora ')).toBe('Mi calculadora')
    for (const name of ['', ' ', '.', '..', 'a/b', 'a\\b', 'a:b', 'what?', 'tab\tname', 'end.', 'CON', 'nul.txt', 'x'.repeat(101)]) {
      expect(projectFolderName(name), name).toBeUndefined()
    }
  })
})

describe('projectFiles', () => {
  it('separates files the conversation made from the ones it shares', async () => {
    for (const path of ['b.txt', 'src/a.txt', 'edited.txt', 'old.txt']) await write(path)
    const result = await projectFiles(journal({
      // The later record alone would claim old.txt was there before.
      main: [turn(3, [], ['b.txt']), turn(1, ['b.txt', 'edited.txt', 'deleted.txt'], ['old.txt'])],
      helper: [turn(2, ['src/a.txt'])],
      other: [turn(4, [], ['edited.txt'])],
    }), root, ['main', 'helper'], ['other'])
    expect(result).toEqual({ own: ['b.txt', 'src/a.txt'], shared: ['edited.txt', 'old.txt'], incomplete: false })
  })

  it('ignores turns of another directory and paths that are not regular files', async () => {
    await write('kept.txt')
    await mkdir(join(root, 'folder'))
    const result = await projectFiles(journal({
      main: [turn(1, ['folder']), turn(2, ['kept.txt'], [], { root: target })],
    }), root, ['main'], [])
    expect(result).toEqual({ own: [], shared: [], incomplete: false })
  })

  it('does not follow a linked directory out of the root', async () => {
    await writeFile(join(target, 'secret.txt'), 'secret')
    await symlink(target, join(root, 'link'), 'junction')
    const result = await projectFiles(journal({ main: [turn(1, ['link/secret.txt'])] }), root, ['main'], [])
    expect(result.own).toEqual([])
  })

  it('reports work the journal could not record', async () => {
    const incomplete = async (rest: Partial<JournalTurnRecord>) =>
      (await projectFiles(journal({ main: [turn(1, [], [], rest)] }), root, ['main'], [])).incomplete
    await expect(incomplete({ limits: ['change-journal-limit'] })).resolves.toBe(true)
    await expect(incomplete({ untrackedTools: ['terminal_send'] })).resolves.toBe(true)
    await expect(incomplete({ untrackedTools: [] })).resolves.toBe(false)
  })
})

describe('copy and removal', () => {
  it('moves nested files and removes only the directories it empties', async () => {
    for (const path of ['app/src/main.ts', 'app/readme.md', 'app/other.txt', 'top.txt']) await write(path)
    const copied = await copyProjectFiles(root, target, ['app/src/main.ts', 'app/readme.md', 'top.txt', 'gone.txt'])
    expect(copied.map(file => file.path)).toEqual(['app/src/main.ts', 'app/readme.md', 'top.txt'])
    await expect(removeOriginals(root, copied)).resolves.toEqual([])
    expect(await readFile(join(target, 'app/src/main.ts'), 'utf8')).toBe('app/src/main.ts')
    expect(existsSync(join(root, 'app/src'))).toBe(false)
    expect(existsSync(join(root, 'top.txt'))).toBe(false)
    expect(existsSync(join(root, 'app/other.txt'))).toBe(true)
  })

  it('keeps an original that changed after its copy and reports one it cannot remove', async () => {
    for (const path of ['resized.txt', 'touched.txt', 'gone.txt']) await write(path)
    const copied = await copyProjectFiles(root, target, ['resized.txt', 'touched.txt', 'gone.txt'])
    await utimes(join(root, 'touched.txt'), new Date(0), new Date(0))
    await writeFile(join(root, 'resized.txt'), 'much longer content')
    await utimes(join(root, 'resized.txt'), copied[0]!.original.atime, copied[0]!.original.mtime)
    await unlink(join(root, 'gone.txt'))
    await expect(removeOriginals(root, copied)).resolves.toEqual(['resized.txt', 'touched.txt', 'gone.txt'])
    expect(existsSync(join(root, 'touched.txt'))).toBe(true)
  })
})
