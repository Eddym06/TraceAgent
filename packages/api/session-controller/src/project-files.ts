/** Files one conversation changed in a shared directory, and their move to a directory of their own. */

import { constants } from 'node:fs'
import type { Stats } from 'node:fs'
import { copyFile, lstat, mkdir, rmdir, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { canonicalPath } from '@eddym06/traceagent-sandbox'
import type { ChangeJournal, JournalTurnRecord } from '@eddym06/traceagent-workspace-change-journal'
import { parentInsideRoot } from './revert-files.ts'

/** Longest accepted folder name, in UTF-16 code units. */
const MAX_NAME_LENGTH = 100

/** Characters at least one supported platform refuses in a file name. */
const UNSAFE_NAME = /[<>:"/\\|?*\p{Cc}]/u

/** Device names Windows reserves with or without an extension. */
const RESERVED_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i

/**
 * Check a name typed by the user before it becomes a directory.
 * @param input - text as typed.
 * @returns the trimmed name, or undefined when some supported platform cannot use it as one folder.
 */
export function projectFolderName(input: string): string | undefined {
  const name = input.trim()
  return name === '' || name.length > MAX_NAME_LENGTH || name.endsWith('.')
    || UNSAFE_NAME.test(name) || RESERVED_NAME.test(name)
    ? undefined
    : name
}

/** What a conversation would take from the directory it shares. */
export interface ProjectFiles {
  /** Files only this conversation wrote, relative with `/` separators; they move. */
  readonly own: readonly string[]
  /** Files that existed before it, or that another Session also changed; they are copied. */
  readonly shared: readonly string[]
  /** Whether the journal knows of work it could not record. */
  readonly incomplete: boolean
}

async function turnsAt(
  journal: Pick<ChangeJournal, 'list'>, root: string, sessionIds: readonly string[],
): Promise<JournalTurnRecord[]> {
  const canonical = canonicalPath(root)
  const turns: JournalTurnRecord[] = []
  for (const sessionId of sessionIds) {
    turns.push(...(await journal.list(sessionId)).filter(turn => canonicalPath(turn.root) === canonical))
  }
  return turns.sort((left, right) => left.startedAt - right.startedAt)
}

/** The regular file at a path, or undefined when it is missing, not a file, or reached through a link out of the root. */
async function regularFile(root: string, path: string): Promise<Stats | undefined> {
  const target = join(root, path)
  const stats = await lstat(target).catch(() => undefined)
  return stats?.isFile() === true && await parentInsideRoot(target, root) ? stats : undefined
}

/**
 * Attribute the files that still exist in a shared directory.
 * @param journal - record of what each Session changed.
 * @param root - directory the Sessions share.
 * @param sessionIds - the conversation and its subagents.
 * @param otherIds - every other Session that worked in the directory.
 * @returns the conversation's files in path order.
 */
export async function projectFiles(
  journal: Pick<ChangeJournal, 'list'>,
  root: string,
  sessionIds: readonly string[],
  otherIds: readonly string[],
): Promise<ProjectFiles> {
  const turns = await turnsAt(journal, root, sessionIds)
  const touchedElsewhere = new Set((await turnsAt(journal, root, otherIds))
    .flatMap(turn => turn.entries.map(entry => entry.path)))
  const created = new Map<string, boolean>()
  for (const { path, existedBefore } of turns.flatMap(turn => turn.entries)) {
    // The oldest record tells whether the file was there before this conversation.
    if (!created.has(path)) created.set(path, !existedBefore)
  }
  const own: string[] = []
  const shared: string[] = []
  for (const [path, isNew] of [...created].sort(([left], [right]) => left < right ? -1 : 1)) {
    if (await regularFile(root, path) === undefined) continue
    if (isNew && !touchedElsewhere.has(path)) own.push(path)
    else shared.push(path)
  }
  return {
    own,
    shared,
    incomplete: turns.some(turn => turn.limits.length > 0 || (turn.untrackedTools ?? []).length > 0),
  }
}

/** One copied file and the state its original had right before the copy. */
export interface CopiedFile {
  readonly path: string
  readonly original: Stats
}

/**
 * Copy files into an empty directory, keeping their relative location.
 * @param from - directory holding the originals.
 * @param to - existing directory that receives the copies.
 * @param paths - relative files to copy; one that disappeared meanwhile is skipped.
 * @returns the copied files.
 */
export async function copyProjectFiles(from: string, to: string, paths: readonly string[]): Promise<CopiedFile[]> {
  const copied: CopiedFile[] = []
  for (const path of paths) {
    const original = await regularFile(from, path)
    if (original === undefined) continue
    const target = join(to, path)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(from, path), target, constants.COPYFILE_EXCL)
    copied.push({ path, original })
  }
  return copied
}

/**
 * Remove originals whose copy is in place, and the directories this empties.
 * @param root - directory holding the originals.
 * @param files - copied files; one that changed since its copy stays.
 * @returns the files that stayed.
 */
export async function removeOriginals(root: string, files: readonly CopiedFile[]): Promise<string[]> {
  const kept: string[] = []
  for (const { path, original } of files) {
    const target = join(root, path)
    try {
      const now = await lstat(target)
      if (now.mtimeMs !== original.mtimeMs || now.size !== original.size) {
        kept.push(path)
        continue
      }
      await unlink(target)
    } catch {
      // The copy is complete; an original that cannot be removed is only a leftover to report.
      kept.push(path)
      continue
    }
    await removeEmptyParents(root, path)
  }
  return kept
}

async function removeEmptyParents(root: string, path: string): Promise<void> {
  for (let parent = dirname(path); parent !== '.'; parent = dirname(parent)) {
    try {
      await rmdir(join(root, parent))
    } catch {
      // Something else lives there, so its parents are not empty either.
      return
    }
  }
}
