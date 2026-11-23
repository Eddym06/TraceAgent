/** Inline unified diff view rendered inside TextPreview when a file has Git changes. */
import type { ReactNode } from 'react'
import type { WorkspaceGitDiff } from '@eddym06/traceagent-api-workspace-git/types'
import css from './InlineDiffView.module.css'

interface ParsedDiffLine {
  readonly kind: 'hunk' | 'add' | 'del' | 'context' | 'meta'
  readonly text: string
  readonly oldLine: number | null
  readonly newLine: number | null
}

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

function parsePatch(patch: string): ParsedDiffLine[] {
  const lines = patch.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  let oldCursor = 0
  let newCursor = 0
  return lines.map((text): ParsedDiffLine => {
    const hunk = HUNK_RE.exec(text)
    if (hunk !== null) {
      oldCursor = Number(hunk[1])
      newCursor = Number(hunk[2])
      return { kind: 'hunk', text, oldLine: null, newLine: null }
    }
    if (text.startsWith('+++') || text.startsWith('---') || text.startsWith('diff ') || text.startsWith('index ')) {
      return { kind: 'meta', text, oldLine: null, newLine: null }
    }
    if (text.startsWith('+')) return { kind: 'add', text, oldLine: null, newLine: newCursor++ }
    if (text.startsWith('-')) return { kind: 'del', text, oldLine: oldCursor++, newLine: null }
    if (text.startsWith('\\')) return { kind: 'meta', text, oldLine: null, newLine: null }
    return { kind: 'context', text, oldLine: oldCursor++, newLine: newCursor++ }
  })
}

/**
 * Render one modified file's unified diff directly inside the document preview body.
 * @param props - the git diff payload and truncated label.
 * @returns formatted diff lines with `+` / `−` highlights and line numbers.
 */
export function InlineDiffView({ diff, truncatedLabel }: {
  readonly diff: WorkspaceGitDiff
  readonly truncatedLabel: string
}): ReactNode {
  const visible = parsePatch(diff.patch).filter(line => line.kind !== 'meta')
  return (
    <pre className={css.diff} data-textpreview-inline-diff>
      {visible.map((line, index) => {
        if (line.kind === 'hunk') {
          return (
            <div key={index} className={css.row} data-diff-row="hunk">
              <span className={css.nums} aria-hidden="true">
                <span className={css.num} />
                <span className={css.num} />
              </span>
              <span className={css.sign} aria-hidden="true">⋯</span>
              <span className={css.line}>{line.text}</span>
            </div>
          )
        }
        const marker = line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '
        const content = line.text.startsWith('+') || line.text.startsWith('-') || line.text.startsWith(' ')
          ? line.text.slice(1)
          : line.text
        return (
          <div key={index} className={css.row} data-diff-row={line.kind}>
            <span className={css.nums} aria-hidden="true">
              <span className={css.num}>{line.oldLine ?? ''}</span>
              <span className={css.num}>{line.newLine ?? ''}</span>
            </span>
            <span className={css.sign} data-diff-sign={line.kind} aria-hidden="true">{marker}</span>
            <span className={css.line}>{content}</span>
          </div>
        )
      })}
      {diff.truncated && <div className={css.truncated}>{truncatedLabel}</div>}
    </pre>
  )
}
