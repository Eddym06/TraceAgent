/**
 * Safety copies of uncommitted work. A repository with changes that exist nowhere else gets a snapshot commit under
 * `refs/traceagent/backup/<time>`, built from a scratch index so the user's own index, branch and files are never
 * touched. Restoring is ordinary Git: `git diff <ref>`, or `git restore --source=<ref> -- <path>`.
 *
 * @module @eddym06/traceagent-api-workspace-git/backup
 */

import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** The namespace the snapshots live under; one ref per snapshot, named by UTC time so refs sort chronologically. */
export const BACKUP_REF_PREFIX = 'refs/traceagent/backup/'

/** Who the snapshot commits are by. They are not the user's commits and carry no signature. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'TraceAgent backup',
  GIT_AUTHOR_EMAIL: 'backup@traceagent.invalid',
  GIT_COMMITTER_NAME: 'TraceAgent backup',
  GIT_COMMITTER_EMAIL: 'backup@traceagent.invalid',
}

async function git(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  const { stdout } = await run('git', [...args], {
    cwd,
    env: { ...process.env, ...IDENTITY, ...env },
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout.trim()
}

/** The stamp used in a snapshot's ref name. */
function stamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

/**
 * The snapshots a repository holds, oldest first.
 * @param top - the repository's top directory.
 * @returns the full ref names.
 */
export async function listBackups(top: string): Promise<string[]> {
  const out = await git(top, ['for-each-ref', '--format=%(refname)', BACKUP_REF_PREFIX])
  return out === '' ? [] : out.split('\n').sort()
}

/**
 * Snapshot the working tree (tracked changes and untracked files that are not ignored) when it differs from
 * the newest snapshot, then drop the oldest snapshots beyond `keep`.
 * @param top - the repository's top directory.
 * @param keep - how many snapshots to retain.
 * @param now - the time to stamp the snapshot with.
 * @returns the new ref name, or `undefined` when there is nothing new to keep (a clean tree, or unchanged since the last snapshot).
 */
export async function backupWorkspace(top: string, keep: number, now: Date = new Date()): Promise<string | undefined> {
  // A clean tree has nothing that exists only here.
  if (await git(top, ['status', '--porcelain']) === '') return undefined
  const gitDir = resolve(top, await git(top, ['rev-parse', '--git-dir']))
  // A scratch index, so the user's staging area is never read or written.
  const index = join(gitDir, 'traceagent-backup-index')
  const env = { GIT_INDEX_FILE: index }
  const hasHead = await git(top, ['rev-parse', '--verify', '-q', 'HEAD']).then(() => true, () => false)
  if (hasHead) await git(top, ['read-tree', 'HEAD'], env)
  await git(top, ['add', '-A'], env)
  const tree = await git(top, ['write-tree'], env)

  const existing = await listBackups(top)
  const newest = existing.at(-1)
  if (newest !== undefined && await git(top, ['rev-parse', `${newest}^{tree}`]) === tree) return undefined

  const parents = newest !== undefined ? ['-p', newest] : hasHead ? ['-p', 'HEAD'] : []
  const commit = await git(top, ['commit-tree', tree, ...parents, '-m', `TraceAgent backup of uncommitted work (${now.toISOString()})`])
  const ref = `${BACKUP_REF_PREFIX}${stamp(now)}`
  await git(top, ['update-ref', ref, commit])
  const all = [...existing.filter(name => name !== ref), ref].sort()
  for (const old of all.slice(0, Math.max(0, all.length - keep))) await git(top, ['update-ref', '-d', old])
  return ref
}
