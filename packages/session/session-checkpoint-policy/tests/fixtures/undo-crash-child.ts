/**
 * Child process that starts an undo of one recorded turn and kills itself after
 * the first restored file, leaving a recovery plan and a half-restored
 * workspace behind for the parent to recover.
 *
 * Usage: undo-crash-child.ts <workspace> <journal-root> <session-id> <marker>
 */

import { writeFile } from 'node:fs/promises'
import { Context } from '@eddym06/cordis'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import { createChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import { createWorkspaceUndo } from '../../src/undo.ts'

const [workspace, journalRoot, sessionId, marker] = process.argv.slice(2)
if (workspace === undefined || journalRoot === undefined || sessionId === undefined || marker === undefined) {
  throw new Error('usage: undo-crash-child.ts <workspace> <journal-root> <session-id> <marker>')
}

const ctx = new Context()
await ctx.plugin(LocalFileSystem, { cwd: workspace })
const journal = await createChangeJournal({ root: journalRoot })
const undo = createWorkspaceUndo({
  journal,
  files: () => ctx.get('fs'),
  maxFileBytes: 4096,
  hasOpenTurn: () => false,
})

const files = ctx.get('fs')
if (files === undefined) throw new Error('undo crash child requires the filesystem service')
const original = files.writeBytes.bind(files)
let writes = 0
Object.assign(files, {
  writeBytes: async (...args: Parameters<typeof original>) => {
    const outcome = await original(...args)
    writes += 1
    if (writes === 1) {
      await writeFile(marker, 'one-file-restored')
      process.kill(process.pid, 'SIGKILL')
    }
    return outcome
  },
})

await undo.undo({ sessionId, fromTurn: 1 })
