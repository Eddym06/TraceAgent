/** Turns the edits an agent proposes into the exact content every file would have. */

import { isAbsolute, relative, resolve } from 'node:path'
import type { ProposalFile } from './types.ts'

/** One edit of one file: a literal replacement, a whole new content, or a deletion. */
export interface ProposalEdit {
  /** Path in the project, absolute or relative to its root. */
  readonly path: string
  /** Exact text to replace, with {@link newText}. */
  readonly oldText?: string
  readonly newText?: string
  /** Replace every occurrence instead of requiring exactly one. */
  readonly replaceAll?: boolean
  /** Complete content of a new or rewritten file. */
  readonly content?: string
  /** Delete the file. */
  readonly delete?: boolean
}

/** Content of one file before and after a proposal; `null` where the file does not exist. */
export interface FileChange {
  readonly before: string | null
  readonly after: string | null
}

/** A malformed or impossible edit; the message tells the agent what to correct. */
export class ProposalEditError extends Error {
  override readonly name = 'ProposalEditError'
}

const PRIVATE_FOLDERS: ReadonlySet<string> = new Set(['.git', '.hg', '.svn', 'node_modules'])

/**
 * Whether a file holds environment settings, which may be passwords. Templates that people commit do not.
 * @param name - file name without its folder.
 * @returns whether the file is left out of the copies.
 */
export function isEnvironmentFile(name: string): boolean {
  return /^\.env(?:\.|$)/i.test(name) && !/\.(?:example|sample|template|dist|defaults)$/i.test(name)
}

/**
 * Express a path of the project relative to its root.
 * @param root - project folder.
 * @param path - absolute or root-relative path.
 * @returns the relative path with forward slashes; empty for the root itself.
 * @throws {ProposalEditError} when the path leaves the project.
 */
export function projectPath(root: string, path: string): string {
  const inside = relative(resolve(root), resolve(root, path))
  if (isAbsolute(inside) || inside.split(/[\\/]/)[0] === '..') throw new ProposalEditError(`${path} is outside the project`)
  return inside.replaceAll('\\', '/')
}

function editablePath(root: string, path: string): string {
  const inside = projectPath(root, path)
  const parts = inside.split('/')
  if (inside === '') throw new ProposalEditError('an edit needs the path of a file')
  if (parts.some(part => PRIVATE_FOLDERS.has(part.toLowerCase()))) throw new ProposalEditError(`${inside} is not a source file of the project`)
  if (isEnvironmentFile(parts.at(-1) as string)) throw new ProposalEditError(`${inside} holds private settings and cannot be part of a proposal`)
  return inside
}

/** Give text the line endings of the file it goes into. */
function matchLineEndings(text: string, file: string | null): string {
  return file !== null && /\r\n/.test(file) && !/(?:^|[^\r])\n/.test(file) ? text.replaceAll(/\r?\n/g, '\r\n') : text
}

function editText(path: string, current: string | null, edit: ProposalEdit): string | null {
  const forms = [edit.oldText !== undefined || edit.newText !== undefined, edit.content !== undefined, edit.delete === true]
  if (forms.filter(Boolean).length !== 1) {
    throw new ProposalEditError(`${path}: give either old_string with new_string, or content, or delete`)
  }
  if (edit.delete === true) {
    if (current === null) throw new ProposalEditError(`${path} does not exist, so it cannot be deleted`)
    return null
  }
  if (edit.content !== undefined) return matchLineEndings(edit.content, current)
  if (edit.oldText === undefined || edit.newText === undefined || edit.oldText === '') {
    throw new ProposalEditError(`${path}: old_string and new_string go together, and old_string cannot be empty`)
  }
  if (current === null) throw new ProposalEditError(`${path} does not exist; give its content to create it`)
  const parts = current.split(matchLineEndings(edit.oldText, current))
  if (parts.length === 1) throw new ProposalEditError(`${path}: old_string was not found; read the file again and copy the text exactly`)
  if (parts.length > 2 && edit.replaceAll !== true) {
    throw new ProposalEditError(`${path}: old_string appears ${String(parts.length - 1)} times; add surrounding lines or set replace_all`)
  }
  return parts.join(matchLineEndings(edit.newText, current))
}

/**
 * Apply edits in order, in memory.
 * @param root - project folder.
 * @param edits - the edits an agent proposes.
 * @param start - files an earlier proposal already changes; later edits build on their new content.
 * @param read - reads a file of the project, or `null` when it does not exist.
 * @returns every file whose content differs from the project's, by path.
 * @throws {ProposalEditError} naming the first edit that cannot be made, or when nothing would change.
 */
export async function planEdits(
  root: string,
  edits: readonly ProposalEdit[],
  start: ReadonlyMap<string, FileChange>,
  read: (path: string) => Promise<string | null>,
): Promise<Map<string, FileChange>> {
  const files = new Map(start)
  for (const edit of edits) {
    const path = editablePath(root, edit.path)
    let file = files.get(path)
    if (file === undefined) {
      const before = await read(path)
      file = { before, after: before }
    }
    files.set(path, { before: file.before, after: editText(path, file.after, edit) })
  }
  for (const [path, file] of files) if (file.before === file.after) files.delete(path)
  if (files.size === 0) throw new ProposalEditError('the edits leave every file as it is')
  return files
}

/**
 * Describe the files of a proposal without their content.
 * @param files - content before and after, by path.
 * @returns path and kind of each file, by path.
 */
export function describeFiles(files: ReadonlyMap<string, FileChange>): ProposalFile[] {
  return [...files]
    .map(([path, { before, after }]): ProposalFile => ({ path, kind: before === null ? 'added' : after === null ? 'deleted' : 'modified' }))
    .sort((left, right) => left.path < right.path ? -1 : 1)
}
