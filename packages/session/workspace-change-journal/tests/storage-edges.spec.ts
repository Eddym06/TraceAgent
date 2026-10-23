/**
 * Storage edge cases: abandoned temporary files are swept when a journal opens,
 * and a recovery record that cannot be read is reported instead of thrown.
 */

import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createChangeJournal, HOST_JOURNAL_FILES, readUndoRecoveries } from '../src/index.ts'
import type { ChangeJournalFileOperations } from '../src/index.ts'

const homes: string[] = []

afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

describe('journal storage edges', () => {
  it('removes temporary files an earlier process abandoned', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-journal-edge-'))
    homes.push(home)
    const turns = join(home, 'journal', 's1', 'turns')
    const blobs = join(home, 'journal', 's1', 'blobs')
    await mkdir(turns, { recursive: true })
    await mkdir(blobs, { recursive: true })
    const abandonedTurn = join(turns, '1.json.0000.tmp')
    const abandonedBlob = join(blobs, `${'a'.repeat(64)}.0000.tmp`)
    await writeFile(abandonedTurn, '{}')
    await writeFile(abandonedBlob, 'x')
    const ancient = new Date(Date.now() - 2 * 60 * 60 * 1000)
    await utimes(abandonedTurn, ancient, ancient)
    await utimes(abandonedBlob, ancient, ancient)

    await createChangeJournal({ root: join(home, 'journal') })

    await expect(readFile(abandonedTurn, 'utf8')).rejects.toThrow()
    await expect(readFile(abandonedBlob, 'utf8')).rejects.toThrow()
  })

  it('round-trips the consume flag and rejects a non-boolean one', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-journal-edge-'))
    homes.push(home)
    const root = join(home, 'journal')
    const session = join(root, 's1')
    await mkdir(session, { recursive: true })
    const record = {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: join(home, 'ws'),
      startedAt: 1,
      files: [],
      consume: false,
    }

    await writeFile(join(session, 'undo.json'), JSON.stringify(record))
    expect(await readUndoRecoveries(root)).toEqual([{ sessionId: 's1', record }])

    await writeFile(join(session, 'undo.json'), JSON.stringify({ ...record, consume: 'no' }))
    expect(await readUndoRecoveries(root)).toEqual([{ sessionId: 's1', record: undefined }])
  })

  it('reports a recovery record it cannot read as pending without a plan', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-journal-edge-'))
    homes.push(home)
    const session = join(home, 'journal', 's1')
    await mkdir(join(session, 'undo.json'), { recursive: true })

    expect(await readUndoRecoveries(join(home, 'journal'))).toEqual([{ sessionId: 's1', record: undefined }])
  })

  it('propagates a scan failure that is not an absent root', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-journal-edge-'))
    homes.push(home)
    const notADirectory = join(home, 'journal')
    await writeFile(notADirectory, 'x')

    await expect(readUndoRecoveries(notADirectory)).rejects.toThrow()
  })
})

/** A rename that fails the way a second writer loses the publication race. */
function losingRename(publish: boolean): ChangeJournalFileOperations['rename'] {
  return async (from, to) => {
    if (publish) await HOST_JOURNAL_FILES.writeFile(to, await HOST_JOURNAL_FILES.readFile(from))
    throw Object.assign(new Error('EEXIST: file already exists'), { code: 'EEXIST' })
  }
}

describe('blob publication races', () => {
  it('accepts the loser of a rename race when the winner stored the same digest', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-journal-edge-'))
    homes.push(home)
    const journal = await createChangeJournal({
      root: join(home, 'journal'),
      files: { ...HOST_JOURNAL_FILES, rename: losingRename(true) },
    })
    const bytes = new TextEncoder().encode('shared content')

    const hash = await journal.storeBlob('s1', bytes)

    expect(await journal.readBlob('s1', hash)).toEqual(bytes)
  })

  it('rethrows a publication failure when no blob with that digest exists', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-journal-edge-'))
    homes.push(home)
    const journal = await createChangeJournal({
      root: join(home, 'journal'),
      files: { ...HOST_JOURNAL_FILES, rename: losingRename(false) },
    })

    await expect(journal.storeBlob('s1', new TextEncoder().encode('lost content'))).rejects.toThrow(/EEXIST/)
  })
})
