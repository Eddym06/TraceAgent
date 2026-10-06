/**
 * A path in a message, dressed for what it is. A folder is a highlighted, underlined link that opens in the file
 * manager. A file is a small chip with its icon and name: clicking it opens the file in the viewer, and hovering
 * (or focusing) it shows its full path underneath, which opens the file manager with the file selected.
 *
 * Until the Host has said what the path is, the guess from its shape is shown; a path the Host says is not there
 * falls back to the plain text the author wrote, so a wrong guess never leaves a dead link.
 */
import type { ReactNode } from 'react'
import { MaterialFileIcon } from '../MaterialFileIcon.tsx'
import { baseName, guessPathKind } from '../path-refs.ts'
import { usePathKind, usePathRefsService } from '../path-refs-service.ts'
import css from './PathRef.module.css'

/** What the owner supplies: how to open a file in the viewer, and the words for the controls. */
export interface MarkdownPathRefs {
  /** Open a file in the viewer. */
  readonly openFile: (path: string) => void
  /** Localized copy for the controls. */
  readonly labels: {
    /** Title of a folder link and of the path shown under a file chip. */
    readonly reveal: string
    /** Accessible name of a file chip. */
    readonly openFile: (name: string) => string
  }
}

export interface PathRefProps {
  /** The absolute path. */
  readonly path: string
  /** What the author wrote, shown as it was when the path turns out not to exist. */
  readonly written: ReactNode
  readonly refs: MarkdownPathRefs
}

/** Render one path. */
export function PathRef({ path, written, refs }: PathRefProps): ReactNode {
  const service = usePathRefsService()
  const known = usePathKind(path)
  if (service === undefined || known === null) return written
  const kind = known === 'pending' ? guessPathKind(path) : known
  const reveal = (): void => { void service.reveal(path) }

  if (kind === 'directory') {
    return (
      <button type="button" className={css.folder} title={refs.labels.reveal} onClick={reveal}>
        {written}
      </button>
    )
  }
  const name = baseName(path)
  return (
    <span className={css.chip}>
      <button type="button" className={css.chipMain} aria-label={refs.labels.openFile(name)} onClick={() => { refs.openFile(path) }}>
        <MaterialFileIcon name={name} size={16} className={css.icon} />
        <span className={css.name}>{name}</span>
      </button>
      <span className={css.card} role="tooltip">
        <button type="button" className={css.cardPath} title={refs.labels.reveal} onClick={reveal}>{path}</button>
      </span>
    </span>
  )
}
