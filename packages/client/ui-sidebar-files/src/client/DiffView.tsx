/**
 * The inline unified-patch renderer shared by the file tree and the Source
 * Control panel.
 *
 * Both surfaces show the same wire value and the same markup: a classified
 * patch, with the loading, binary, empty, and failed states in the same frame.
 * The caller supplies the frame's positioning through `className`; this module
 * owns the scroll box, the monospace type, and the per-line colours.
 */
import clsx from 'clsx'
import type { ReactNode } from 'react'
import type { WorkspaceGitDiff } from '@eddym06/traceagent-api-workspace-git/types'
import type { TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import css from './DiffView.module.css'

/** One classified line of a unified patch, for the inline diff view. */
export interface DiffLine {
  readonly kind: 'add' | 'del' | 'hunk' | 'meta' | 'context'
  readonly text: string
  /** One-based line number in the pre-change file, for a context or deleted line. */
  readonly oldLine?: number
  /** One-based line number in the post-change file, for a context or added line. */
  readonly newLine?: number
}

/** The `@@ -a,b +c,d @@` counters one hunk header declares; omitted counts mean one line. */
interface HunkStart {
  readonly oldStart: number
  readonly newStart: number
}

/**
 * Read one hunk header's starting line numbers.
 * @param header - a line beginning with `@@`.
 * @returns both sides' first line numbers, or `undefined` when the header is malformed.
 */
function hunkStart(header: string): HunkStart | undefined {
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(header)
  if (match === null) return undefined
  return { oldStart: Number(match[1]), newStart: Number(match[2]) }
}

/**
 * Classify a unified patch's lines for display: additions, deletions, hunk
 * headers, the file-header prologue, and context. Each body line carries the
 * number it holds on its own side of the file, which is what the gutter prints;
 * hunk headers and the file-header prologue carry none.
 * @param patch - the unified diff body.
 * @returns one classified line per patch line, trailing blank line dropped.
 */
export function diffLines(patch: string): DiffLine[] {
  const lines = patch.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  let oldLine = 0
  let newLine = 0
  let numbered = false
  return lines.map((text): DiffLine => {
    if (text.startsWith('@@')) {
      const start = hunkStart(text)
      if (start !== undefined) {
        oldLine = start.oldStart
        newLine = start.newStart
        numbered = true
      }
      return { kind: 'hunk', text }
    }
    if (text.startsWith('+++') || text.startsWith('---') || text.startsWith('diff ') || text.startsWith('index ')) {
      return { kind: 'meta', text }
    }
    if (!numbered) return { kind: text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : 'context', text }
    if (text.startsWith('+')) return { kind: 'add', text, newLine: newLine++ }
    if (text.startsWith('-')) return { kind: 'del', text, oldLine: oldLine++ }
    const line: DiffLine = { kind: 'context', text, oldLine, newLine }
    oldLine += 1
    newLine += 1
    return line
  })
}

/**
 * Render one file's diff, or the state that stands in for it.
 * @param props - the diff (or null for a failed read), whether a read is in
 * flight, the namespace-bound translate, and an optional caller-owned frame class.
 * @returns the loading, failed, binary, empty, or classified patch block.
 */
export function DiffView({ diff, busy, t, className }: {
  diff: WorkspaceGitDiff | null
  busy: boolean
  t: TranslateNS<'sidebarFiles'>
  className?: string | undefined
}): ReactNode {
  const frame = clsx(css.diff, className)
  if (busy) return <div className={frame} data-git-diff="loading">{t('loading')}</div>
  if (diff === null) return <div className={frame} data-git-diff="failed">{t('git.diff.failed')}</div>
  if (diff.kind === 'binary') return <div className={frame} data-git-diff="binary">{t('git.diff.binary')}</div>
  if (diff.patch === '') return <div className={frame} data-git-diff="empty">{t('git.diff.empty')}</div>
  const visibleLines = diffLines(diff.patch).filter(line => line.kind !== 'meta')
  return (
    <pre className={frame} data-git-diff="text">
      {visibleLines.map((line, index) => {
        if (line.kind === 'hunk') {
          if (index === 0) return null
          return (
            <span key={index} className={css.diffRow} data-diff-row="hunk">
              <span className={css.lineNumbers} aria-hidden="true">
                <span className={css.lineNumber} data-line-number="old" />
                <span className={css.lineNumber} data-line-number="new" />
              </span>
              <span className={css.diffLine} data-diff-line="hunk">⋯</span>
            </span>
          )
        }
        const marker = line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '
        const content = (line.kind === 'add' || line.kind === 'del' || line.kind === 'context')
          && (line.text.startsWith('+') || line.text.startsWith('-') || line.text.startsWith(' '))
          ? line.text.slice(1)
          : line.text
        return (
          <span key={index} className={css.diffRow} data-diff-row={line.kind}>
            <span className={css.lineNumbers} aria-hidden="true">
              <span className={css.lineNumber} data-line-number="old">{line.oldLine ?? ''}</span>
              <span className={css.lineNumber} data-line-number="new">{line.newLine ?? ''}</span>
            </span>
            <span className={css.diffSign} data-diff-sign={line.kind} aria-hidden="true">{marker}</span>
            <span className={css.diffLine} data-diff-line={line.kind}>{content}</span>
          </span>
        )
      })}
      {diff.truncated && (
        <span className={css.diffRow}>
          <span className={css.lineNumbers} aria-hidden="true" />
          <span className={css.diffLine} data-diff-line="meta">{t('truncated')}</span>
        </span>
      )}
    </pre>
  )
}
