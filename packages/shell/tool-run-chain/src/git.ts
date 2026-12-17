/**
 * Quoting for the two shells and a reader for `git status --porcelain=v2 --branch`.
 * @module @eddym06/traceagent-tool-run-chain/src/git
 */

/** The shell a chain runs its steps through. */
export type ShellKind = 'bash' | 'pwsh'

/**
 * Quote one argument so the shell passes it through unchanged.
 * @param shell - the shell.
 * @param value - the argument.
 * @returns the quoted argument.
 */
export function quoteArg(shell: ShellKind, value: string): string {
  const quote = '\''
  return shell === 'bash'
    ? `'${value.replaceAll(quote, String.raw`'\''`)}'`
    : `'${value.replaceAll(quote, quote + quote)}'`
}

/** One changed path and what changed. */
export interface GitChange {
  readonly path: string
  /** modified, added, deleted, renamed, copied, type changed, or conflicted. */
  readonly change: string
  /** The old path of a rename or copy. */
  readonly from?: string
}

/** The working tree as `git status` reports it. */
export interface GitStatus {
  readonly branch: string | null
  readonly commit: string | null
  readonly upstream: string | null
  readonly ahead: number
  readonly behind: number
  readonly staged: GitChange[]
  readonly unstaged: GitChange[]
  readonly untracked: string[]
  readonly conflicted: string[]
}

const CHANGE_WORDS: Record<string, string> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'type changed',
}

/** Remove git's C-style quotes from a path with unusual characters. */
function unquote(path: string): string {
  if (!(path.startsWith('"') && path.endsWith('"') && path.length >= 2)) return path
  return path.slice(1, -1).replace(/\\(["\\])/g, '$1').replaceAll('\\t', '\t').replaceAll('\\n', '\n')
}

/**
 * Read `git status --porcelain=v2 --branch` output.
 * @param text - the output.
 * @returns the status; lines it does not know are ignored.
 */
export function parsePorcelainV2(text: string): GitStatus {
  let branch: string | null = null
  let commit: string | null = null
  let upstream: string | null = null
  let ahead = 0
  let behind = 0
  const staged: GitChange[] = []
  const unstaged: GitChange[] = []
  const untracked: string[] = []
  const conflicted: string[] = []
  const record = (xy: string, path: string, from?: string): void => {
    const [x, y] = [xy[0] as string, xy[1] as string]
    const extra = from === undefined ? {} : { from }
    if (x !== '.' && CHANGE_WORDS[x] !== undefined) staged.push({ path, change: CHANGE_WORDS[x], ...extra })
    if (y !== '.' && CHANGE_WORDS[y] !== undefined) unstaged.push({ path, change: CHANGE_WORDS[y], ...extra })
  }
  for (const line of text.split('\n')) {
    if (line.startsWith('# branch.oid ')) {
      const oid = line.slice('# branch.oid '.length)
      commit = oid === '(initial)' ? null : oid
    } else if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length)
      branch = head === '(detached)' ? null : head
    } else if (line.startsWith('# branch.upstream ')) {
      upstream = line.slice('# branch.upstream '.length)
    } else if (line.startsWith('# branch.ab ')) {
      const match = /^\+(\d+) -(\d+)$/.exec(line.slice('# branch.ab '.length))
      if (match !== null) {
        ahead = Number(match[1])
        behind = Number(match[2])
      }
    } else if (line.startsWith('1 ')) {
      const fields = line.split(' ')
      record(fields[1] as string, unquote(fields.slice(8).join(' ')))
    } else if (line.startsWith('2 ')) {
      const fields = line.split(' ')
      const [path, from] = fields.slice(9).join(' ').split('\t')
      record(fields[1] as string, unquote(path as string), from === undefined ? undefined : unquote(from))
    } else if (line.startsWith('u ')) {
      conflicted.push(unquote(line.split(' ').slice(10).join(' ')))
    } else if (line.startsWith('? ')) {
      untracked.push(unquote(line.slice(2)))
    }
  }
  return { branch, commit, upstream, ahead, behind, staged, unstaged, untracked, conflicted }
}

/** One list of paths, cut at a limit. */
function listLine(label: string, items: readonly string[], limit: number): string | undefined {
  if (items.length === 0) return undefined
  const shown = items.slice(0, limit)
  const more = items.length > limit ? `, … ${String(items.length - limit)} more` : ''
  return `${label} (${String(items.length)}): ${shown.join(', ')}${more}`
}

const changeText = (change: GitChange): string =>
  `${change.path}${change.from === undefined ? '' : ` from ${change.from}`} (${change.change})`

/**
 * A short, plain report of the working tree.
 * @param status - the parsed status.
 * @param limit - the most paths to list per group.
 * @returns the report.
 */
export function formatGitStatus(status: GitStatus, limit: number): string {
  const head = status.branch === null
    ? `Detached HEAD${status.commit === null ? '' : ` at ${status.commit.slice(0, 7)}`}`
    : `Branch ${status.branch}`
  const tracking = status.upstream === null
    ? ', no upstream'
    : `, tracking ${status.upstream}, ${String(status.ahead)} ahead, ${String(status.behind)} behind`
  const lines = [
    `${head}${tracking}`,
    listLine('Conflicts', status.conflicted, limit),
    listLine('Staged', status.staged.map(changeText), limit),
    listLine('Not staged', status.unstaged.map(changeText), limit),
    listLine('Untracked', status.untracked, limit),
  ].filter((line): line is string => line !== undefined)
  if (lines.length === 1) lines.push('Working tree clean.')
  return lines.join('\n')
}
