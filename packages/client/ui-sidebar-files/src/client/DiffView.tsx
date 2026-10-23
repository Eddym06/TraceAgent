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
}

/**
 * Classify a unified patch's lines for display: additions, deletions, hunk
 * headers, the file-header prologue, and context.
 * @param patch - the unified diff body.
 * @returns one classified line per patch line, trailing blank line dropped.
 */
export function diffLines(patch: string): DiffLine[] {
  const lines = patch.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.map((text): DiffLine => {
    if (text.startsWith('@@')) return { kind: 'hunk', text }
    if (text.startsWith('+++') || text.startsWith('---') || text.startsWith('diff ') || text.startsWith('index ')) return { kind: 'meta', text }
    if (text.startsWith('+')) return { kind: 'add', text }
    if (text.startsWith('-')) return { kind: 'del', text }
    return { kind: 'context', text }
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
  return (
    <pre className={frame} data-git-diff="text">
      {diffLines(diff.patch).map((line, index) => (
        <span key={index} className={css.diffLine} data-diff-line={line.kind}>{line.text}</span>
      ))}
      {diff.truncated && <span className={css.diffLine} data-diff-line="meta">{t('truncated')}</span>}
    </pre>
  )
}
