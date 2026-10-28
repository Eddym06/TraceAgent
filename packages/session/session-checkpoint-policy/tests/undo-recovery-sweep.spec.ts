/**
 * The startup recovery sweep reports an unreadable recovery record and keeps
 * going when the backend refuses to delete it.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import { createWorkspaceUndo } from '../src/undo.ts'

vi.mock('@eddym06/traceagent-workspace-change-journal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@eddym06/traceagent-workspace-change-journal')>()
  return {
    ...actual,
    deleteUndoRecovery: async () => { throw new Error('backend refused to delete the record') },
  }
})

const homes: string[] = []

afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

describe('recovery sweep', () => {
  it('reports an unreadable record and sweeps on when the backend cannot delete it', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-undo-sweep-'))
    homes.push(home)
    const journalRoot = join(home, 'journal')
    await mkdir(join(journalRoot, 's1'), { recursive: true })
    await writeFile(join(journalRoot, 's1', 'undo.json'), '{not json')
    const journal = await createChangeJournal({ root: journalRoot })
    const warnings: string[] = []
    const undo = createWorkspaceUndo({
      journal,
      files: () => undefined,
      maxFileBytes: 4096,
      hasOpenTurn: () => false,
      warn: (message) => { warnings.push(message) },
    })

    expect(await undo.recoverPending()).toBe(0)
    expect(warnings).toEqual(['discarding unreadable undo recovery for session "s1"'])
  })
})
