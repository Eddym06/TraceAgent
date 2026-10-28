/**
 * Child process that opens a journal turn, records one mutation, and kills
 * itself before sealing, leaving the turn interrupted for the parent's startup
 * sweep.
 *
 * Usage: interrupted-turn-child.ts <workspace> <journal-root> <session-id> <marker>
 */

import { writeFile } from 'node:fs/promises'
import { Context } from '@eddym06/cordis'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import { createChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import { readFileState } from '../../src/change-journal.ts'

const [workspace, journalRoot, sessionId, marker] = process.argv.slice(2)
if (workspace === undefined || journalRoot === undefined || sessionId === undefined || marker === undefined) {
  throw new Error('usage: interrupted-turn-child.ts <workspace> <journal-root> <session-id> <marker>')
}

const ctx = new Context()
await ctx.plugin(LocalFileSystem, { cwd: workspace })
const journal = await createChangeJournal({ root: journalRoot })
const turn = await journal.begin(sessionId, 1, workspace)
const target = await ctx.fs.resolve('a.txt', { cwd: workspace })
await turn.capture('a.txt', await readFileState(ctx.fs, target, 4096))
await ctx.fs.writeText(target, 'a1\n')
await writeFile(marker, 'turn-open')
process.kill(process.pid, 'SIGKILL')
